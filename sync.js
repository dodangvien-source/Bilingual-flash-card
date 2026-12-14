/* BiLingual Flash – lưu trên máy (IndexedDB) + tự đồng bộ với Apps Script.
   Bộ thẻ và từ vựng: dùng chung cả nhà. Tiến độ, XP, lịch sử: riêng từng tài khoản. */
const STATE_KEY = 'bf_state_v6';
const CARD_FIELDS = ['english','ipa','pos','register','chinese','pinyin','meaning','enDef','collocations','wordFamily','exampleEn','exampleZh','exampleVi','memoryNote'];
const DEVICE_ID = (() => {
  try {
    let id = localStorage.getItem('bf_device');
    if (!id) { id = Math.random().toString(36).slice(2, 8); localStorage.setItem('bf_device', id); }
    return id;
  } catch (e) { return Math.random().toString(36).slice(2, 8); }
})();

let state = null;
let appStore = null;
let syncing = null;
let syncTimer = null;
let syncStatus = '';

const newId = (prefix) => prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const nowMs = () => Date.now() + (state?.clockOffset || 0);
const stable = (o) => JSON.stringify(o, Object.keys(o).sort());

/* ---------- Lưu trữ trên thiết bị ---------- */
function idb(mode, fn) {
  return new Promise((resolve) => {
    try {
      const open = indexedDB.open('BiLingualFlashDB', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('kv_store');
      open.onerror = () => resolve(null);
      open.onsuccess = () => {
        try {
          const tx = open.result.transaction('kv_store', mode);
          const req = fn(tx.objectStore('kv_store'));
          tx.oncomplete = () => { open.result.close(); resolve(req.result ?? true); };
          tx.onerror = tx.onabort = () => resolve(null);
        } catch (e) { resolve(null); }
      };
    } catch (e) { resolve(null); }
  });
}
function persist() {
  const text = JSON.stringify(state);
  let ok = false;
  try { localStorage.setItem(STATE_KEY, text); ok = true; } catch (e) {}
  idb('readwrite', (s) => s.put(text, STATE_KEY)).then((r) => {
    if (!r && !ok) document.getElementById('storageBanner').classList.remove('hidden');
  });
}
async function loadState() {
  const found = [];
  try { found.push(localStorage.getItem(STATE_KEY)); } catch (e) {}
  found.push(await idb('readonly', (s) => s.get(STATE_KEY)));
  let best = null;
  for (const t of found) {
    try { const s = JSON.parse(t); if (s?.records && (!best || s.savedAt > best.savedAt)) best = s; } catch (e) {}
  }
  return best;
}

/* ---------- appStore (giao diện dùng) <-> records (đồng bộ) ---------- */
function extractRecords(user) {
  const out = {};
  user.decks.forEach((deck, di) => {
    out['deck:' + deck.id] = { title: deck.title, description: deck.description || '', order: deck.order ?? -di, ...(deck.topic !== undefined && { topic: deck.topic }) };
    deck.cards.forEach((card, ci) => {
      const d = { deckId: deck.id, order: card.order ?? -ci };
      CARD_FIELDS.forEach((f) => { d[f] = card[f] || ''; });
      out['card:' + card.id] = d;
      if (card.reps || (card.lastReview || 0) > 0) {
        out[`prog:${user.id}:${card.id}`] = { nextReview: card.nextReview, interval: card.interval || 0, reps: card.reps || 0, lastReview: card.lastReview || 0, ...(card.xpDay && { xpDay: card.xpDay }), ...(card.masterPaid && { masterPaid: 1 }) };
      }
    });
  });
  // XP và lịch sử lưu theo từng thiết bị nên học song song 2 máy vẫn cộng đủ.
  const days = new Set([...Object.keys(user.myDays || {})]);
  days.forEach((day) => { out[`day:${user.id}:${day}:${DEVICE_ID}`] = user.myDays[day]; });
  return out;
}

function materialize() {
  const uid = state.session?.userId || 'guest';
  const live = Object.entries(state.records).filter(([, r]) => !r.x);
  const byOrder = (a, b) => (b.order || 0) - (a.order || 0);
  const decks = live.filter(([k]) => k.startsWith('deck:'))
    .map(([k, r]) => ({ id: k.slice(5), ...r.d, cards: [] })).sort(byOrder);
  const deckById = Object.fromEntries(decks.map((d) => [d.id, d]));
  live.filter(([k]) => k.startsWith('card:')).forEach(([k, r]) => {
    const id = k.slice(5);
    const deck = deckById[r.d.deckId];
    if (!deck) return;
    const prog = state.records[`prog:${uid}:${id}`];
    deck.cards.push({ id, ...r.d, nextReview: 0, interval: 0, reps: 0, ...(prog && !prog.x ? prog.d : {}) });
  });
  decks.forEach((d) => d.cards.sort(byOrder));

  const dailyXP = {}, dailyCoin = {}, myDays = {};
  let history = [], xp = 0;
  live.filter(([k]) => k.startsWith(`day:${uid}:`)).forEach(([k, r]) => {
    const [, , day, device] = k.split(':');
    dailyXP[day] = (dailyXP[day] || 0) + (r.d.xp || 0);
    xp += r.d.xp || 0;
    if (r.d.coin !== undefined) dailyCoin[day] = (dailyCoin[day] || 0) + r.d.coin;
    history = history.concat(r.d.history || []);
    if (device === DEVICE_ID) myDays[day] = JSON.parse(JSON.stringify(r.d));
  });
  history.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  const user = {
    id: uid, name: state.session?.name || 'Khách', dailyGoal: state.session?.dailyGoal || 50,
    decks, dailyXP, dailyCoin, myDays, xp, history: history.slice(0, 100)
  };
  appStore = { currentUserId: uid, darkMode: state.darkMode, users: { [uid]: user } };
  // Phiên học đang mở phải trỏ tới đối tượng thẻ mới.
  if (typeof studyQueue !== 'undefined' && studyQueue.length) {
    const all = Object.fromEntries(decks.flatMap((d) => d.cards).map((c) => [c.id, c]));
    studyQueue = studyQueue.map((c) => all[c.id] || c);
  }
}

/** Ghi mọi thay đổi trong appStore thành records "chờ gửi". */
function saveAppStore() {
  const user = appStore.users[appStore.currentUserId];
  const next = extractRecords(user);
  const stamp = nowMs();
  for (const [k, d] of Object.entries(next)) {
    const old = state.records[k];
    if (!old || old.x || stable(old.d) !== stable(d)) {
      state.records[k] = { u: Math.max(stamp, (old?.u || 0) + 1), d: JSON.parse(JSON.stringify(d)) };
      state.dirty[k] = 1;
    }
  }
  for (const [k, r] of Object.entries(state.records)) {
    if (!r.x && /^(deck|card):/.test(k) && !next[k]) {
      // thẻ mà bộ thẻ của nó chưa tải về thì không phải do người dùng xoá
      if (k.startsWith('card:') && !state.records['deck:' + r.d.deckId]) continue;
      state.records[k] = { u: Math.max(stamp, r.u + 1), x: 1, d: r.d };
      state.dirty[k] = 1;
    }
  }
  state.darkMode = appStore.darkMode;
  state.savedAt = Date.now();
  persist();
  scheduleSync(2500);
}

/* ---------- Gọi máy chủ ---------- */
const cloudReady = () => Boolean(state?.config?.url && state?.config?.code);
async function api(action, data = {}, signal) {
  // text/plain để trình duyệt gọi được Apps Script (không bị chặn CORS)
  const res = await fetch(state.config.url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action, code: state.config.code, ...data }),
    signal
  });
  const json = await res.json();
  if (!json.ok) { const err = new Error(json.error || 'Lỗi máy chủ'); err.server = true; err.auth = json.auth; throw err; }
  return json;
}

