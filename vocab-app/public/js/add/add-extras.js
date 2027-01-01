// Extras on the "Add" page: attach a file or photo, ready-made word packs, video ideas.
import { api } from '../core/api.js';
import { state, loadGroups } from '../core/state.js';
import { esc, toast, openModal, closeModal, $, icon } from '../core/ui.js';
import { PACKS, packSummary } from './packs-data.js';
import { FIELDS as BUILT_IN_FIELDS } from './channel-fields.js';
// the fields as the owner arranged them (sent with the settings), else the list that ships with the site
const chFields = () => (Array.isArray(state.config?.fields) && state.config.fields.length ? state.config.fields : BUILT_IN_FIELDS);
import { SITES } from './site-fields.js';
import { startJob } from '../core/bg-jobs.js';

/* ------------------------------------------------- attach a file or photo */

export const attachButtonHtml = () => `
  <label class="btn ghost" id="attachBtn" title="صورة لصفحة كلمات، PDF، Word أو ملف نصي">📎 إرفاق
    <input type="file" id="attachInput" accept="image/*,.pdf,.txt,.csv,.md,.srt,.vtt,.docx,.json,.xlsx,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden></label>`;

const MAX_PDF = 4 * 1024 * 1024;

async function imageDataUrl(file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.85);
}

const fileDataUrl = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(new Error('ما قدرنا نقرأ الملف.'));
  r.readAsDataURL(file);
});

/** Text of a .docx (a zip with word/document.xml), read in the browser. */
export async function docxText(buffer) {
  const b = new Uint8Array(buffer);
  const dv = new DataView(buffer);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 66000); i -= 1) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('ملف Word غير صالح.');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  for (let n = 0; n < count; n += 1) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const size = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nameLen));
    if (name === 'word/document.xml') {
      const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
      const raw = b.subarray(start, start + size);
      let xml;
      if (method === 0) xml = new TextDecoder().decode(raw);
      else {
        const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        xml = await new Response(stream).text();
      }
      return xml.replace(/<\/w:p>/g, '\n').replace(/<w:tab\/>/g, '\t').replace(/<[^>]+>/g, '')
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
        .replace(/\n{3,}/g, '\n\n').trim();
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error('ما لقينا نصًا في ملف Word.');
}

/**
 * Turn the attached file into text in the Add box, then run the usual analysis.
 * Photos and PDFs are read by AI; text and Word files are read here.
 */
export function bindAttach(view, { input, go, status }) {
  const fileInput = $('#attachInput', view);
  if (!fileInput) return;
  // A shown counter (seconds) and a reminder to stay on the page. It only paints the screen:
  // it does not call the server.
  let tick = 0;
  const STAY = 'خلّك على الصفحة عشان ما ينقطع الرفع.';
  const busy = (msg, since = Date.now()) => {
    clearInterval(tick);
    if (!msg) { status.innerHTML = ''; return; }
    const paint = () => {
      const s = Math.floor((Date.now() - since) / 1000);
      status.innerHTML = `<div class="loading-steps"><div class="loading-step active"><span class="dot"></span>${esc(msg)} · ${s} ث</div></div>`
        + `<div class="hint" style="margin-top:8px">⏳ ${STAY}</div>`;
    };
    paint();
    tick = setInterval(paint, 1000);
  };
  const fail = (msg) => { clearInterval(tick); status.innerHTML = `<div class="alert" style="margin-top:14px"><b>${esc(msg)}</b></div>`; };
  const useText = (text) => {
    input.value = text.slice(0, 50000);
    input.dispatchEvent(new Event('input'));
    go.click();
  };
  // one handler for both inputs: «ملف أو صورة» and the camera («التقط صورة»)
  const onPick = async (el) => {
    const file = el.files?.[0];
    el.value = '';
    if (!file) return;
    const name = file.name || 'file';
    const ext = name.toLowerCase().split('.').pop();
    const readJob = startJob('نقرأ الملف');
    try {
      // Words files (our JSON or Excel export): saved directly, no AI, in batches.
      const saveWords = async (items) => {
        const job = startJob('نحفظ الكلمات');
        try {
        let added = 0;
        let unchanged = 0; // already in «كلماتي» (or updated)
        let saved = 0; // the server answered for these
        const since = Date.now();
        const STEP = 100; // small steps: each one stays well inside the server's time limit
        // A step that hangs (the phone paused the page, the network dropped) is tried again.
        // Saving the same words twice is safe: the second time they show as «unchanged».
        const sendStep = async (part, last) => {
          for (let attempt = 1; ; attempt += 1) {
            try {
              return await Promise.race([
                api.importSave(part, undefined, last),
                new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 25000)),
              ]);
            } catch (err) {
              if (attempt >= 3) throw err;
              await new Promise((res) => setTimeout(res, 1500));
            }
          }
        };
        let done = 0;
        try {
          for (let i = 0; i < items.length; i += STEP) {
            busy(`نحفظ الكلمات… ${Math.min(i + STEP, items.length)} من ${items.length}`, since);
            job.set(`${Math.min(i + STEP, items.length)} من ${items.length}`);
            const r = await sendStep(items.slice(i, i + STEP), i + STEP >= items.length);
            added += r.results.filter((x) => x.result === 'added').length;
            unchanged += r.results.filter((x) => x.result !== 'added').length;
            saved += r.results.length;
            done = Math.min(i + STEP, items.length);
          }
        } catch {
          busy('');
          return fail(`توقف الحفظ عند ${done} من ${items.length}. ارفع الملف مرة ثانية، والكلمات اللي انحفظت ما تتكرر.`);
        }
        busy('');
        status.innerHTML = '';
        await loadGroups?.();
        const notSaved = items.length - saved; // skipped by the server (duplicates in the file or a failed word)
        toast(`أُضيفت ${added} · موجودة عندك ${unchanged} · ما انحفظت ${notSaved} · من ${items.length}`, 9000);
        } finally { job.done(); }
      };
      if (ext === 'xlsx' || file.type.includes('spreadsheetml')) {
        if (file.size > 600 * 1024) return fail('ملف Excel كبير. الحد ٦٠٠ كيلوبايت.');
        busy('نقرأ ملف Excel…');
        const r = await api.importXlsx(await fileDataUrl(file));
        if (!r.items.length) { busy(''); return fail('ما لقينا كلمات في الملف.'); }
        return saveWords(r.items);
      }
      if (ext === 'json' || file.type === 'application/json') {
        let data;
        try { data = JSON.parse(await file.text()); } catch { return fail('ملف JSON غير صالح.'); }
        const list = Array.isArray(data) ? data : data?.words;
        if (!Array.isArray(list) || !list.length) return fail('ما لقينا كلمات في الملف. لازم يكون ملف التصدير من «كلماتي».');
        return saveWords(list.filter((w) => w && w.term).map((w) => ({
          term: w.term,
          arabic: w.arabic || null,
          level: w.level || null,
          part_of_speech: w.part_of_speech || null,
          simple_english: w.simple_english || null,
          topic: w.topic || null,
          item_type: w.item_type || 'word',
          examples: (w.examples || []).filter((e) => e?.sentence).slice(0, 10)
            .map((e) => ({ sentence: e.sentence, arabic: e.arabic || null })),
        })));
      }
      if (file.type.startsWith('image/')) {
        if (!state.config?.ai?.configured) return fail('قراءة الصور تحتاج الذكاء الاصطناعي، وهو غير مفعّل.');
        busy('نقرأ الكلمات من الصورة…');
        const r = await api.extractWords('image', await imageDataUrl(file), name);
        busy('');
        if (!r.items.length) return fail('ما لقينا كلمات إنجليزية في الصورة.');
        return useText(r.items.map((i) => `${i.term} = ${i.arabic}`).join('\n'));
      }
      if (ext === 'pdf' || file.type === 'application/pdf') {
        if (file.size > MAX_PDF) return fail('ملف PDF كبير جدًا (الحد 4 ميغابايت). قسّمه أو أرسل صفحات أقل.');
        if (!state.config?.ai?.configured) return fail('قراءة ملفات PDF تحتاج الذكاء الاصطناعي، وهو غير مفعّل.');
        busy('نقرأ الكلمات من ملف PDF…');
        const r = await api.extractWords('pdf', await fileDataUrl(file), name);
        busy('');
        if (!r.items.length) return fail('ما لقينا كلمات إنجليزية في الملف.');
        return useText(r.items.map((i) => `${i.term} = ${i.arabic}`).join('\n'));
      }
      if (ext === 'docx') {
        busy('نقرأ ملف Word…');
        const text = await docxText(await file.arrayBuffer());
        busy('');
        return text ? useText(text) : fail('ملف Word فارغ.');
      }
      if (file.size > 2 * 1024 * 1024) return fail('الملف كبير جدًا.');
      const text = await file.text();
      return text.trim() ? useText(text) : fail('الملف فارغ.');
    } catch (err) {
      busy('');
      fail(err.message || 'ما قدرنا نقرأ الملف.');
    } finally {
      readJob.done();
    }
  };
  fileInput.addEventListener('change', () => onPick(fileInput));
  $('#attachCam', view)?.addEventListener('change', (e) => onPick(e.target));
}

