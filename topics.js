/* Tab chủ đề, tìm kiếm chung và các lượt học 20 thẻ. */
const SESSION_SIZE = 20;
const INTERVAL_DAYS = [1, 3, 7, 16, 35];
const MASTERED_AT = 4;
const NO_TOPIC = '__none__';
const byName = (a, b) => a.localeCompare(b, 'vi', { numeric: true, sensitivity: 'base' });
const pref = {
  get: (k) => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} }
};
let activeTopic = pref.get('bf_topic');
let randomPick = pref.get('bf_random') === '1';
let tabKeys = [''];
let lastPicker = null;

const isLearned = (c) => (c.reps || 0) > 0 || (c.lastReview || 0) > 0;
const isDue = (c) => isLearned(c) && (c.nextReview || 0) <= Date.now();
const topicNames = () => [...new Set(currentUser().decks.map((d) => d.topic).filter(Boolean))].sort(byName);
function decksInScope() {
  const decks = [...currentUser().decks].sort((a, b) => byName(a.title || '', b.title || ''));
  if (!activeTopic) return decks;
  return decks.filter((d) => (activeTopic === NO_TOPIC ? !d.topic : d.topic === activeTopic));
}
const scopeName = () => (!activeTopic ? 'Tất cả chủ đề' : activeTopic === NO_TOPIC ? 'Chưa phân loại' : activeTopic);

/* ---------- Lịch ôn: nhớ thì giãn 1-3-7-16-35 ngày, quên thì làm lại ---------- */
const nextDays = (reps) => INTERVAL_DAYS[Math.min(reps, INTERVAL_DAYS.length) - 1];
/** Ôn sớm (chưa đến hạn) thì giữ nguyên lịch, để không "thuộc vững" chỉ trong một ngày. */
const isEarly = (c) => (c.reps || 0) > 0 && (c.nextReview || 0) > Date.now();
function applyResult(card, known) {
  lastEligible = !isEarly(card);
  if (!known) {
    card.reps = 0;
    card.interval = 0;
    card.nextReview = Date.now();
    if (!studyQueue.slice(studyIndex + 1).some((c) => c.id === card.id)) studyQueue.push(card);
  } else if (!isEarly(card)) {
    card.reps = (card.reps || 0) + 1;
    card.interval = nextDays(card.reps);
    // tính theo đầu ngày, để hôm đó học giờ nào cũng được
    const due = new Date();
    due.setHours(0, 0, 0, 0);
    due.setDate(due.getDate() + card.interval);
    card.nextReview = due.getTime();
  }
  card.lastReview = Date.now();
}
function updateRatingHints(card) {
  document.getElementById('hintForgot').textContent = 'Gặp lại cuối lượt này';
  document.getElementById('hintKnown').textContent = isEarly(card)
    ? 'Ôn sớm: giữ lịch cũ'
    : `Gặp lại sau ${nextDays((card.reps || 0) + 1)} ngày`;
}

/* ---------- Chọn thẻ cho một lượt ---------- */
function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const dueFirst = (list) => [...list].sort((a, b) =>
  (isDue(b) - isDue(a)) || (isDue(a) ? (a.nextReview || 0) - (b.nextReview || 0) : (a.lastReview || 0) - (b.lastReview || 0)));

