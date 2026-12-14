/* Điểm thưởng: XP theo độ khó, cấp bậc, xu đổi quà, chuỗi ngày, mục tiêu cả nhà.
   Mọi con số đều được tính lại từ bản ghi đã đồng bộ nên máy nào cũng giống nhau. */
const POINTS = { Flashcard: 2, 'Trắc nghiệm': 5, 'Gõ từ': 10 };
const DAILY_CAP = 300;
const STREAK_MIN_XP = 20;
const FREEZE_PRICE = 300;
const SESSION_BONUS = 20;
const GOAL_BONUS = 30;
const MASTER_BONUS = 20;
const STREAK_REWARDS = [[3, 30], [7, 100], [14, 200], [30, 500], [60, 1000], [100, 2000]];
const LEVELS = [[0, '🌱 Mầm'], [500, '🌿 Cây non'], [2000, '🪴 Cây xanh'], [5000, '🌳 Cây lớn'], [12000, '🏆 Bậc thầy']];
const SAMPLE_REWARDS = [['Chọn món cho bữa tối', 500], ['Ba mẹ đọc truyện / chơi cùng 30 phút', 600], ['Thêm 30 phút chơi game', 1000], ['Một món đồ chơi / sách nhỏ', 2500], ['Cả nhà đi xem phim', 4000]];
let lastEligible = true;
let sessionScored = 0;

const dayKey = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const myId = () => state.session?.userId || 'guest';
const recordsOf = (prefix) => Object.entries(state.records).filter(([k, r]) => !r.x && k.startsWith(prefix)).map(([k, r]) => ({ key: k, ...r.d }));
function putRecord(key, data, deleted) {
  const old = state.records[key];
  state.records[key] = { u: Math.max(nowMs(), (old?.u || 0) + 1), d: data, ...(deleted && { x: 1 }) };
  state.dirty[key] = 1;
  state.savedAt = Date.now();
  persist();
  scheduleSync(300);
}
function weekStart() {
  const d = new Date();
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return dayKey(d);
}

/* ---------- Chuỗi ngày (tự dùng "vé nghỉ" đã mua) ---------- */
function streakInfo(user) {
  const xp = user.dailyXP || {}, coin = user.dailyCoin || {};
  const freezes = recordsOf(`frz:${user.id}:`).sort((a, b) => a.ts - b.ts);
  const days = Object.keys(xp).filter((k) => xp[k] > 0).sort();
  const today = todayKey();
  let run = 0, bonus = 0, used = 0;
  if (days.length) {
    const [y, m, d] = days[0].split('-').map(Number);
    for (const cur = new Date(y, m - 1, d); dayKey(cur) <= today; cur.setDate(cur.getDate() + 1)) {
      const key = dayKey(cur);
      const newRules = key in coin;
      const active = newRules ? coin[key] >= STREAK_MIN_XP : xp[key] > 0;
      if (active) {
        run++;
        // chỉ thưởng cho mốc đạt được từ khi có chương trình mới
        if (newRules) bonus += STREAK_REWARDS.find(([n]) => n === run)?.[1] || (run > 100 && run % 30 === 0 ? 500 : 0);
      } else if (key !== today && run > 0) {
        const endOfDay = new Date(cur).setHours(23, 59, 59, 999);
        if (freezes[used] && freezes[used].ts <= endOfDay) used++;
        else run = 0;
      }
    }
  }
  return { streak: run, bonus, freezesLeft: freezes.length - used };
}
function computeStreakAndAttendance(user) {
  const xp = user.dailyXP || {};
  const goal = Math.max(user.dailyGoal || 50, 50);
  const today = todayKey();
  const last14 = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const k = dayKey(d);
    last14.push({ key: k, label: `${d.getDate()}/${d.getMonth() + 1}`, xp: xp[k] || 0, metGoal: (xp[k] || 0) >= goal, isToday: k === today });
  }
  return { ...streakInfo(user), last14, goal, todayXP: xp[today] || 0, attendanceScore: Math.round((last14.filter((d) => d.xp > 0).length / 14) * 100) };
}

