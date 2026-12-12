/* Quét từ vựng từ PDF (kể cả PDF ảnh), ảnh chụp và văn bản dán vào. */
const BASIC_WORDS = new Set(`about above across after again against almost alone along already also although always among another answer anything around asked away back became because become been before began behind being below best better between both bring brought build built call called came cannot carry certain change children city close come could country course cried does doing done door down draw during each early earth easy eight either else enough even ever every everyone example face fact family father feel feet felt find first five food foot form found four friend from front full gave give given goes going gone good great green ground group grow half hand happen hard have head hear heard help here high himself hold home horse hour house however hundred idea important inside instead into itself just keep kind knew know known land large last late later learn least leave left less letter life light like line list little live long look love made make making many mark maybe mean means might mile mind miss money more morning most mother move much music must myself name near need never next night nine nothing notice number often once only open order other others outside over page paper part past people perhaps person picture place plan plant play point possible problem put question quickly quite rain reach read ready real really reason red remember rest right river road rock room round rule said same saw school science second see seem seen sentence set several shall she ship short should show side since sing sit six size sleep slow small snow some something sometimes song soon sound south space speak special spell stand star start state stay step still stood stop story street strong study such sun sure surface system table tail take talk tell ten test than that their them themselves then there these they thing think this those though thought thousand three through time today together told took top toward town travel tree tried true try turn under unit until upon use used usually very voice vowel wait walk want warm watch water week weight well went were what wheel when where whether which while white whole why will wind with without wonder wood word work world would write year yes yet young your yourself exercise exercises unit lesson page pages answer answers correct complete following sentences words choose match write read look listen underline circle box table chart section chapter test practice vocabulary book example examples able years adj adv noun verb phr sth sbd`.split(/\s+/));

let extractedPdfCandidates = [];
let tesseractLoading = null;

const isBasicWord = (w) => BASIC_WORDS.has(w) || (typeof STOP_WORDS !== 'undefined' && STOP_WORDS.has(w));
const scanStatus = (text) => {
  const box = document.getElementById('pdfScanStatus');
  box.classList.remove('hidden');
  box.textContent = text;
};

function loadTesseract() {
  if (window.Tesseract) return Promise.resolve();
  if (!tesseractLoading) {
    tesseractLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
      s.onload = resolve;
      s.onerror = () => { tesseractLoading = null; s.remove(); reject(new Error('offline')); };
      document.head.appendChild(s);
    });
  }
  return tesseractLoading;
}
async function createOcr(label) {
  await loadTesseract();
  const lang = document.getElementById('scanLang').value === 'zh' ? 'chi_sim' : 'eng';
  return Tesseract.createWorker(lang, 1, {
    logger: (m) => { if (m.status === 'recognizing text') scanStatus(`${label()} – nhận dạng ${Math.round(m.progress * 100)}%`); }
  });
}
/** Phóng to ảnh nhỏ / thu nhỏ ảnh quá lớn và chuyển xám để OCR chính xác hơn. */
async function prepareImage(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const long = Math.max(bmp.width, bmp.height);
  const scale = long > 2600 ? 2600 / long : long < 1400 ? Math.min(2, 1400 / long) : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.filter = 'grayscale(1) contrast(1.25)';
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return canvas;
}

async function scanPdfVocabulary() {
  const files = Array.from(document.getElementById('pdfFileInput').files || []);
  const pasted = document.getElementById('scanTextInput').value.trim();
  if (!files.length && !pasted) return showToast('Hãy chọn PDF, ảnh, hoặc dán văn bản trước.');
  const btn = document.getElementById('scanPdfBtn');
  btn.disabled = true;
  let ocr = null, label = '';
  const getOcr = async () => ocr || (ocr = await createOcr(() => label));
  const texts = pasted ? [pasted] : [];
  try {
    for (const file of files) {
      if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
        if (!window.pdfjsLib) throw new Error('pdf');
        const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
        const start = Math.max(1, parseInt(document.getElementById('pdfPageStart').value, 10) || 1);
        const end = Math.min(pdf.numPages, Math.max(start, parseInt(document.getElementById('pdfPageEnd').value, 10) || start));
        let ocrPages = 0;
        for (let p = start; p <= end; p++) {
          label = `Trang ${p}/${end}`;
          scanStatus(`${label} – đang đọc…`);
          const page = await pdf.getPage(p);
          const content = await page.getTextContent();
          let text = content.items.map((i) => i.str + (i.hasEOL ? '\n' : '')).join(' ');
          if (text.replace(/\s/g, '').length < 40 && ocrPages < 15) {
            // Trang là ảnh scan: vẽ ra rồi nhận dạng chữ
            const viewport = page.getViewport({ scale: 2 });
            const canvas = document.createElement('canvas');
            canvas.width = viewport.width;
            canvas.height = viewport.height;
            await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
            text = (await (await getOcr()).recognize(canvas)).data.text;
            ocrPages++;
          }
          texts.push(text);
        }
        document.getElementById('pdfFileInfo').textContent = `${file.name} (${pdf.numPages} trang) • đã quét trang ${start}–${end}`;
      } else {
        label = file.name;
        scanStatus(`${label} – đang chuẩn bị ảnh…`);
        texts.push((await (await getOcr()).recognize(await prepareImage(file))).data.text);
      }
    }
    extractedPdfCandidates = buildCandidates(texts.join('\n'), document.getElementById('scanLang').value);
    const picked = extractedPdfCandidates.filter((x) => x.selected).length;
    scanStatus(extractedPdfCandidates.length
      ? `Tìm thấy ${extractedPdfCandidates.length} từ. Đã chọn sẵn ${picked} từ – bấm vào để chọn/bỏ.`
      : 'Không tìm thấy từ nào. Hãy thử ảnh rõ hơn, chụp thẳng, đủ sáng.');
    renderExtractedPdfWords();
  } catch (err) {
    console.error(err);
    scanStatus(err.message === 'offline'
      ? 'Cần có mạng trong lần quét ảnh đầu tiên để tải bộ nhận dạng chữ.'
      : 'Không đọc được file này (PDF có mật khẩu, hoặc định dạng ảnh không hỗ trợ).');
  } finally {
    if (ocr) await ocr.terminate();
    btn.disabled = false;
  }
}