/* ------------------------------------------------------- ready-made packs */

export const packsHtml = () => `
  <div class="tile-row">${PACKS.map((p) => `<button class="tile" data-pack="${p.key}" title="${esc(p.description)}"><span class="tile-ic">${p.key.includes('phrasal') ? icon.layers : icon.library}</span><span>${esc(p.name.replace(/\s*\(.*\)/, ''))}</span></button>`).join('')}
    <button class="tile" id="swTile"><span class="tile-ic">${icon.stars}</span><span>اقترح لي</span></button></div>`;

async function savePack(pack, mode, onProgress) {
  const { categories, total } = packSummary(pack);
  const existing = await api.groups();
  const groupFor = async (name) => {
    const found = existing.find((g) => g.name === name);
    if (found) return found.id;
    const g = await api.createGroup(name);
    existing.push(g);
    return g.id;
  };
  const prefix = pack.key === 'common-1000' ? 'أشهر 1000 · ' : '';
  const single = mode === 'single' ? await groupFor(pack.name) : null;
  const jobs = [];
  for (const c of categories) {
    const gid = single ?? await groupFor(`${prefix}${c.name}`);
    for (let i = 0; i < c.list.length; i += 50) {
      jobs.push({
        gid,
        items: c.list.slice(i, i + 50).map((w) => ({
          term: w.term,
          arabic: w.arabic,
          meaning_from: 'dictionary',
          level: c.level,
          item_type: pack.key === 'phrasal-100' ? 'phrasal verb' : 'word',
        })),
      });
    }
  }
  // A few batches at a time: fast, without overloading the server.
  let done = 0;
  let added = 0;
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const job = jobs[next];
      next += 1;
      const r = await api.importSave(job.items, [job.gid]);
      added += r.results.filter((x) => x.result === 'added').length;
      done += job.items.length;
      onProgress(done, total);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  await loadGroups?.();
  return { total, added };
}

export function bindPacks(view) {
  view.querySelectorAll('[data-pack]').forEach((btn) => btn.addEventListener('click', () => {
    const pack = PACKS.find((p) => p.key === btn.dataset.pack);
    const { categories, total } = packSummary(pack);
    openModal(`
      <h2 style="margin-bottom:6px">${pack.icon} ${esc(pack.name)}</h2>
      <p class="small ink-2">${esc(pack.description)}</p>
      <div class="tiny muted" style="margin:10px 0 6px">تحتوي ${total} كلمة في ${categories.length} مجموعة:</div>
      <div class="pack-cats">${categories.map((c) => `<details class="pack-cat"><summary><b>${esc(c.name)}</b> <span class="tiny muted">${c.list.length} كلمة · ${c.level}</span></summary>
        <div class="pack-words pw-grid">${c.list.map((w) => `<div class="pw-row"><b class="en-inline">${esc(w.term)}</b><span class="pw-ar">${esc(w.arabic)}</span></div>`).join('')}</div></details>`).join('')}</div>
      <div class="divider"></div>
      <div class="stack" style="gap:8px">
        <label class="row small" style="gap:8px"><input type="radio" name="packMode" value="grouped" checked> تنزيل في مجموعات مصنفة (${categories.length} مجموعة)</label>
        <label class="row small" style="gap:8px"><input type="radio" name="packMode" value="single"> تنزيل كمجموعة واحدة («${esc(pack.name)}»)</label>
      </div>
      <div id="packStatus" class="small" style="margin-top:10px"></div>
      <div class="btn-row" style="margin-top:12px"><button class="btn primary" id="packGo">⬇ تنزيل إلى كلماتي</button><button class="btn ghost" data-close>إلغاء</button></div>`, { wide: true });
    const root = $('#modalRoot');
    const goBtn = root.querySelector('#packGo');
    const st = root.querySelector('#packStatus');
    goBtn.addEventListener('click', async () => {
      const mode = root.querySelector('input[name="packMode"]:checked')?.value || 'grouped';
      goBtn.disabled = true;
      st.innerHTML = '<div class="bar"><span id="packBar" style="width:0%"></span></div><div class="tiny muted" id="packNum" style="margin-top:4px"></div>';
      try {
        const r = await savePack(pack, mode, (d, t) => {
          const bar = root.querySelector('#packBar');
          if (bar) bar.style.width = `${Math.round((100 * d) / t)}%`;
          const num = root.querySelector('#packNum');
          if (num) num.textContent = `${d} / ${t}`;
        });
        closeModal();
        toast(`تم ✓ ${r.added} كلمة جديدة في كلماتي (${r.total - r.added} كانت عندك)`);
        location.hash = '#/words';
      } catch (err) {
        goBtn.disabled = false;
        st.innerHTML = `<div class="alert">${esc(err.message)}</div>`;
      }
    });
  }));
}

/* --------------------------------------------------------- video ideas */

export const suggestionsHtml = () => '';
const suggestionsInner = () => `
  <div id="sugWrap" class="hidden" style="margin-top:10px">
    <div class="row between wrap" style="gap:6px"><b class="small">🎬 فيديوهات لك اليوم</b>
      <div class="row" style="gap:6px"><div class="segmented" id="sugLen"><button data-len="short">قصير</button><button data-len="medium">متوسط</button><button data-len="long">طويل</button></div></div></div>
    <div id="sugBox"></div></div>`;