/* ---------- Ví xu và cấp bậc ---------- */
function myRequests(uid) {
  return recordsOf(`req:${uid}:`).map((r) => ({ ...r, status: state.records['dec:' + r.key.slice(4)]?.d.status || 'wait' })).sort((a, b) => b.ts - a.ts);
}
function points() {
  const user = currentUser();
  const info = streakInfo(user);
  const earned = Object.values(user.dailyCoin || {}).reduce((a, b) => a + b, 0);
  const spent = myRequests(user.id).filter((r) => r.status !== 'no').reduce((a, r) => a + r.price, 0)
    + recordsOf(`frz:${user.id}:`).reduce((a, r) => a + r.price, 0);
  const total = (user.xp || 0) + info.bonus;
  const level = [...LEVELS].reverse().find(([min]) => total >= min);
  const next = LEVELS.find(([min]) => min > total);
  return { ...info, total, coins: earned + info.bonus - spent, level: level[1], next };
}

/* ---------- Chấm điểm khi học ---------- */
function recordStudyActivity(card, mode, isCorrect) {
  const user = currentUser();
  const today = todayKey();
  const before = user.dailyCoin[today] || 0;
  let xp = 0;
  if (isCorrect && lastEligible && card.xpDay !== today) {
    xp = POINTS[mode] || 0;
    card.xpDay = today;
    sessionScored++;
    if ((card.reps || 0) >= MASTERED_AT && !card.masterPaid) { xp += MASTER_BONUS; card.masterPaid = 1; }
  }
  if (sessionScored === SESSION_SIZE && xp) xp += SESSION_BONUS;
  const goal = Math.max(user.dailyGoal || 50, 50);
  if (before < goal && before + xp >= goal) xp += GOAL_BONUS;
  xp = Math.min(xp, Math.max(0, DAILY_CAP - before));

  const entry = {
    ts: Date.now(),
    time: new Date().toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }),
    word: card.english || card.chinese, chinese: card.chinese || '', meaning: card.meaning || '', mode, isCorrect, xp
  };
  user.xp = (user.xp || 0) + xp;
  user.dailyXP[today] = (user.dailyXP[today] || 0) + xp;
  user.dailyCoin[today] = before + xp;
  const mine = user.myDays[today] || (user.myDays[today] = { xp: 0, history: [] });
  mine.xp += xp;
  mine.coin = (mine.coin || 0) + xp;
  mine.history = [entry, ...mine.history].slice(0, 60);
  user.history = [entry, ...user.history].slice(0, 100);
  card.lastReview = Date.now();
  saveAppStore();
  updateHeaderAndStats();
  return xp;
}

/* ---------- Giao diện ---------- */
function renderRewardBar() {
  const p = points();
  const nextStreak = STREAK_REWARDS.find(([n]) => n > p.streak) || [(Math.floor(p.streak / 30) + 1) * 30, 500];
  document.getElementById('headerXP').textContent = p.total;
  const waiting = state.session?.isAdmin ? recordsOf('req:').filter((r) => !state.records['dec:' + r.key.slice(4)]).length : 0;
  document.getElementById('rewardBar').innerHTML = `
    <div>
      <p class="font-bold text-slate-900 dark-text">${p.level} • 🪙 ${p.coins} xu</p>
      <p class="text-xs text-slate-500">🔥 Chuỗi ${p.streak} ngày. Đạt ${nextStreak[0]} ngày được thưởng ${nextStreak[1]} xu.</p>
    </div>
    <button onclick="openRewards()" class="px-4 py-2.5 rounded-xl text-sm font-bold text-white bg-indigo-600">🎁 Quà & điểm${waiting ? ` (${waiting} chờ duyệt)` : ''}</button>`;
}
function openRewards() {
  renderRewards();
  openModal('rewardModal');
  syncNow();
}
const box = (title, body) => `<div class="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2"><p class="text-xs font-bold uppercase text-slate-500">${title}</p>${body}</div>`;
const smallBtn = (call, label, color = 'bg-indigo-600', off) => `<button onclick="${call}" ${off ? 'disabled' : ''} class="shrink-0 px-3 py-1.5 rounded-xl text-xs font-bold text-white ${color} ${off ? 'opacity-40' : ''}">${label}</button>`;
const line = (left, right) => `<div class="flex items-center justify-between gap-2 text-sm text-slate-700"><span>${left}</span><span class="flex items-center gap-2 shrink-0">${right}</span></div>`;
const STATUS = { wait: '⏳ Chờ duyệt', ok: '✅ Đã duyệt', no: '❌ Từ chối, đã hoàn xu' };