/** Học một bộ: thẻ đến hạn trước, rồi thẻ mới, cuối cùng thẻ đã ôn lâu nhất. */
function pickForDeck(cards) {
  const due = dueFirst(cards.filter(isDue));
  const fresh = cards.filter((c) => !isLearned(c));
  const rest = dueFirst(cards.filter((c) => isLearned(c) && !isDue(c)));
  return [...due, ...(randomPick ? shuffle(fresh) : fresh), ...rest].slice(0, SESSION_SIZE);
}
function startSession(title, picker, mode, deckId) {
  const cards = picker();
  if (!cards.length) return showToast('Chưa có thẻ phù hợp cho lượt này.');
  lastPicker = { title, picker, deckId };
  currentDeckId = deckId;
  studyQueue = cards;
  studyIndex = 0;
  sessionXP = 0;
  sessionScored = 0;
  document.getElementById('studyDeckName').textContent = title;
  document.getElementById('studyComplete').classList.add('hidden');
  navigateTo('study');
  switchStudyMode(mode || 'flashcard');
}
function startStudy(deckId, mode) {
  const deck = currentUser().decks.find((d) => d.id === deckId);
  if (!deck) return;
  startSession(deck.title, () => pickForDeck(currentUser().decks.find((d) => d.id === deckId)?.cards || []), mode, deckId);
}
function studyScope(kind) {
  const cards = () => decksInScope().flatMap((d) => d.cards);
  const picker = kind === 'new'
    ? () => { const list = cards().filter((c) => !isLearned(c)); return (randomPick ? shuffle(list) : list).slice(0, SESSION_SIZE); }
    : () => { const list = cards().filter(isLearned); return (randomPick ? shuffle(list) : dueFirst(list)).slice(0, SESSION_SIZE); };
  startSession(`${kind === 'new' ? 'Từ mới' : 'Ôn tập'} • ${scopeName()}`, picker, 'flashcard', null);
}
function restartStudy() {
  if (lastPicker) startSession(lastPicker.title, lastPicker.picker, studyMode, lastPicker.deckId);
}
function toggleRandom(on) {
  randomPick = on;
  pref.set('bf_random', on ? '1' : '');
}