export function bindSuggestions(view, { onPick }) {
  const box = $('#sugBox', view);
  if (!box) return;
  if (!state.config?.ai?.configured) {
    box.innerHTML = '<p class="tiny muted">الاقتراحات تحتاج الذكاء الاصطناعي.</p>';
    return;
  }
  let duration = null;
  let shown = 3;
  let last = null;
  const show = (len) => view.querySelectorAll('#sugLen [data-len]').forEach((b) => b.classList.toggle('active', b.dataset.len === len));
  const load = async (fresh = false) => {
    box.innerHTML = '<p class="tiny muted"><span class="spinner"></span> نبحث عن فيديوهات تناسبك…</p>';
    try {
      const r = last && !fresh && last.duration === duration ? last : await api.suggestVideos(duration, fresh);
      last = r;
      duration = r.duration;
      show(duration);
      box.innerHTML = `
        ${r.videos.length ? `<div class="vd-rows2">${r.videos.map((v) => `
          <button type="button" class="vd-card" data-url="${esc(v.url)}" title="${esc(v.why_ar || v.title)}">
            <img class="vd-thumb" src="${esc(v.thumbnail)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
            <b class="en clamp2">${esc(v.title)}</b>
            <span class="tiny muted en clamp1">${esc(v.channel || '')}${v.minutes ? ` · ~${Math.round(v.minutes)} د` : ''}</span></button>`).join('')}</div>`
          : '<p class="tiny muted">ما لقينا فيديوهات مؤكدة هذه المرة — جرّب البحث بالمواضيع أدناه.</p>'}
        ${r.topics.length ? `<div class="tiny muted" style="margin:12px 0 6px">ابحث في يوتيوب عن مواضيع مشابهة (بنفس الطول):</div>
          <div class="row wrap" style="gap:6px">${r.topics.map((t) => `<a class="chip topic-chip" href="${esc(t.url)}" target="_blank" rel="noopener">${esc(t.label_ar)} · <span class="en-inline">${esc(t.query)}</span></a>`).join('')}</div>` : ''}`;
      box.querySelectorAll('[data-url]').forEach((b) => b.addEventListener('click', () => onPick(b.dataset.url)));
      $('#sugMoreV', box)?.addEventListener('click', () => { shown += 3; load(); });
    } catch (err) {
      box.innerHTML = `<p class="tiny muted">${esc(err.message)}</p>`;
    }
  };
  view.querySelectorAll('#sugLen [data-len]').forEach((b) => b.addEventListener('click', () => {
    duration = b.dataset.len;
    shown = 3;
    load();
  }));
  // closed until asked: one AI call a day at most (the server keeps today's list)
  $('#sugOpen', view)?.addEventListener('click', () => {
    const w = $('#sugWrap', view);
    w.classList.toggle('hidden');
    $('#sugOpen', view).classList.toggle('on', !w.classList.contains('hidden'));
    if (!w.classList.contains('hidden') && !last) load();
  });
}

/* ------------------------------------------------ suggest new words */

const FIELDS = ['عام', 'عمل وإدارة', 'سفر', 'تقنية', 'طب وصحة', 'دراسة', 'مشاعر وعلاقات', 'أكاديمي', 'مال واقتصاد', 'رياضة', 'قانون', 'تربية وتعليم', 'مطاعم وطبخ', 'تصميم وفنون', 'تسويق ومبيعات', 'هندسة'];
const FIELD_EN = { 'عام': 'general everyday English', 'عمل وإدارة': 'business and management', 'سفر': 'travel', 'تقنية': 'technology', 'طب وصحة': 'medicine and health', 'دراسة': 'school and study', 'مشاعر وعلاقات': 'feelings and relationships', 'أكاديمي': 'academic English', 'مال واقتصاد': 'money and economy', 'رياضة': 'sports', 'قانون': 'law and legal English', 'تربية وتعليم': 'education and teaching', 'مطاعم وطبخ': 'restaurants, cooking and food service', 'تصميم وفنون': 'design and the arts', 'تسويق ومبيعات': 'marketing and sales', 'هندسة': 'engineering' };

export const suggestWordsHtml = () => `
  <div class="card suggest-words hidden" id="swCard">
    <div class="row between wrap" style="gap:8px"><b>✨ اقترح لي</b><span class="tiny muted">جديدة — ليست عندك في «كلماتي»</span></div>
    <div class="row wrap" style="gap:10px;margin-top:10px">
      <label class="small">العدد <select class="input sm" id="swCount"><option>10</option><option selected>20</option><option>30</option><option>50</option></select></label>
      <label class="small">المستوى <select class="input sm" id="swLevel"><option value="">كل المستويات (مزيج)</option><option>A1</option><option>A2</option><option>B1</option><option>B2</option><option>C1</option><option>C2</option></select></label>
      <input class="input sm" id="swTopic" placeholder="اكتب هنا مجالك أو مهنتك إذا ما لقيته تحت…" style="flex:1;min-width:150px">
    </div>
    <div class="row wrap" style="gap:6px;margin-top:8px">${FIELDS.map((f) => `<button type="button" class="gchip" data-field="${esc(f)}">${esc(f)}</button>`).join('')}</div>
    <div class="btn-row" style="margin-top:12px"><button class="btn primary" id="swGo">اقترح</button></div>
    <div id="swBox"></div>
  </div>`;