function renderRewards() {
  const user = currentUser();
  const p = points();
  const admin = Boolean(state.session?.isAdmin);
  const logged = Boolean(state.session);
  const rewards = recordsOf('shop:r_').sort((a, b) => a.price - b.price);
  const goal = state.records['shop:goal']?.d || { target: 3000, reward: 'Cuối tuần cả nhà đi chơi' };
  const members = state.members || [];
  const week = members.reduce((a, m) => a + m.week, 0);
  const pct = Math.min(100, Math.round((week / goal.target) * 100));
  let html = '';

  if (!logged) html += '<p class="text-sm text-slate-500">Hãy đăng nhập để đổi quà.</p>';
  if (state.serverV !== 2 && logged) html += '<p class="p-3 rounded-xl bg-amber-50 text-xs font-bold text-amber-800">Cần cập nhật Code.gs và triển khai phiên bản mới để dùng cửa hàng quà.</p>';

  if (admin) {
    const pending = recordsOf('req:').filter((r) => !state.records['dec:' + r.key.slice(4)]).sort((a, b) => a.ts - b.ts);
    html += box('Chờ ba duyệt', pending.length
      ? pending.map((r) => line(`<b>${escapeHtml(r.name)}</b>: ${escapeHtml(r.title)} (${r.price} xu)`, smallBtn(`decide('${r.key}','ok')`, 'Duyệt', 'bg-emerald-600') + smallBtn(`decide('${r.key}','no')`, 'Từ chối', 'bg-rose-600'))).join('')
      : '<p class="text-sm text-slate-400">Không có yêu cầu nào.</p>');
  }

  html += box(`Cửa hàng quà • bạn có 🪙 ${p.coins} xu`, (rewards.length
    ? rewards.map((r) => line(`${escapeHtml(r.title)} <b>${r.price} xu</b>`,
      smallBtn(`askReward('${r.key}')`, 'Xin đổi', 'bg-indigo-600', !logged || p.coins < r.price)
      + (admin ? `<button onclick="editReward('${r.key}')" class="text-xs font-bold text-indigo-600">Sửa</button><button onclick="removeReward('${r.key}')" class="text-xs font-bold text-rose-600">Xoá</button>` : ''))).join('')
    : `<p class="text-sm text-slate-400">Chưa có quà nào.</p>`)
    + (admin ? `<div class="flex gap-2 pt-1">${smallBtn("editReward('')", '+ Thêm quà')}${rewards.length ? '' : smallBtn('addSampleRewards()', 'Thêm quà mẫu', 'bg-emerald-600')}</div>` : ''));

  html += box('Giữ chuỗi ngày', `
    ${line(`🔥 Đang giữ <b>${p.streak} ngày</b> (mỗi ngày từ ${STREAK_MIN_XP} XP)`, '')}
    ${STREAK_REWARDS.map(([n, c]) => line(`${p.streak >= n ? '✅' : '⬜'} Đủ ${n} ngày liên tiếp`, `<b>+${c} xu</b>`)).join('')}
    <p class="text-xs text-slate-400">Sau 100 ngày, cứ thêm mốc 30 ngày được +500 xu.</p>
    ${line(`🎟️ Vé nghỉ đang có: <b>${p.freezesLeft}</b> (tự dùng khi lỡ 1 ngày)`, smallBtn('buyFreeze()', `Mua ${FREEZE_PRICE} xu`, 'bg-indigo-600', !logged || p.coins < FREEZE_PRICE || p.freezesLeft >= 2))}`);

  html += box('Mục tiêu cả nhà tuần này', `
    <p class="text-sm text-slate-700">${escapeHtml(goal.reward)}: <b>${week}/${goal.target} XP</b> ${pct >= 100 ? '🎉 Đạt rồi!' : ''}</p>
    <div class="w-full h-2 bg-slate-100 rounded-full overflow-hidden"><div class="h-full bg-emerald-500 rounded-full" style="width:${pct}%"></div></div>
    ${members.map((m) => line(escapeHtml(m.name), `${m.week} XP`)).join('')}
    ${admin ? '<button onclick="editGoal()" class="text-xs font-bold text-indigo-600">Sửa mục tiêu</button>' : ''}`);

  const mine = myRequests(user.id).slice(0, 8);
  if (mine.length) html += box('Quà tôi đã xin', mine.map((r) => line(escapeHtml(r.title), STATUS[r.status])).join(''));

  html += box(`Cấp bậc: ${p.level} • ${p.total} XP`, `
    <p class="text-xs text-slate-500">${p.next ? `Còn ${p.next[0] - p.total} XP để lên ${p.next[1]}.` : 'Bạn đã đạt cấp cao nhất!'} Tiêu xu không làm tụt cấp.</p>
    <p class="text-xs text-slate-500">Cách kiếm: thẻ lật ${POINTS.Flashcard} • trắc nghiệm ${POINTS['Trắc nghiệm']} • gõ đúng ${POINTS['Gõ từ']} • đủ ${SESSION_SIZE} thẻ +${SESSION_BONUS} • đạt mục tiêu ngày +${GOAL_BONUS} • thuộc vững +${MASTER_BONUS}. Tối đa ${DAILY_CAP} XP/ngày.</p>`);

  document.getElementById('rewardBody').innerHTML = html;
}
function refreshRewards() { renderRewardBar(); renderRewards(); }