/* ---------- Trang chính ---------- */
function updateHeaderAndStats() {
  const user = currentUser();
  const stats = computeStreakAndAttendance(user);
  const cards = user.decks.flatMap((d) => d.cards);
  const set = (id, v) => { document.getElementById(id).textContent = v; };
  set('headerUserName', user.name);
  set('headerStreak', stats.streak);
  set('headerXP', user.xp || 0);
  set('statTodayXP', stats.todayXP);
  set('statGoalXP', stats.goal);
  set('statTotalCards', cards.length);
  set('statDueCards', cards.filter(isDue).length);
  set('statMasteredCards', cards.filter((c) => (c.reps || 0) >= MASTERED_AT).length);
}
function pickTopic(i) {
  activeTopic = tabKeys[i] || '';
  pref.set('bf_topic', activeTopic);
  renderDashboard();
}
function renderTopics() {
  const decks = currentUser().decks;
  const names = topicNames();
  tabKeys = ['', ...names];
  if (names.length && decks.some((d) => !d.topic)) tabKeys.push(NO_TOPIC);
  if (!tabKeys.includes(activeTopic)) activeTopic = '';
  const count = (k) => (!k ? decks.length : decks.filter((d) => (k === NO_TOPIC ? !d.topic : d.topic === k)).length);
  document.getElementById('topicTabs').innerHTML = tabKeys.map((k, i) => `
    <button onclick="pickTopic(${i})" class="shrink-0 px-4 py-2 rounded-xl border text-sm font-bold ${k === activeTopic ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-slate-200 text-slate-600'}">
      ${escapeHtml(!k ? 'Tất cả' : k === NO_TOPIC ? 'Chưa phân loại' : k)} <span class="opacity-70">${count(k)}</span>
    </button>`).join('') +
    '<button onclick="openTopicModal(\'\')" class="shrink-0 px-4 py-2 rounded-xl border border-dashed border-slate-300 text-sm font-bold text-slate-600">+ Chủ đề</button>';

  const cards = decksInScope().flatMap((d) => d.cards);
  const fresh = cards.filter((c) => !isLearned(c)).length;
  const learned = cards.length - fresh;
  const due = cards.filter(isDue).length;
  const button = (kind, n, label, color) => `<button onclick="studyScope('${kind}')" ${n ? '' : 'disabled'} class="px-4 py-2.5 rounded-xl text-sm font-bold text-white ${color} ${n ? '' : 'opacity-40'}">${label}</button>`;
  document.getElementById('studyPanel').innerHTML = `
    <div>
      <p class="font-bold text-slate-900 dark-text">${escapeHtml(scopeName())} • ${cards.length} thẻ</p>
      <p class="text-xs text-slate-500">${fresh} chưa học • ${learned} đã học • ${due} đến hạn ôn</p>
      <div class="flex items-center gap-3 mt-1 text-xs">
        <label class="inline-flex items-center gap-1.5 text-slate-600"><input type="checkbox" ${randomPick ? 'checked' : ''} onchange="toggleRandom(this.checked)" class="rounded text-indigo-600" /> Trộn ngẫu nhiên</label>
        ${activeTopic && activeTopic !== NO_TOPIC ? `<button onclick="openTopicModal(tabKeys[${tabKeys.indexOf(activeTopic)}])" class="font-bold text-indigo-600">Sửa chủ đề</button>` : ''}
      </div>
    </div>
    <div class="flex gap-2 flex-wrap">
      ${button('new', fresh, `Học ${Math.min(fresh, SESSION_SIZE)} từ mới`, 'bg-indigo-600')}
      ${button('review', learned, `Ôn tập ${Math.min(learned, SESSION_SIZE)} từ đã học`, 'bg-emerald-600')}
    </div>`;
}
function renderDashboard() {
  updateHeaderAndStats();
  renderTopics();
  renderRewardBar();
  renderSearch();
  const grid = document.getElementById('decksGrid');
  const decks = decksInScope();
  if (!decks.length) {
    grid.innerHTML = '<div class="col-span-full text-center py-12 bg-white border border-slate-200 rounded-3xl"><p class="text-sm text-slate-500">Chưa có bộ thẻ nào. Hãy bấm <strong>Tạo bộ thẻ</strong> hoặc <strong>Quét từ sách / ảnh</strong>.</p></div>';
    return;
  }
  grid.innerHTML = decks.map((deck) => {
    const total = deck.cards.length;
    const fresh = deck.cards.filter((c) => !isLearned(c)).length;
    const due = deck.cards.filter(isDue).length;
    const pct = total ? Math.round((deck.cards.filter((c) => (c.reps || 0) >= MASTERED_AT).length / total) * 100) : 0;
    return `
      <div class="bg-white border border-slate-200 rounded-3xl p-5 shadow-sm hover:shadow-md transition flex flex-col justify-between space-y-4 card-surface">
        <div>
          <div class="flex items-start justify-between gap-2">
            <h3 class="font-bold text-base text-slate-900 dark-text line-clamp-1">${escapeHtml(deck.title)}</h3>
            <div class="flex items-center gap-1 shrink-0">
              <button onclick="openDeckModal('${deck.id}')" class="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-indigo-600" title="Sửa bộ thẻ"><i data-lucide="pencil" class="w-3.5 h-3.5"></i></button>
              <button onclick="deleteDeck('${deck.id}')" class="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-rose-600" title="Xóa bộ thẻ"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
            </div>
          </div>
          <p class="text-xs text-slate-500 mt-1 line-clamp-2 min-h-[32px]">${escapeHtml(deck.description || 'Bộ từ vựng song ngữ Anh - Trung')}</p>
        </div>
        <div class="space-y-2">
          <div class="flex items-center justify-between text-xs font-semibold">
            <span class="text-slate-600">${total} thẻ • ${fresh} mới • <span class="text-amber-600">${due} cần ôn</span></span>
            <span class="text-emerald-600">Thuộc ${pct}%</span>
          </div>
          <div class="w-full h-2 bg-slate-100 rounded-full overflow-hidden"><div class="h-full bg-emerald-500 rounded-full" style="width: ${pct}%"></div></div>
        </div>
        <div class="flex items-center gap-2 pt-1">
          <button onclick="startStudy('${deck.id}', 'flashcard')" ${total ? '' : 'disabled'} class="flex-1 py-2.5 px-3 rounded-xl ${total ? 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm' : 'bg-slate-200 text-slate-400'} text-xs font-bold flex items-center justify-center gap-1.5">
            <i data-lucide="play" class="w-3.5 h-3.5"></i> Học ${Math.min(total, SESSION_SIZE)} thẻ
          </button>
          <button onclick="openDeckDetail('${deck.id}')" class="py-2.5 px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold flex items-center gap-1.5">
            <i data-lucide="list" class="w-3.5 h-3.5"></i> Quản lý từ
          </button>
        </div>
      </div>`;
  }).join('');
  applyTheme();
  lucide.createIcons();
}