export function bindSuggestWords(view) {
  const box = $('#swBox', view);
  if (!box) return;
  $('#swTile', view)?.addEventListener('click', () => { const c = $('#swCard', view); c.classList.toggle('hidden'); $('#swTile', view).classList.toggle('on', !c.classList.contains('hidden')); });
  const topicEl = $('#swTopic', view);
  const kind = 'words';
  view.querySelectorAll('[data-field]').forEach((b) => b.addEventListener('click', () => {
    view.querySelectorAll('[data-field]').forEach((x) => x.classList.toggle('on', x === b && !b.classList.contains('on')));
    topicEl.value = b.classList.contains('on') ? b.dataset.field : '';
  }));
  $('#swGo', view).addEventListener('click', async () => {
    if (!state.config?.ai?.configured) {
      box.innerHTML = '<p class="tiny muted">الاقتراحات تحتاج الذكاء الاصطناعي.</p>';
      return;
    }
    const btn = $('#swGo', view);
    btn.disabled = true;
    box.innerHTML = `<p class="tiny muted" style="margin-top:10px"><span class="spinner"></span> نختار كلمات جديدة لك…</p>`;
    const topic = topicEl.value.trim();
    try {
      // ⚡ Small parallel batches of 10, and more rounds until the number asked for is reached
      // (words already in «كلماتي» are dropped, so one round often gives fewer) — shown as they come.
      const want = Number($('#swCount', view).value) || 20;
      const body = { level: $('#swLevel', view).value, topic: FIELD_EN[topic] || topic };
      const items = [];
      const seenT = new Set();
      let lastErr = null;
      for (let round = 0; round < 6 && items.length < want; round += 1) {
        const need = want - items.length;
        const parts = Array.from({ length: Math.ceil(need / 10) }, (_, k) => Math.min(10, need - k * 10));
        const got = await Promise.allSettled(parts.map((n, k) => api.suggestWords({ ...body, kind, count: Math.max(5, n), part: k, parts: parts.length, round, extra: [...seenT] })));
        lastErr = got.find((g) => g.status === 'rejected')?.reason || lastErr;
        const before = items.length;
        for (const it of got.filter((g) => g.status === 'fulfilled').flatMap((g) => g.value.items)) {
          const k = it.term.toLowerCase();
          if (seenT.has(k) || items.length >= want) continue;
          seenT.add(k);
          items.push(it);
        }
        if (items.length < want) box.innerHTML = `<p class="tiny muted" style="margin-top:10px"><span class="spinner"></span> لقينا ${items.length} من ${want} — نكمل البحث…</p>${items.map((it) => `<div class="sw-item"><div><b class="en-inline">${esc(it.term)}</b> <span class="ink-2">${esc(it.arabic)}</span></div></div>`).join('')}`;
        if (items.length === before && round > 0) break; // nothing new any more
      }
      if (!items.length && lastErr) throw lastErr;
      box.innerHTML = `${items.length < want ? `<p class="tiny muted" style="margin-top:10px">لقينا ${items.length} كلمة جديدة بس في هذا المجال (الباقي عندك في «كلماتي») — اضغط «اقترح» مرة ثانية لمزيد.</p>` : ''}
        <div class="sw-list">${items.map((it, k) => `<label class="sw-item"><input type="checkbox" class="check" data-k="${k}" checked>
          <div style="min-width:0"><b class="en-inline">${esc(it.term)}</b> <span class="chip">${esc(it.level)}</span> <span class="ink-2">${esc(it.arabic)}</span>
          ${it.example ? `<div class="en small" dir="ltr">${esc(it.example)}</div><div class="tiny muted">${esc(it.example_ar)}</div>` : ''}</div></label>`).join('')}</div>
        <div class="btn-row" style="margin-top:10px"><button class="btn primary" id="swSave">احفظ المحدد في كلماتي</button><button class="btn ghost" id="swAll">تحديد/إلغاء الكل</button></div>`;
      $('#swAll', view).addEventListener('click', () => {
        const boxes = [...box.querySelectorAll('input[data-k]')];
        const all = boxes.every((x) => x.checked);
        boxes.forEach((x) => { x.checked = !all; });
      });
      $('#swSave', view).addEventListener('click', async () => {
        const chosen = [...box.querySelectorAll('input[data-k]:checked')].map((x) => items[Number(x.dataset.k)]);
        if (!chosen.length) return toast('اختر كلمة واحدة على الأقل');
        const save = $('#swSave', view);
        save.disabled = true;
        try {
          const res = await api.importSave(chosen.map((it) => ({
            term: it.term, arabic: it.arabic, level: it.level, meaning_from: 'ai', 
            examples: it.example ? [{ sentence: it.example, arabic: it.example_ar || null }] : [],
          })));
          toast(`تم حفظ ${res.results.filter((x) => x.result !== 'unchanged').length} كلمة ✓`);
          box.innerHTML = '<p class="small" style="margin-top:10px">✓ حُفظت في «كلماتي». <a href="#/words">افتحها</a> أو اضغط «اقترح» لكلمات أخرى.</p>';
        } catch (err) {
          save.disabled = false;
          toast(err.message);
        }
      });
    } catch (err) {
      box.innerHTML = `<p class="tiny muted" style="margin-top:10px">${esc(err.message)}</p>`;
    } finally {
      btn.disabled = false;
    }
  });
}

/* --------------------------------------------------- suggested channels */

export const channelsHtml = () => `
  ${curatedBoxHtml()}
  <div id="favBox" class="fav-box hidden">
    <div class="row wrap" style="gap:6px;margin-bottom:8px"><button class="btn primary" id="chSimilar">${icon.stars} قنوات مشابهة</button><button class="btn primary" id="sugOpen">${icon.video} فيديوهات مشابهة</button><button class="btn sm ghost" id="chAdd">＋ قناة</button><button class="btn sm ghost" id="chEdit">✎ تعديل</button></div>
    ${suggestionsInner()}
    <div id="chBox"><p class="tiny muted"><span class="spinner"></span></p></div>
    <div id="chExtra"></div>
  </div>`;

const initials = (name) => esc(String(name || '?').trim().slice(0, 1).toUpperCase());
// the channel's real picture (checked once on YouTube for everyone), else unavatar, else its first letter
const avatar = (c) => {
  const logo = c.logo || (c.handle && chkCache[c.handle]?.logo) || (c.handle && chkCache[c.handle.toLowerCase()]?.logo);
  const src = logo || (c.handle ? `https://unavatar.io/youtube/${encodeURIComponent(c.handle)}?fallback=false` : '');
  return `<span class="ch-ava" aria-hidden="true">${src ? `<img src="${esc(src)}" alt="" loading="lazy" onerror="this.remove()">` : ''}<span>${initials(c.name)}</span></span>`;
};