function setSyncStatus(text) {
  syncStatus = text;
  const el = document.getElementById('syncBadge');
  if (el) el.textContent = text;
}
function scheduleSync(delay) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncNow(), delay);
}
function syncNow() {
  if (syncing) return syncing;
  syncing = runSync().finally(() => { syncing = null; });
  return syncing;
}
async function runSync() {
  const s = state.session;
  if (!cloudReady()) return setSyncStatus('Chưa kết nối máy chủ – chỉ lưu trên máy này');
  if (!s) return setSyncStatus('Đăng nhập để đồng bộ');
  if (!navigator.onLine) return setSyncStatus('Ngoại tuyến – sẽ gửi khi có mạng');
  const uid = s.userId;
  setSyncStatus('Đang đồng bộ…');
  try {
    let more = true;
    while (more) {
      const mine = Object.keys(state.dirty).filter((k) => {
        if (/^(deck|card):/.test(k)) return true;
        // máy chủ cũ sẽ bỏ qua quà tặng, nên giữ lại đến khi máy chủ được cập nhật
        if (/^(shop|dec):/.test(k)) return state.serverV === 2 && state.session.isAdmin;
        if (/^(req|frz):/.test(k)) return state.serverV === 2 && k.split(':')[1] === uid;
        return k.split(':')[1] === uid;
      });
      const keys = mine.slice(0, 150);
      more = mine.length > keys.length;
      const sent = keys.map((k) => ({ k, u: state.records[k].u, x: state.records[k].x || 0, d: state.records[k].d }));
      const out = await api('sync', { userId: uid, token: s.token, since: state.cursor[uid] || 0, changes: sent, week: weekStart() });
      if (state.session?.userId !== uid) return;
      state.clockOffset = out.now - Date.now();
      const upgraded = out.v === 2 && state.serverV !== 2;
      state.serverV = out.v || 1;
      state.session.isAdmin = Boolean(out.isAdmin);
      state.members = out.members || [];
      if (upgraded) more = true;
      sent.forEach((c) => { if (state.records[c.k].u === c.u) delete state.dirty[c.k]; });
      let changed = false;
      out.records.forEach((r) => {
        const local = state.records[r.k];
        if (state.dirty[r.k] && local && local.u > r.u) return;
        if (!local || local.u !== r.u || !local.x !== !r.x || stable(local.d) !== stable(r.d)) changed = true;
        state.records[r.k] = { u: r.u, x: r.x, d: r.d };
        delete state.dirty[r.k];
      });
      state.cursor[uid] = out.seq;
      state.savedAt = Date.now();
      persist();
      if (changed) materialize();
      refreshAfterSync();
    }
    setSyncStatus('Đã đồng bộ ' + new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }));
  } catch (e) {
    if (e.auth === false) { setSyncStatus('Cần đăng nhập lại'); showToast(e.message); }
    else setSyncStatus(e.server ? 'Lỗi đồng bộ: ' + e.message : 'Chưa kết nối được – sẽ thử lại');
  }
}
function refreshAfterSync() {
  if (document.getElementById('view-study').classList.contains('hidden')) refreshAllUI();
  if (!document.getElementById('rewardModal').classList.contains('hidden')) renderRewards();
  if (!document.getElementById('accountModal').classList.contains('hidden')) renderAccountModal();
}