/* ---------- Tìm kiếm chung (gõ không dấu cũng được) ---------- */
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');
function renderSearch() {
  const q = norm(document.getElementById('globalSearchInput').value).trim();
  const box = document.getElementById('globalSearchResults');
  box.classList.toggle('hidden', !q);
  if (!q) return;
  const hits = currentUser().decks.flatMap((d) => d.cards.map((c) => ({ c, d })))
    .filter(({ c }) => [c.english, c.chinese, c.pinyin, c.meaning].some((v) => norm(v).includes(q)));
  box.innerHTML = !hits.length
    ? '<p class="p-4 text-sm text-slate-400 text-center">Không tìm thấy từ nào.</p>'
    : hits.slice(0, 30).map(({ c, d }) => `
      <button onclick="openSearchHit('${d.id}','${c.id}')" class="w-full text-left px-4 py-2.5 border-b border-slate-100 hover:bg-slate-100">
        <span class="font-bold text-slate-900 dark-text">${escapeHtml(c.english)}</span>
        <span class="text-rose-600 font-chinese ml-1">${escapeHtml(c.chinese)}</span>
        <span class="text-sm text-emerald-700 ml-1">${escapeHtml(c.meaning)}</span>
        <span class="block text-[11px] text-slate-400">${escapeHtml(d.title)}</span>
      </button>`).join('') + (hits.length > 30 ? `<p class="p-2 text-xs text-slate-400 text-center">Còn ${hits.length - 30} kết quả, hãy gõ thêm.</p>` : '');
}
function openSearchHit(deckId, cardId) {
  const card = currentUser().decks.find((d) => d.id === deckId)?.cards.find((c) => c.id === cardId);
  if (!card) return;
  document.getElementById('cardSearchInput').value = card.english || card.chinese;
  document.getElementById('cardStatusFilter').selectedIndex = 0;
  openDeckDetail(deckId);
}

/* ---------- Chủ đề: thêm / đổi tên / xoá ---------- */
let editingTopic = '';
function openTopicModal(name) {
  editingTopic = name;
  document.getElementById('topicModalTitle').textContent = name ? 'Sửa chủ đề' : 'Thêm chủ đề';
  document.getElementById('topicNameInput').value = name;
  document.getElementById('topicDeleteBtn').classList.toggle('hidden', !name);
  document.getElementById('topicDeckList').innerHTML = [...currentUser().decks].sort((a, b) => byName(a.title, b.title)).map((d) => `
    <label class="flex items-center gap-2 text-sm text-slate-700">
      <input type="checkbox" value="${d.id}" ${name && d.topic === name ? 'checked' : ''} class="rounded text-indigo-600" />
      <span class="truncate">${escapeHtml(d.title)}</span>
      ${d.topic && d.topic !== name ? `<span class="text-[11px] text-slate-400 shrink-0">đang ở ${escapeHtml(d.topic)}</span>` : ''}
    </label>`).join('');
  openModal('topicModal');
}
function saveTopic(e) {
  e.preventDefault();
  const name = document.getElementById('topicNameInput').value.trim();
  const picked = new Set([...document.querySelectorAll('#topicDeckList input:checked')].map((i) => i.value));
  if (!name) return;
  if (!picked.size) return showToast('Hãy tick ít nhất 1 bộ thẻ cho chủ đề này.');
  currentUser().decks.forEach((d) => {
    if (picked.has(d.id)) d.topic = name;
    else if (editingTopic && d.topic === editingTopic) d.topic = '';
  });
  activeTopic = name;
  pref.set('bf_topic', name);
  saveAppStore();
  closeModal('topicModal');
  renderDashboard();
}
function deleteTopic() {
  if (!confirm(`Xoá chủ đề "${editingTopic}"? Các bộ thẻ và từ vẫn được giữ.`)) return;
  currentUser().decks.forEach((d) => { if (d.topic === editingTopic) d.topic = ''; });
  activeTopic = '';
  saveAppStore();
  closeModal('topicModal');
  renderDashboard();
}