export function bindChannels(view, { onPick }) {
  const box = $('#chBox', view);
  const extra = $('#chExtra', view);
  if (!box) return;
  let list = [];
  let edit = false;
  let open = null;
  const draw = () => {
    const shown = list.filter((c) => edit || !c.hidden);
    box.innerHTML = edit ? `<div class="ch-grid">${shown.map((c) => `
      <div class="ch-card ${c.hidden ? 'is-hidden' : ''} ${open === c.id ? 'open' : ''}" data-ch="${esc(c.id)}">
        ${edit ? `<div class="ch-main">` : `<a class="ch-main" href="${esc(c.url)}" target="_blank" rel="noopener" title="افتح القناة في يوتيوب">`}${avatar(c)}<span class="ch-txt"><b class="en-inline">${esc(c.name)}</b><span class="tiny muted">${c.pinned ? '📌 ' : ''}${esc(c.field || '')}</span></span>${edit ? '</div>' : '</a>'}
        ${edit ? '' : `<button type="button" class="btn icon sm ghost ch-vids" data-open="${esc(c.id)}" title="فيديوهات من القناة هنا" aria-label="فيديوهات من القناة هنا">${icon.video}</button>`}
        ${edit ? `<div class="ch-tools">
          <button class="btn icon sm ghost" data-act="${c.pinned ? 'unpin' : 'pin'}" title="${c.pinned ? 'إلغاء التثبيت' : 'تثبيت في الأعلى'}">📌</button>
          ${c.kind === 'custom' ? '<button class="btn icon sm ghost" data-act="edit" title="تعديل">✎</button>' : ''}
          <button class="btn icon sm ghost" data-act="${c.hidden ? 'show' : c.kind === 'custom' ? 'remove' : 'hide'}" title="${c.hidden ? 'إظهار' : 'حذف من القائمة'}">${c.hidden ? '↺' : '✕'}</button></div>` : ''}
      </div>`).join('')}</div>
      <p class="tiny muted">📌 للتثبيت في الأعلى · ✕ للحذف من القائمة · ↺ لإرجاع قناة محذوفة.</p>`
      // like the channels by field: picture on top, name under it, two rows that scroll sideways
      : `<div class="fd-grid fd-rows2 fav-rows">${shown.map((c) => `
      <div class="fd-card fav-card ${open === c.id ? 'open' : ''}" data-ch="${esc(c.id)}">
        <a class="fav-go" href="${esc(c.url)}" target="_blank" rel="noopener" title="افتح القناة في يوتيوب">${avatar(c)}<b class="en">${esc(c.name)}</b><span class="tiny muted fd-desc">${c.pinned ? '📌 ' : ''}${esc(c.field || '')}</span></a>
        <button type="button" class="fav-vids" data-open="${esc(c.id)}" title="فيديوهات من القناة هنا" aria-label="فيديوهات من القناة هنا">${icon.video}</button></div>`).join('')}</div>
      <p class="tiny muted">اضغط القناة تفتح في يوتيوب · 🎬 لفيديوهاتها هنا.</p>`;
    $('#chEdit', view).classList.toggle('primary', edit);
  };
  const load = async () => {
    try {
      list = (await api.channels()).channels;
      draw();
      // pictures: ask the server once for the channels this browser has not checked yet
      const need = [...new Set(list.map((c) => c.handle).filter((h) => h && !chkCache[h]))].slice(0, 40);
      if (need.length) {
        api.channelCheck(need).then((r) => {
          for (const [h, v] of Object.entries(r.channels || {})) if (v) chkCache[h] = v;
          saveChk();
          draw();
        }).catch(() => {});
      }
    } catch (err) {
      box.innerHTML = `<p class="tiny muted">${esc(err.message)}</p>`;
    }
  };
  const act = async (body) => {
    try {
      await api.channelAction(body);
      await load();
    } catch (err) {
      toast(err.message);
    }
  };
  const showVideos = async (c, fresh = false) => {
    open = c.id;
    draw();
    extra.innerHTML = `<div class="card ch-videos"><div class="row between wrap" style="gap:8px"><b>🎬 من قناة <span class="en-inline">${esc(c.name)}</span></b>
      <span class="btn-row"><a class="btn sm ghost" href="${esc(c.url)}" target="_blank" rel="noopener">فتح القناة في يوتيوب ↗</a><button class="btn sm ghost" id="chMore">↻</button></span></div>
      <div id="chVids"><p class="tiny muted"><span class="spinner"></span> نبحث عن فيديوهات من القناة…</p></div></div>`;
    $('#chMore', extra).addEventListener('click', () => showVideos(c, true));
    try {
      const r = await api.channelVideos(c.name, fresh);
      $('#chVids', extra).innerHTML = r.videos.length ? `<div class="grid cols-3">${r.videos.map((v) => `
        <div class="video-mini sug-card"><img class="sug-thumb" src="${esc(v.thumbnail)}" alt="" loading="lazy">
          <div style="min-width:0"><div class="en small clamp2" style="font-weight:600">${esc(v.title)}</div>
          <button class="btn sm primary" data-url="${esc(v.url)}" style="margin-top:6px">أضف وتعلّم</button></div></div>`).join('')}</div>`
        : `<p class="tiny muted">ما لقينا فيديوهات مؤكدة — افتح القناة في يوتيوب وانسخ رابط أي فيديو والصقه فوق.</p>`;
      extra.querySelectorAll('[data-url]').forEach((b) => b.addEventListener('click', () => onPick(b.dataset.url)));
    } catch (err) {
      $('#chVids', extra).innerHTML = `<p class="tiny muted">${esc(err.message)}</p>`;
    }
  };
  // ＋ قناة: paste the link or @handle — the channel's name comes by itself (✎ to change it later)
  const askChannel = async (c = null) => {
    const link = prompt(c ? 'رابط القناة أو @handle' : 'الصق رابط القناة أو @handle — الاسم يطلع تلقائي', c?.handle ? `@${c.handle}` : c?.url || '');
    if (link == null) return;
    const l = link.trim();
    const isHandle = /^@?[A-Za-z0-9._-]+$/.test(l) && !/^https?:/.test(l);
    const body = { action: c ? 'edit' : 'add', id: c?.id, handle: isHandle ? l : '', url: isHandle ? '' : l };
    let name = c ? prompt('اسم القناة', c.name || '') : '';
    if (c && !name?.trim()) return;
    if (!l && !c) name = prompt('اسم القناة', '');
    if (!c && !l && !name?.trim()) return;
    try {
      await api.channelAction({ ...body, name: (name || '').trim() });
      await load();
      if (!c) toast(`✓ أُضيفت${list[0]?.name ? `: ${list[0].name}` : ''} — تقدر تعدّل اسمها من «✎ تعديل»`);
    } catch (err) {
      if (err.data?.code !== 'need_name') return toast(err.message);
      const typed = prompt('ما لقينا اسم القناة — اكتبه', '');
      if (typed?.trim()) await act({ ...body, name: typed.trim() });
    }
  };
  box.addEventListener('click', (e) => {
    const card = e.target.closest('[data-ch]');
    if (!card) return;
    const c = list.find((x) => x.id === card.dataset.ch);
    const a = e.target.closest('[data-act]')?.dataset.act;
    if (a === 'edit') return askChannel(c);
    if (a) return act({ action: a, id: c.id });
    if (e.target.closest('[data-open]') && !edit) {
      if (open === c.id) { open = null; extra.innerHTML = ''; return draw(); }
      showVideos(c);
    }
  });
  $('#chEdit', view).addEventListener('click', () => { edit = !edit; draw(); });
  $('#chAdd', view).addEventListener('click', () => askChannel());
  $('#chSimilar', view).addEventListener('click', async () => {
    if (!state.config?.ai?.configured) return toast('تحتاج الذكاء الاصطناعي');
    extra.innerHTML = '<p class="tiny muted"><span class="spinner"></span> نبحث عن قنوات مشابهة لقنواتك…</p>';
    try {
      const r = await api.similarChannels();
      extra.innerHTML = `<div class="card ch-videos"><b>✨ قنوات مشابهة</b><div class="ch-sim">${r.channels.map((c, k) => `
        <div class="ch-sim-row">${avatar(c)}<div style="flex:1;min-width:0"><b class="en-inline">${esc(c.name)}</b> <span class="tiny muted">${esc(c.field)}</span><div class="tiny ink-2">${esc(c.why_ar)}</div></div>
        <a class="btn sm ghost" href="${esc(c.url)}" target="_blank" rel="noopener">↗</a><button class="btn sm" data-addsim="${k}">＋ أضف</button></div>`).join('')}</div></div>`;
      extra.querySelectorAll('[data-addsim]').forEach((b) => b.addEventListener('click', async () => {
        const c = r.channels[Number(b.dataset.addsim)];
        b.disabled = true;
        await act({ action: 'add', name: c.name, handle: c.handle, field: c.field });
        b.textContent = '✓ أُضيفت';
      }));
    } catch (err) {
      extra.innerHTML = `<p class="tiny muted">${esc(err.message)}</p>`;
    }
  });
  load();
}

/* ------------------------------------------- 📚 channels by field (checked once on the server) */
const LV = [['', 'كل المستويات'], ['1', 'سهل'], ['2', 'متوسط'], ['3', 'صعب']];
const FIELD_IC = { stories: 'bookOpen', books: 'library', talk: 'chat', beginner: 'sprout', science: 'flask', neuro: 'brain', psych: 'heart', cartoon: 'palette', comedy: 'smile', vlogs: 'video', tech: 'cpu', cooking: 'chef', sport: 'ball', history: 'landmark', health: 'pulse', spirit: 'stars', speakers: 'mic', podcast: 'podcast', self: 'target', news: 'news', business: 'briefcase', kids: 'child', travel: 'plane', adventure: 'compass', economy: 'chart', environment: 'sun', geography: 'flag', design: 'pen', animals: 'heart', space: 'sparkle', lifestyle: 'home', philosophy: 'quote', education: 'cards' };
const fic = (k) => `<span class="ic">${icon[FIELD_IC[k]] || ''}</span>`;
const CHK_KEY = 'ytch.v1';
const chkCache = (() => { try { return JSON.parse(localStorage.getItem(CHK_KEY) || '{}'); } catch { return {}; } })();
const saveChk = () => { try { localStorage.setItem(CHK_KEY, JSON.stringify(chkCache)); } catch { /* ignore */ } };