/* ---------- Kết nối gia đình ---------- */
function inviteLink() {
  const data = btoa(unescape(encodeURIComponent(JSON.stringify(state.config))));
  return location.origin + location.pathname + '#join=' + data;
}
function parseInvite(text) {
  const m = String(text || '').match(/#join=([A-Za-z0-9+/=]+)/);
  if (!m) return null;
  try {
    const c = JSON.parse(decodeURIComponent(escape(atob(m[1]))));
    return c.url && c.code ? { url: c.url, code: c.code } : null;
  } catch (e) { return null; }
}
function saveConnection(e) {
  e.preventDefault();
  const raw = document.getElementById('cfgUrlInput').value.trim();
  const config = parseInvite(raw) || { url: raw, code: document.getElementById('cfgCodeInput').value.trim() };
  if (!/\/exec$/.test(config.url) || !config.code) {
    showToast('Cần URL Web App kết thúc bằng /exec và mã gia đình (hoặc dán link mời).');
    return;
  }
  applyConfig(config);
  renderAccountModal();
  showToast('Đã lưu kết nối. Hãy đăng nhập hoặc tạo tài khoản.');
}
function showConnect() {
  const box = document.getElementById('connectBox');
  document.getElementById('cfgUrlInput').value = state.config?.url || '';
  document.getElementById('cfgCodeInput').value = state.config?.code || '';
  box.classList.remove('hidden');
  box.scrollIntoView({ block: 'nearest' });
}
function applyConfig(config) {
  if (state.config && state.config.url !== config.url) { state.cursor = {}; state.session = null; state.accounts = {}; markAllDirty(); }
  state.config = config;
  state.savedAt = Date.now();
  persist();
}
function markAllDirty() { Object.keys(state.records).forEach((k) => { state.dirty[k] = 1; }); }
async function copyInvite() {
  try { await navigator.clipboard.writeText(inviteLink()); showToast('Đã chép link mời. Gửi cho người nhà qua Zalo.'); }
  catch (e) { prompt('Chép link này gửi cho người nhà:', inviteLink()); }
}

/* ---------- Tài khoản ---------- */
function renderAccountModal() {
  const user = currentUser();
  const cloud = cloudReady();
  const logged = Boolean(state.session);
  document.getElementById('accCurrentName').textContent = user.name;
  document.getElementById('accCurrentMeta').textContent = `${user.decks.length} bộ thẻ • ${user.xp || 0} XP`;
  document.getElementById('logoutBtn').classList.toggle('hidden', !logged);
  document.getElementById('connectBox').classList.toggle('hidden', cloud);
  document.getElementById('authBox').classList.toggle('hidden', !cloud || logged);
  document.getElementById('cloudBox').classList.toggle('hidden', !cloud);
  setSyncStatus(syncStatus);
}
async function signIn(action, data) {
  try {
    showToast('Đang kết nối…');
    const out = await api(action, data);
    state.session = { userId: out.user.id, name: out.user.name, dailyGoal: out.user.dailyGoal, token: out.token, isAdmin: Boolean(out.isAdmin) };
    state.cursor[out.user.id] = 0;
    studyQueue = [];
    materialize();
    persist();
    navigateTo('dashboard');
    closeModal('accountModal');
    showToast(`Xin chào ${out.user.name}!`);
    await syncNow();
    refreshAllUI();
    return true;
  } catch (e) {
    showToast(e.server ? e.message : 'Không kết nối được máy chủ. Kiểm tra mạng và URL Web App.');
    if (e.message === 'Sai mã gia đình.') showConnect();
    return false;
  }
}
async function directLoginSubmit(e) {
  e.preventDefault();
  const name = document.getElementById('directLoginNameInput').value.trim();
  const password = document.getElementById('directLoginPassInput').value;
  if (await signIn('login', { name, password })) e.target.reset();
}
async function createAccount(e) {
  e.preventDefault();
  const name = document.getElementById('newAccNameInput').value.trim();
  const password = document.getElementById('newAccPassInput').value;
  const dailyGoal = parseInt(document.getElementById('newAccGoalInput').value, 10) || 50;
  if (await signIn('register', { name, password, dailyGoal })) e.target.reset();
}
async function logoutToGuest() {
  const uid = state.session?.userId;
  await syncNow();
  const pending = Object.keys(state.dirty).some((k) => k.split(':')[1] === uid);
  if (pending && !confirm('Còn tiến độ chưa gửi lên được. Vẫn đăng xuất? (Dữ liệu vẫn giữ trên máy, sẽ gửi khi đăng nhập lại.)')) return;
  state.session = null;
  state.savedAt = Date.now();
  studyQueue = [];
  materialize();
  persist();
  navigateTo('dashboard');
  renderAccountModal();
  setSyncStatus('Đăng nhập để đồng bộ');
}

/* ---------- Khởi động ---------- */
async function initStore() {
  state = await loadState();
  if (!state) {
    state = { records: {}, dirty: {}, cursor: {}, session: null, config: null, darkMode: false, clockOffset: 0, savedAt: Date.now() };
    // Từ mẫu có mốc thời gian = 1 nên không bao giờ đè lên dữ liệu đã có trên máy chủ.
    createDefaultDecks().forEach((deck, di) => {
      state.records['deck:' + deck.id] = { u: 1, d: { title: deck.title, description: deck.description, order: -di } };
      deck.cards.forEach((card, ci) => {
        const d = { deckId: deck.id, order: -ci };
        CARD_FIELDS.forEach((f) => { d[f] = card[f] || ''; });
        state.records['card:' + card.id] = { u: 1, d };
      });
    });
    markAllDirty();
  }
  materialize();
  persist();
  navigator.storage?.persist?.();

  const invite = parseInvite(location.hash);
  if (invite) {
    history.replaceState(null, '', location.pathname + location.search);
    const host = (() => { try { return new URL(invite.url).hostname; } catch (e) { return ''; } })();
    if (host === 'script.google.com' && confirm('Kết nối thiết bị này với cơ sở dữ liệu của gia đình?')) applyConfig(invite);
  }
  window.addEventListener('online', () => syncNow());
  window.addEventListener('pagehide', persist);
  document.addEventListener('visibilitychange', () => { if (!document.hidden || Object.keys(state.dirty).length) syncNow(); });
  setInterval(() => { if (!document.hidden) syncNow(); }, 45000);
}