function askReward(key) {
  const r = state.records[key]?.d;
  if (!r || !state.session || points().coins < r.price || !confirm(`Đổi "${r.title}" với ${r.price} xu?`)) return;
  putRecord(`req:${myId()}:${newId('q_')}`, { title: r.title, price: r.price, name: state.session.name, ts: Date.now() });
  refreshRewards();
  showToast('Đã gửi yêu cầu, chờ ba duyệt.');
}
function decide(reqKey, status) {
  if (!state.session?.isAdmin) return;
  putRecord('dec:' + reqKey.slice(4), { status, ts: Date.now() });
  refreshRewards();
}
function buyFreeze() {
  const p = points();
  if (!state.session || p.coins < FREEZE_PRICE || p.freezesLeft >= 2) return;
  putRecord(`frz:${myId()}:${newId('f_')}`, { price: FREEZE_PRICE, ts: Date.now() });
  refreshRewards();
}
function editReward(key) {
  const old = state.records[key]?.d;
  const title = prompt('Tên món quà:', old?.title || '')?.trim();
  if (!title) return;
  const price = parseInt(prompt('Giá (xu):', old?.price || 500), 10);
  if (!(price > 0)) return showToast('Giá phải là số lớn hơn 0.');
  putRecord(key || 'shop:' + newId('r_'), { title, price });
  refreshRewards();
}
function removeReward(key) {
  if (!confirm('Xoá món quà này?')) return;
  putRecord(key, state.records[key].d, true);
  refreshRewards();
}
function addSampleRewards() {
  SAMPLE_REWARDS.forEach(([title, price], i) => putRecord(`shop:r_sample${i}`, { title, price }));
  refreshRewards();
}
function editGoal() {
  const old = state.records['shop:goal']?.d || { target: 3000, reward: 'Cuối tuần cả nhà đi chơi' };
  const reward = prompt('Phần thưởng cho cả nhà:', old.reward)?.trim();
  if (!reward) return;
  const target = parseInt(prompt('Tổng XP cả nhà cần đạt trong tuần:', old.target), 10);
  if (!(target > 0)) return;
  putRecord('shop:goal', { reward, target });
  refreshRewards();
}