export const fieldsHtml = () => `
  <div class="section-title"><h2 id="fdTitle">مصادر التعلم</h2></div>
  <div class="fd-tools" id="fdTools">
    <div class="segmented fd-kind" id="fdKind"><button type="button" class="active" data-fk="channels">${icon.video} قنوات</button><button type="button" data-fk="sites">${icon.globe} مواقع</button><button type="button" data-fk="videos">🎬 مقاطع</button></div>
    <span class="fd-sp"></span>
    <button type="button" class="fd-sq" id="lvBtn" aria-label="الفلتر (المستوى والمجال)" title="الفلتر">${icon.funnel}<i class="fd-badge hidden" id="lvBadge"></i></button>
    <button type="button" class="fd-sq fav-chip" id="favChip" aria-label="المفضلة">${icon.star}</button>
  </div>
  <div class="fd-cap" id="fdDom"><span id="fdDomTxt">كل المجالات</span><span class="fd-domn" id="fdDomN"></span></div>
  ${channelsHtml()}
  <div id="siteFavBox" class="fav-box hidden"></div>
  <div class="fd-acc" id="fdAcc"><div class="fd-chips" id="fdChips">${chFields().map((f) => `<section class="fd-item" data-fdi="${f.k}">
    <button type="button" class="fd-head" data-fd="${f.k}" aria-expanded="false">${fic(f.k)}<b>${f.n}</b><span class="tiny muted fd-n" data-ch="${f.c.length}" data-st="${(SITES[f.k] || []).length}">${f.c.length} قناة</span><span class="fd-caret" aria-hidden="true">▾</span></button>
    <div class="fd-body"></div></section>`).join('')}</div><div class="fd-slot" id="fdSlot"></div></div>`;