function buildCandidates(raw, lang) {
  const text = raw.replace(/­/g, '').replace(/([A-Za-z])-\s*\n\s*([a-z])/g, '$1$2').replace(/[ \t\r\n]+/g, ' ');
  const existing = new Set(currentUser().decks.flatMap((d) => d.cards)
    .flatMap((c) => [String(c.english || '').toLowerCase(), c.chinese]));
  const found = new Map();
  const add = (word, at, len, extra = {}) => {
    const item = found.get(word) || { word, count: 0, lower: 0, key: false, sentence: '' };
    item.count++;
    if (extra.lower) item.lower++;
    if (extra.key) item.key = true;
    if (!item.sentence) {
      const from = Math.max(text.lastIndexOf('. ', at), text.lastIndexOf('? ', at), text.lastIndexOf('。', at), at - 160);
      const rest = text.slice(at, at + 160);
      const stop = rest.search(/[.?!。？！]/);
      const sentence = text.slice(from < 0 ? 0 : from + 1, stop < 0 ? at + len : at + stop + 1).trim();
      if (sentence.split(' ').length >= 5 || lang === 'zh') item.sentence = sentence.slice(0, 180);
    }
    found.set(word, item);
  };

  if (lang === 'zh') {
    const seg = window.Intl?.Segmenter ? new Intl.Segmenter('zh', { granularity: 'word' }) : null;
    // OCR hay chèn khoảng trắng giữa các chữ Hán
    const zh = text.replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, '');
    const parts = seg ? Array.from(seg.segment(zh), (s) => s.segment) : (zh.match(/\p{Script=Han}{2,4}/gu) || []);
    parts.filter((w) => /^\p{Script=Han}{2,}$/u.test(w)).forEach((w) => add(w, Math.max(0, text.indexOf(w)), w.length, { lower: true }));
  } else {
    const re = /[A-Za-z]+(?:[-'][A-Za-z]+)*/g;
    let m;
    while ((m = re.exec(text))) {
      const token = m[0].replace(/'s$/, '');
      if (token.length < 3 || token.length > 24) continue;
      const after = text.slice(m.index + m[0].length, m.index + m[0].length + 14);
      // Từ khoá kiểu sách từ vựng: "word (n)", "word adj.", "word /.../"
      const key = /^\s*(\((n|v|adj|adv|phr)[^)]{0,10}\)|(n|v|adj|adv)\.|\/[^/ ][^/]{0,20}\/)/.test(after);
      add(token.toLowerCase(), m.index, m[0].length, { lower: token[0] === token[0].toLowerCase(), key });
    }
    // Gộp số nhiều / -ed / -ing vào từ gốc nếu từ gốc cũng xuất hiện
    for (const [w, item] of [...found]) {
      const bases = [w.replace(/ies$/, 'y'), w.replace(/es$/, ''), w.replace(/s$/, ''), w.replace(/ed$/, ''), w.replace(/d$/, ''), w.replace(/ing$/, ''), w.replace(/ing$/, 'e')];
      const base = bases.find((b) => b !== w && b.length > 2 && found.has(b));
      if (!base) continue;
      const target = found.get(base);
      target.count += item.count; target.lower += item.lower; target.key = target.key || item.key;
      found.delete(w);
    }
  }

  const list = [...found.values()]
    .filter((x) => x.key || x.lower > 0 || lang === 'zh' || text.length < 600) // bỏ tên riêng
    .map((x) => ({ ...x, exists: existing.has(x.word), selected: false }));
  // Ưu tiên: từ khoá sách, rồi từ dài/khó, rồi số lần xuất hiện
  const score = (x) => (x.key ? 1000 : 0) + (isBasicWord(x.word) ? -500 : 0) + Math.min(x.word.length, 12) * (lang === 'zh' ? 1 : 3) + Math.min(x.count, 6) * 2;
  list.sort((a, b) => score(b) - score(a));
  list.filter((x) => !x.exists && !isBasicWord(x.word)).slice(0, 10).forEach((x) => { x.selected = true; });
  return list;
}

function visibleCandidates() {
  const filter = document.getElementById('pdfFilterBasicCheckbox').checked;
  return extractedPdfCandidates.filter((x) => !filter || !isBasicWord(x.word));
}
function renderExtractedPdfWords() {
  const container = document.getElementById('pdfWordsContainer');
  const visible = visibleCandidates();
  container.innerHTML = !visible.length
    ? '<p class="text-xs text-slate-400 text-center py-8">Chưa có từ vựng hiển thị.</p>'
    : '<div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">' + visible.slice(0, 200).map((item) => `
      <label class="flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-xl border text-xs cursor-pointer ${item.selected ? 'bg-indigo-50 border-indigo-400 text-indigo-900 font-bold' : 'bg-white border-slate-200 text-slate-700'}">
        <span class="flex items-center gap-1.5 truncate">
          <input type="checkbox" ${item.selected ? 'checked' : ''} onchange="togglePdfWord(${extractedPdfCandidates.indexOf(item)})" class="rounded text-indigo-600" />
          <span class="truncate">${escapeHtml(item.word)}</span>
        </span>
        <span class="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 shrink-0">${item.exists ? 'Đã có' : item.key ? '★' : item.count + 'x'}</span>
      </label>`).join('') + '</div>';
  updatePdfSelectedCounter();
}
function togglePdfWord(i) {
  extractedPdfCandidates[i].selected = !extractedPdfCandidates[i].selected;
  renderExtractedPdfWords();
}
function toggleSelectAllPdfWords(on) {
  extractedPdfCandidates.forEach((x) => { x.selected = false; });
  if (on) visibleCandidates().filter((x) => !x.exists).slice(0, 25).forEach((x) => { x.selected = true; });
  renderExtractedPdfWords();
}
function updatePdfSelectedCounter() {
  const n = extractedPdfCandidates.filter((x) => x.selected).length;
  document.getElementById('pdfSelectedCountText').textContent = `Đã chọn: ${n} từ (tối đa 25 từ/lượt)`;
}

async function importSelectedPdfWords() {
  const selected = extractedPdfCandidates.filter((x) => x.selected).slice(0, 25);
  if (!selected.length) return showToast('Hãy chọn ít nhất 1 từ.');
  const deckId = document.getElementById('pdfTargetDeckSelect').value;
  const lang = document.getElementById('scanLang').value;
  const btn = document.getElementById('importPdfWordsBtn');
  btn.disabled = true;
  let added = 0;
  try {
    for (let i = 0; i < selected.length; i++) {
      const item = selected[i];
      scanStatus(`Đang tra nghĩa (${i + 1}/${selected.length}): "${item.word}"…`);
      const info = (await lookupWordData(item.word, lang)) || {};
      // Lấy lại bộ thẻ sau mỗi lần chờ vì đồng bộ có thể vừa cập nhật dữ liệu
      const deck = currentUser().decks.find((d) => d.id === deckId);
      if (!deck) break;
      const card = { id: newId('c_'), order: Date.now(), nextReview: 0, interval: 0, reps: 0 };
      CARD_FIELDS.forEach((f) => { card[f] = info[f] || ''; });
      card.english = card.english || (lang === 'en' ? item.word : '');
      card.chinese = card.chinese || (lang === 'zh' ? item.word : '');
      card.pos = card.pos || 'noun (n.)';
      card.meaning = card.meaning || '(Chưa có nghĩa – bấm sửa để bổ sung)';
      // Ưu tiên câu ví dụ lấy đúng từ sách
      if (item.sentence && !card.exampleEn && lang === 'en') {
        card.exampleEn = item.sentence;
        [card.exampleZh, card.exampleVi] = await Promise.all([
          fetchTranslation(item.sentence, 'en|zh-CN'), fetchTranslation(item.sentence, 'en|vi')]);
      }
      const fresh = currentUser().decks.find((d) => d.id === deckId);
      if (!fresh) break;
      fresh.cards.unshift(card);
      saveAppStore();
      item.selected = false;
      item.exists = true;
      added++;
    }
  } finally {
    btn.disabled = false;
  }
  renderExtractedPdfWords();
  closeModal('pdfImportModal');
  refreshAllUI();
  showToast(`Đã tạo ${added} thẻ mới cho cả nhà.`);
}