export function bindFields(view) {
  const acc = $('#fdAcc', view);
  if (!acc) return;
  let box = null;
  // one field is always open: the last one used, else «مغامرات»
  let field = null;
  try { field = chFields().find((x) => x.k === localStorage.getItem('fields.last')) || null; } catch { /* ignore */ }
  field ??= chFields().find((x) => x.k === 'adventure') || chFields()[0];
  let lv = '';
  try { lv = localStorage.getItem('fields.level') || ''; } catch { /* ignore */ }
  // 📺 channels or 🌐 websites (the same fields, the same level filter)
  let kind = 'channels';
  try { kind = localStorage.getItem('fields.kind') === 'sites' ? 'sites' : 'channels'; } catch { /* ignore */ }
  const siteShown = {}; // field -> how many websites are on show («عرض المزيد» adds 6)
  const STEP = 6;
  // ⭐ «المفضلة» follows the tab: favourite channels on 📺, favourite websites on 🌐
  const fav = $('#favBox', view);
  const sbox = $('#siteFavBox', view);
  const SITE_BY_URL = new Map(Object.values(SITES).flat().map((s) => [s[1], s]));
  const sfKey = () => `sitefavs.${state.user?.id || 'me'}`;
  let siteFavs = new Set();
  try { siteFavs = new Set(JSON.parse(localStorage.getItem(sfKey()) || '[]')); } catch { /* none yet */ }
  const keepSiteFavs = () => { try { localStorage.setItem(sfKey(), JSON.stringify([...siteFavs])); } catch { /* ignore */ } };
  // the site's own icon (Google's favicon service); a failed picture is dropped and the first letter stays
  const siteLogo = (u) => { try { return `https://t1.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&url=${encodeURIComponent(new URL(u).origin)}&size=128`; } catch { return ''; } };
  const siteCard = (s) => `<div class="fd-card fd-wrap"><a class="fd-go" href="${esc(s[1])}" target="_blank" rel="noopener noreferrer" title="${esc(s[0])}"><span class="ch-ava site-ava" aria-hidden="true"><img src="${esc(siteLogo(s[1]))}" alt="" loading="lazy" referrerpolicy="no-referrer"><span>${esc(s[0].slice(0, 1).toUpperCase())}</span></span><b class="en">${esc(s[0])}<i class="fd-ldot" data-lv="${s[2]}" title="${LV[s[2]][1]}"></i></b><span class="tiny muted fd-desc">${esc(s[3])}</span><span class="tiny muted fd-type">${esc(s[4])}</span></a><button type="button" class="fd-fav${siteFavs.has(s[1]) ? ' on' : ''}" data-sf="${esc(s[1])}" aria-pressed="${siteFavs.has(s[1])}" aria-label="مفضلة" title="${siteFavs.has(s[1]) ? 'إزالة من المفضلة' : 'أضف للمفضلة'}">${icon.star}</button></div>`;
  const drawSiteFavs = () => {
    const list = [...siteFavs].map((u) => SITE_BY_URL.get(u)).filter(Boolean);
    sbox.innerHTML = `<div style="margin-bottom:8px"><b>⭐ مواقعي المفضلة</b> <span class="tiny muted">(${list.length})</span></div>
      ${list.length ? `<div class="fd-grid fd-rows2">${list.map(siteCard).join('')}</div>` : '<p class="tiny muted">اضغط ⭐ على أي موقع وبيظهر هنا.</p>'}`;
  };
  const showFav = (on) => {
    const sites = kind === 'sites';
    fav?.classList.toggle('hidden', sites || !on);
    sbox?.classList.toggle('hidden', !sites || !on);
    if (sites && on) drawSiteFavs();
    $('#favChip', view)?.classList.toggle('on', on);
    if (on) (sites ? sbox : fav)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  api.siteFavs().then((r) => {
    if (!Array.isArray(r?.favs)) return;
    siteFavs = new Set(r.favs);
    keepSiteFavs();
    draw();
    if (!sbox.classList.contains('hidden')) drawSiteFavs();
  }).catch(() => {});
  // a picture that does not load leaves the first letter
  view.addEventListener('error', (e) => { if (e.target.matches?.('.ch-ava img')) e.target.remove(); }, true);
  const ITEMS = [...acc.querySelectorAll('.fd-item')]; // their fixed order
  const fdChips = $('#fdChips', view);
  const fdSlot = $('#fdSlot', view);
  const chipsEnd = () => fdChips.classList.toggle('at-end', fdChips.scrollTop + fdChips.clientHeight >= fdChips.scrollHeight - 3);
  fdChips.addEventListener('scroll', chipsEnd, { passive: true });
  // the cards sit in a box that scrolls down: two rows in full, the third half-faded so you can tell there is more
  // two full rows show first; «المزيد» opens three rows (the box scrolls for the rest)
  let expanded = false;
  let lastKey = '';
  const fit = () => requestAnimationFrame(() => {
    const key = `${kind}|${field?.k}|${lv}`;
    if (key !== lastKey) { lastKey = key; expanded = false; }
    const g = box?.querySelector('.fd-grid');
    const c = g?.querySelector('.fd-card');
    if (!g || !c) return;
    const gap = parseFloat(getComputedStyle(g).rowGap) || 10;
    const rows = expanded ? 3 : 2;
    g.style.maxHeight = `${Math.round(c.offsetHeight * rows + gap * (rows - 1) + 22)}px`;
    // the fetch-more button waits until the box is opened
    const moreRow = box.querySelector('.more-row');
    box.querySelector('.fd-expand-row')?.remove();
    const cols = Math.max(1, getComputedStyle(g).gridTemplateColumns.split(' ').length);
    if (!expanded && g.children.length > 2 * cols) {
      moreRow?.classList.add('hidden');
      box.insertAdjacentHTML('beforeend', '<div class="more-row fd-expand-row"><button type="button" class="btn sm" id="fdExpand">المزيد ▾</button></div>');
    } else moreRow?.classList.remove('hidden');
    const end = () => g.classList.toggle('at-end', g.scrollTop + g.clientHeight >= g.scrollHeight - 4);
    g.addEventListener('scroll', end, { passive: true });
    end();
  });
  const draw = () => {
    const sites = kind === 'sites';
    view.querySelectorAll('#fdKind [data-fk]').forEach((b) => b.classList.toggle('active', b.dataset.fk === kind));
    const dm = $('#fdDomTxt', view);
    if (dm) dm.textContent = field?.n || 'كل المجالات';
    const dn = $('#fdDomN', view);
    if (dn && field) dn.textContent = sites ? `${(SITES[field.k] || []).length} موقع` : `${field.c.length} قناة`;
    const bd = $('#lvBadge', view);
    if (bd) { bd.classList.toggle('hidden', !lv); bd.dataset.lv = lv; }
    if (sites && !SITES[field?.k]) field = chFields().find((x) => x.k === 'travel') || chFields()[0];
    acc.querySelectorAll('.fd-item').forEach((it) => {
      it.classList.toggle('hidden', sites && !SITES[it.dataset.fdi]);
      const n = it.querySelector('.fd-n');
      if (n) n.textContent = sites ? `${n.dataset.st} موقع` : `${n.dataset.ch} قناة`;
    });
    acc.querySelectorAll('.fd-item').forEach((it) => {
      const open = it.dataset.fdi === field?.k;
      it.classList.toggle('open', open);
      it.querySelector('.fd-head').setAttribute('aria-expanded', String(open));
      if (!open) it.querySelector('.fd-body').innerHTML = '';
    });
    // the chips scroll inside a box of three rows; the chosen field opens full width right under it
    ITEMS.forEach((it) => (it.classList.contains('open') ? fdSlot : fdChips).appendChild(it));
    chipsEnd();
    box = field ? acc.querySelector(`[data-fdi="${field.k}"] .fd-body`) : null;
    if (!box) return;
    if (sites) {
      const all = (SITES[field.k] || []).filter((s) => !lv || String(s[2]) === lv);
      const shown = siteShown[field.k] || STEP;
      const part = all.slice(0, shown);
      box.innerHTML = `<div style="height:6px"></div>
        ${part.length ? `<div class="fd-grid fd-rows2">${part.map(siteCard).join('')}</div>` : '<p class="tiny muted">ما فيه مواقع بهذا المستوى هنا.</p>'}
        ${all.length > shown ? `<div class="more-row"><button type="button" class="btn sm" id="fdMore">＋ عرض المزيد (${all.length - shown})</button></div>`
    : part.length ? '<p class="tiny muted" style="text-align:center;margin-top:8px">هذي كل المواقع المتوفرة في هذا المجال — جرّب مجالًا أو مستوى ثاني.</p>' : ''}`;
      fit();
      return;
    }
    const extra = (moreOf[field.k] || []).filter((c) => !lv || String(c[2]) === lv);
    const list = [...field.c, ...extra].filter((c) => (!lv || String(c[2]) === lv) && chkCache[c[1]]?.ok !== false);
    const logo = (c) => {
      const k = chkCache[c[1]];
      const src = k?.logo || `https://unavatar.io/youtube/${encodeURIComponent(c[1])}?fallback=false`;
      return `<span class="ch-ava" aria-hidden="true"><img src="${esc(src)}" alt="" loading="lazy"><span>${esc(c[0].slice(0, 1).toUpperCase())}</span></span>`;
    };
    box.innerHTML = `<div style="height:6px"></div>
      ${list.length ? `<div class="fd-grid fd-rows2">${list.map((c) => `<div class="fd-card fd-wrap"><a class="fd-go" href="${esc(chkCache[c[1]]?.url || `https://www.youtube.com/@${encodeURIComponent(c[1])}`)}" target="_blank" rel="noopener" title="${esc(c[0])}">${logo(c)}<b class="en">${esc(c[0])}<i class="fd-ldot" data-lv="${c[2]}" title="${LV[c[2]][1]}"></i></b><span class="tiny muted fd-desc">${c[3] ? esc(c[3]) : ''}</span></a><button type="button" class="fd-fav" data-fh="${esc(c[1])}" data-fn="${esc(c[0])}" aria-label="مفضلة" title="أضف للمفضلة">${icon.star}</button></div>`).join('')}</div>` : '<p class="tiny muted">ما فيه قنوات بهذا المستوى هنا.</p>'}
      <div class="more-row"><button type="button" class="btn sm" id="fdMore">${moreBusy ? '<span class="spinner"></span>' : '＋'} المزيد</button></div>`;
    fit();
  };
  // ask the server only about channels this browser hasn't checked yet (each is checked once for everyone)
  const check = async (f) => {
    const need = [...new Set(f.c.map((c) => c[1]).filter((h) => !chkCache[h]))];
    if (!need.length) return;
    try {
      const r = await api.channelCheck(need);
      for (const [h, v] of Object.entries(r.channels || {})) if (v) chkCache[h] = v;
      saveChk();
      if (field === f) draw();
    } catch { /* show them unchecked for now */ }
  };
  // ＋ more channels in this field (found once, then shared by everyone)
  const moreOf = (() => { try { return JSON.parse(localStorage.getItem('fields.more') || '{}'); } catch { return {}; } })();
  let moreBusy = false;
  // each press of «المزيد» adds FIVE new channels of the same field: the server's answer (about ten, found once and shared) is kept
  // here and handed out five at a time; only when it runs out is the next page asked for
  const STEP_CH = 5;
  const moreBuf = {}; // `${field}|${level}` → answers not shown yet
  const morePage = {}; // `${field}|${level}` → pages already asked for
  const more = async () => {
    if (!field || moreBusy) return;
    moreBusy = true;
    draw();
    try {
      const bk = `${field.k}|${lv}`;
      moreBuf[bk] ||= [];
      for (let tries = 0; moreBuf[bk].length < STEP_CH && tries < 2; tries += 1) {
        morePage[bk] = (morePage[bk] || Math.floor((moreOf[field.k] || []).length / 10)) + 1;
        const have = [...field.c, ...(moreOf[field.k] || []), ...moreBuf[bk]].map((c) => c[1]);
        const r = await api.channelsMore({ field: field.n, level: lv, page: morePage[bk], have });
        const fresh = r.channels.map((c) => { chkCache[c.handle] = { ok: true, url: c.url, logo: c.logo }; return [c.name, c.handle, Number(lv) || 2, c.type]; });
        moreBuf[bk].push(...fresh);
        if (!fresh.length) break;
      }
      const add = moreBuf[bk].splice(0, STEP_CH);
      moreOf[field.k] = [...(moreOf[field.k] || []), ...add];
      saveChk();
      try { localStorage.setItem('fields.more', JSON.stringify(moreOf)); } catch { /* ignore */ }
      if (!add.length) toast('ما لقينا قنوات جديدة أكثر هنا');
    } catch (err) { toast(err.message); }
    moreBusy = false;
    draw();
  };
  view.addEventListener('click', (e) => {
    const fk = e.target.closest('#fdKind [data-fk]');
    if (fk) {
      kind = fk.dataset.fk;
      try { localStorage.setItem('fields.kind', kind); } catch { /* ignore */ }
      fav?.classList.add('hidden'); sbox?.classList.add('hidden'); $('#favChip', view)?.classList.remove('on'); // the open favourites belong to the other tab
      draw();
      if (kind === 'channels' && field) check(field);
      return;
    }
    if (e.target.closest('#fdExpand')) { expanded = true; draw(); return; }
    if (e.target.closest('#fdMore')) {
      if (kind === 'sites') { siteShown[field.k] = (siteShown[field.k] || STEP) + STEP; draw(); return; }
      more();
      return;
    }
    if (e.target.closest('#favChip')) { const on = (kind === 'sites' ? sbox : fav)?.classList.contains('hidden'); showFav(on); return; }
    const sf = e.target.closest('[data-sf]');
    if (sf) {
      const u = sf.dataset.sf;
      if (siteFavs.has(u)) siteFavs.delete(u); else siteFavs.add(u);
      keepSiteFavs();
      api.saveSiteFavs([...siteFavs]).catch((err) => toast(err.message));
      draw();
      if (!sbox.classList.contains('hidden')) drawSiteFavs();
      return;
    }
    const fb = e.target.closest('.fd-fav');
    if (fb && !fb.disabled) {
      fb.disabled = true;
      api.channelAction({ action: 'add', handle: fb.dataset.fh, name: fb.dataset.fn }).then(() => {
        fb.classList.add('on'); toast(`✓ ${fb.dataset.fn} أُضيفت للمفضلة`);
      }).catch((err) => { fb.disabled = false; toast(err.message); });
      return;
    }
    // 🎚 one filter window: the level and the field together; picking either applies at once and closes it
    if (e.target.closest('#lvBtn, #fdDom')) {
      const list = chFields().filter((x) => kind === 'channels' || SITES[x.k]);
      const m = openModal(`<h3 style="margin:0 0 12px">الفلتر</h3>
        <div class="fd-sec">المستوى</div>
        <div class="fd-lvrow">${LV.map(([k, l]) => `<button type="button" class="fd-lvb${k === lv ? ' on' : ''}" data-mlv="${k}">${k ? `<i class="fd-ldot" data-lv="${k}"></i>` : ''}${k ? l : 'الكل'}</button>`).join('')}</div>
        <div class="fd-sec">المجال</div>
        <div class="fd-pick">${list.map((x) => `<button type="button" class="fd-pk${x.k === field?.k ? ' on' : ''}" data-pk="${x.k}" style="--i:${list.indexOf(x)}">${fic(x.k)}${x.n}</button>`).join('')}</div>`);
      m.addEventListener('click', (ev) => {
        const lb = ev.target.closest('[data-mlv]');
        if (lb) {
          lv = lb.dataset.mlv;
          try { localStorage.setItem('fields.level', lv); } catch { /* ignore */ }
          closeModal();
          draw();
          return;
        }
        const b = ev.target.closest('[data-pk]');
        if (!b) return;
        field = chFields().find((x) => x.k === b.dataset.pk) || field;
        try { localStorage.setItem('fields.last', field.k); } catch { /* ignore */ }
        closeModal();
        draw();
        if (kind === 'channels') check(field);
      });
      return;
    }
    const f = e.target.closest('[data-fd]');
    if (f && acc.contains(f)) {
      // tapping the open field closes it; tapping another opens it and closes the previous
      // one field always stays open: tapping the open one keeps it
      if (field?.k === f.dataset.fd) return;
      field = chFields().find((x) => x.k === f.dataset.fd);
      if (field) { try { localStorage.setItem('fields.last', field.k); } catch { /* ignore */ } }
      draw();
      if (field) { if (kind === 'channels') check(field); f.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
      return;
    }
  });
  draw();
  if (kind === 'channels') check(field);
}

/* --------------------------------------------------- 🎬 curated videos (the owner's picks, under «مقاطع») */
function curatedBoxHtml() {
  return `<div id="curBox" class="hidden" style="margin-top:10px">
    <div class="row wrap" style="gap:6px;margin-bottom:8px" id="curChips"></div>
    <div id="curList" class="stack cur-list" style="gap:8px"><p class="tiny muted"><span class="spinner"></span></p></div>
    <div class="btn-row" style="margin-top:10px"><button class="btn ghost" id="curShare" type="button">＋ شارك فيديو يعجبك</button></div>
  </div>`;
}

export function bindCurated(view, { onPick }) {
  const box = $('#curBox', view);
  if (!box) return;
  let data = null; let cat = '';
  const draw = () => {
    if (!data) return;
    const chips = $('#curChips', view);
    chips.innerHTML = [''].concat(data.categories).map((c) => `<button type="button" class="gchip${cat === c ? ' on' : ''}" data-cat="${esc(c)}">${c || 'الكل'}</button>`).join('');
    const list = data.videos.filter((v) => !cat || v.category === cat);
    $('#curList', view).innerHTML = list.length
      ? list.map((v) => `<button type="button" class="video-mini cur-item" data-vid="${esc(v.id)}"><div class="thumb"><img src="https://i.ytimg.com/vi/${esc(v.id)}/mqdefault.jpg" alt="" loading="lazy"></div><div style="min-width:0"><div class="en small clamp2" style="font-weight:600" dir="ltr">${esc(v.title)}</div><div class="tiny muted">${esc(v.channel || '')}${v.category ? ` · ${esc(v.category)}` : ''}</div></div></button>`).join('')
      : '<p class="tiny muted">ما فيه مقاطع في هذا التصنيف بعد.</p>';
  };
  const load = async () => {
    if (data) return draw();
    try { data = await api.curated(); draw(); } catch (err) { $('#curList', view).innerHTML = `<p class="tiny muted">${esc(err.message)}</p>`; }
  };
  view.addEventListener('click', (e) => {
    const fk = e.target.closest('#fdKind [data-fk]');
    if (fk) { const on = fk.dataset.fk === 'videos'; box.classList.toggle('hidden', !on); if (on) load(); return; }
    const c = e.target.closest('[data-cat]'); if (c && box.contains(c)) { cat = c.dataset.cat; draw(); return; }
    const v = e.target.closest('[data-vid]'); if (v && box.contains(v)) { onPick(`https://www.youtube.com/watch?v=${v.dataset.vid}`); return; }
    if (e.target.closest('#curShare')) openShare();
  });
  let kindSaved = ''; try { kindSaved = localStorage.getItem('fields.kind'); } catch { /* ignore */ }
  if (kindSaved === 'videos') { box.classList.remove('hidden'); load(); }
  const openShare = () => {
    const cats = (data?.categories || []);
    const m = openModal(`<div class="stack"><h3 style="margin:0">شارك فيديو</h3>
      <p class="tiny muted" style="margin:0">الصق رابط الفيديو واختار تصنيفه. المالك يراجعه، وإذا نشره يصير ضمن المقاطع للكل.</p>
      <input class="input en" id="shUrl" dir="ltr" placeholder="https://youtu.be/…">
      <select class="input" id="shCat">${cats.map((c) => `<option>${esc(c)}</option>`).join('')}</select>
      <button class="btn primary" id="shGo">أرسل للمراجعة</button></div>`);
    m.querySelector('#shGo').addEventListener('click', async (ev) => {
      const btn = ev.currentTarget; btn.disabled = true;
      try {
        const r = await api.curatedShare(m.querySelector('#shUrl').value.trim(), m.querySelector('#shCat').value);
        closeModal(); toast(r.duplicate ? 'هذا الفيديو موجود عندنا ✓' : 'وصل ✓ بيراجعه المالك وإذا نشره يطلع للكل');
      } catch (err) { btn.disabled = false; toast(err.message); }
    });
  };
}
