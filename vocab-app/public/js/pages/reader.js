// Reader — watch / read a source with synchronized English + Arabic lines.
// Every meaningful word is clickable and explained in place; nothing navigates away.
//
// Live sync: the transcript follows the real player time (YouTube IFrame API
// getCurrentTime). A timeline built once from the caption timestamps
// (shared/sync.js) gives the current sentence — and the current word when
// YouTube provided word timings — by binary search on every animation frame
// while playing; when paused it checks a few times a second so seeking still
// moves the highlight. Clicking a sentence (outside its words) or its time
// seeks the video there.
import { api } from '../core/api.js';
import { startTour, maybeTour } from '../help/tour.js';
import { onboardingStep, setOnboardingStep } from '../help/onboarding.js';
import { state, grammarOn } from '../core/state.js';
import { notePassed, noteWatched } from '../habit/goal.js';
import { summaryHtml } from '../reader/summary-view.js';
import { openGptNote } from '../reader/gpt-note.js';
import { askChatGpt } from '../reader/chatgpt-ask.js';
import { esc, icon, levelChip, usageDot, fmtTime, fmtDuration, toast, $, emptyState, openModal, closeModal, applyTheme, copyText } from '../core/ui.js';
import { openWordPanel, closeWordPanel, isPanelOpen, bindSpeech, celebrateGoal } from '../core/components.js';
import { tokenize, quickTier } from '../shared/text.js';
import { buildTimeline, positionAt, steadyPosition, wordIndexByChar, dedupeLines, speechEnd } from '../shared/sync.js';
import { refreshStats } from '../app.js';
import { readSourceCache, writeSourceCache } from '../core/source-cache.js';
import { readerShell } from '../reader/reader-shell.js';
import { APP_CONFIG } from '../core/config.js';
import { speak, stop as stopSpeech } from '../core/audio.js';
import { attachGrammar } from '../grammar/grammar-mode.js';
import { BUILD_ID } from '../build-id.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const pref = (k, d) => {
  try {
    return localStorage.getItem(k) ?? d;
  } catch {
    return d;
  }
};
const setPref = (k, v) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* ignore */
  }
};

// 🎨 word colours (the learner picks; kept for every video)
const MK_NEW = [['#FF8A24', 'برتقالي'], ['#22A35A', 'أخضر'], ['#0ABAB5', 'تيفاني'], ['#3b82f6', 'أزرق'], ['#ec4899', 'وردي']]; // new words = orange (default, 26 Nov 2026) · saved words = tiffany
const MK_MINE = [['#4FD6D0', 'تيفاني فاتح'], ['#0B7F7B', 'تيفاني غامق'], ['#8b5cf6', 'بنفسجي'], ['#64748b', 'رمادي'], ['#3b82f6', 'أزرق']];
function applyMarkLook() {
  const r = document.documentElement;
  r.style.setProperty('--mk-new', pref('reader.mkNew2', MK_NEW[0][0]));
  r.style.setProperty('--mk-mine', pref('reader.mkMine', MK_MINE[0][0]));
  r.dataset.mk = 'fill'; // always a highlight (the frame option was removed)
}

/* --------------------------------------------------------------- players */

let ytApi = null;
function loadYouTubeApi() {
  if (ytApi) return ytApi;
  ytApi = new Promise((resolve, reject) => {
    if (window.YT?.Player) return resolve(window.YT);
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => reject(new Error('YouTube unavailable'));
    window.onYouTubeIframeAPIReady = () => resolve(window.YT);
    document.head.appendChild(s);
    setTimeout(() => reject(new Error('YouTube timeout')), 12000);
  });
  ytApi.catch(() => (ytApi = null));
  return ytApi;
}

/** Real YouTube player (IFrame API). onState(playing) is called on play/pause/seek. */
async function youtubePlayer(el, videoId, start, onState = () => {}) {
  const YT = await loadYouTubeApi();
  return new Promise((resolve, reject) => {
    // if the player never reports ready (a phone or network that blocks it), show the fallback instead of a black box
    const timer = setTimeout(() => reject(new Error('YouTube player not ready')), 10000);
    const p = new YT.Player(el, {
      videoId,
      playerVars: { playsinline: 1, autoplay: 1, rel: 0, modestbranding: 1, start: Math.floor(start || 0), cc_load_policy: 0 },
      events: {
        onReady: () => {
          clearTimeout(timer);
          // ▶ starts by itself; if the phone blocks sound, it plays muted and offers «شغّل الصوت»
          try { p.playVideo(); p.unMute?.(); p.setVolume?.(100); } catch { /* ignore */ }
          // 🔇 phones may block the sound start, or start the video muted on their own (iPhone):
          // either way the reader is told, and the first real tap turns the sound on
          const flagMuted = () => { window.__ytMuted = true; window.dispatchEvent(new CustomEvent('lexitube:muted')); };
          setTimeout(() => {
            try {
              if (p.getPlayerState?.() !== 1 && p.getPlayerState?.() !== 3) { p.mute(); p.playVideo(); flagMuted(); } else if (p.isMuted?.()) flagMuted();
            } catch { /* ignore */ }
          }, 1500);
          setTimeout(() => { try { if (p.isMuted?.() && !window.__ytMuted) flagMuted(); } catch { /* ignore */ } }, 4000);
          resolve({
          time: () => p.getCurrentTime?.() || 0,
          duration: () => p.getDuration?.() || 0,
          unmute: () => { p.unMute?.(); p.setVolume?.(100); },
          muted: () => !!p.isMuted?.(),
          seek: (t, { play = true } = {}) => {
            p.seekTo(t, true);
            if (play) p.playVideo();
            onState(play);
          },
          playing: () => p.getPlayerState?.() === 1,
          buffering: () => p.getPlayerState?.() === 3,
          pause: () => p.pauseVideo?.(),
          play: () => p.playVideo?.(),
          setRate: (r) => p.setPlaybackRate?.(r),
          destroy: () => p.destroy?.(),
          });
        },
        // 1 playing, 3 buffering (still moving), 2 paused, 0 ended
        onStateChange: (e) => { onState(e.data === 1 || e.data === 3); if (e.data === 0) window.dispatchEvent(new CustomEvent('lexitube:ended')); },
      },
    });
  });
}

/** Demo videos aren't on YouTube: a simple clock drives the same sync. */
function demoPlayer(el, duration) {
  let t = 0;
  let playing = false;
  let rate = 1;
  let last = performance.now();
  el.innerHTML = `
    <div class="demo-player">
      <button class="big-play sm" data-dp="toggle" aria-label="تشغيل">${icon.play}</button>
      <div style="flex:1"><div class="bar dp-bar"><span style="width:0%"></span></div>
        <div class="row between tiny muted" style="margin-top:6px"><span class="en-inline dp-time">0:00</span><span>فيديو تجريبي — محاكاة التشغيل لعرض الترجمة المتزامنة</span><span class="en-inline">${fmtDuration(duration)}</span></div></div>
    </div>`;
  const btn = el.querySelector('[data-dp="toggle"]');
  const bar = el.querySelector('.dp-bar span');
  const timeEl = el.querySelector('.dp-time');
  const tick = setInterval(() => {
    const now = performance.now();
    if (playing) t = Math.min(duration, t + ((now - last) / 1000) * rate);
    last = now;
    if (t >= duration) playing = false;
    bar.style.width = `${(100 * t) / duration}%`;
    el.dataset.t = t.toFixed(2); // read by the tests
    el.dataset.p = playing ? '1' : '0';
    timeEl.textContent = fmtTime(t);
    btn.innerHTML = playing ? icon.pause : icon.play;
  }, 200);
  btn.addEventListener('click', () => {
    playing = !playing;
    last = performance.now();
  });
  el.querySelector('.dp-bar').parentElement.addEventListener('click', (e) => {
    const r = el.querySelector('.dp-bar').getBoundingClientRect();
    const ratio = (r.right - e.clientX) / r.width; // RTL bar fills from the right
    if (ratio >= 0 && ratio <= 1) t = ratio * duration;
  });
  return {
    time: () => t,
    duration: () => duration,
    seek: (s, { play = true } = {}) => { t = s; playing = play; last = performance.now(); },
    playing: () => playing,
    // (the demo can imitate a slow pause or a refused start — used by the tests: el.dataset.pauseLag / el.dataset.refuse)
    pause: () => { const lag = Number(el.dataset.pauseLag || 0); if (lag) setTimeout(() => { playing = false; }, lag); else playing = false; },
    setRate: (r) => { rate = r; },
    play: () => {
      const refuse = Number(el.dataset.refuse || 0);
      if (refuse > 0) { el.dataset.refuse = String(refuse - 1); return; }
      playing = true; last = performance.now();
    },
    destroy: () => clearInterval(tick),
  };
}

/* ------------------------------------------------------------ word spans */

// data-wi on each word span = index of that word in line.words (live highlight).
const wiAttr = (map, from) => (map && map[from] >= 0 ? ` data-wi="${map[from]}"` : '');

/* ---------------------------------------------------------------- render */

/**
 * Until the AI pairs the phrases exactly, a long line is cut into short rows (4–8 words,
 * at punctuation when possible) and its Arabic is shared out in the same proportion, so
 * each English row keeps its Arabic beside it at any font size, and both light up together.
 */
function autoRows(text, ar) {
  const words = [...text.matchAll(/\S+/g)];
  const arWords = String(ar || '').split(/\s+/).filter(Boolean);
  if (words.length <= (CHUNK_TABLET ? ROW_CAP : 8) || arWords.length < 4) return [[0, text.length, ar]];
  const groups = [];
  let from = 0;
  for (let i = 0; i < words.length; i++) {
    const n = i - from + 1;
    const last = i === words.length - 1;
    const left = words.length - 1 - i;
    if (last || (n >= Math.min(4, ROW_CAP - 1) && /[,;:.?!…]["')]?$/.test(words[i][0]) && left >= 2) || (n >= ROW_CAP && left >= 2)) {
      groups.push([from, i]);
      from = i + 1;
    }
  }
  const total = words.length;
  let done = 0;
  let arFrom = 0;
  return groups.map(([a, b], k) => {
    done += b - a + 1;
    let arTo = k === groups.length - 1 ? arWords.length : Math.round((done / total) * arWords.length);
    // move the Arabic cut to a nearby comma or full stop when there is one
    for (const d of [0, 1, -1, 2, -2]) {
      const j = arTo + d;
      if (j > arFrom && j < arWords.length && /[،,.؛:؟!]$/.test(arWords[j - 1])) { arTo = j; break; }
    }
    arTo = Math.max(arFrom + 1, Math.min(arTo, arWords.length - (groups.length - 1 - k)));
    const piece = arWords.slice(arFrom, arTo).join(' ');
    arFrom = arTo;
    return [words[a].index, words[b].index + words[b][0].length, piece];
  });
}

/** iPad / tablet (a touch screen wider than a phone): each English line sits opposite its own Arabic line — no phrase rows, so nothing of a line drops under another. */
const TABLET = () => typeof matchMedia === 'function' && matchMedia('(min-width: 641px) and (pointer: coarse)').matches;
// a tablet shows whole lines; when they are too long for one row per side, the transcript switches (once) to short phrase rows (ROW_CAP words each)
let CHUNK_TABLET = false;
let ROW_CAP = 7;
const WHOLE_LINES = () => TABLET() && !CHUNK_TABLET;

function lineHtml(line, marks) {
  const wmap = wordIndexByChar(line.text); // word i ↔ timing i (real or estimated)
  const own = marks.filter((m) => m.line_id === line.id).sort((a, b) => a.start - b.start || b.end - a.end);
  const kept = [];
  let last = 0;
  for (const m of own) {
    if (m.start < last) continue; // overlapping phrase: keep the first
    kept.push(m);
    last = m.end;
  }
  const plain = (text, base) => tokenize(text).map((t) => {
    if (!t.word) return esc(t.text);
    const wi = wiAttr(wmap, base + t.start);
    if (quickTier(t.text) === 'function') return `<span class="fw"${wi}>${esc(t.text)}</span>`;
    return `<span class="tok" data-w="${esc(t.text)}"${wi}>${esc(t.text)}</span>`;
  }).join('');
  // Inside a highlighted phrase, words still get their own span for the live highlight.
  const markInner = (from, to) => (wmap
    ? tokenize(line.text.slice(from, to)).map((t) => (t.word ? `<span class="w"${wiAttr(wmap, from + t.start)}>${esc(t.text)}</span>` : esc(t.text))).join('')
    : esc(line.text.slice(from, to)));
  // The text between two character positions (a highlighted phrase may be cut at a phrase border).
  const renderRange = (from, to) => {
    let out = '';
    let pos = from;
    for (const m of kept) {
      if (m.end <= from || m.start >= to) continue;
      const s = Math.max(m.start, from);
      const e = Math.min(m.end, to);
      if (s > pos) out += plain(line.text.slice(pos, s), pos);
      out += `<span class="mark ${m.state === 'saved' ? 's-saved' : m.light ? 's-light' : 's-suggested'}${m.usage ? ` u-${m.usage}` : ''}" data-vid="${m.vocabulary_id}">${markInner(s, e)}</span>`;
      pos = e;
    }
    if (pos < to) out += plain(line.text.slice(pos, to), pos);
    return out;
  };
  const seekable = line.start_seconds != null;
  const wordsIn = (from, to) => {
    let lo = -1;
    let hi = -1;
    for (let i = from; i < to; i += 1) {
      const w = wmap[i];
      if (w >= 0) {
        if (lo < 0) lo = w;
        hi = w;
      }
    }
    return [lo, hi];
  };
  // Phrase by phrase: each English phrase with its Arabic on the same row.
  // Until it is split into phrases, a line is one row: English beside its Arabic.
  const rows = WHOLE_LINES() ? null : line.align?.length ? line.align : (seekable ? autoRows(line.text, line.text_ar || '') : null);
  const body = rows
    ? `<div class="line-body chunked">${rows.map(([from, to, ar], k) => {
      const [w0, w1] = wordsIn(from, to);
      return `<div class="chunk" data-c="${k}" data-w0="${w0}" data-w1="${w1}"><p class="c-en en">${renderRange(from, to)}</p><p class="c-ar${ar ? '' : ' pending'}" dir="rtl">${ar ? esc(ar) : '…'}</p></div>`;
    }).join('')}</div>`
    : `<div class="line-body"><p class="line-en en">${renderRange(0, line.text.length)}</p>${line.text_ar ? `<p class="line-ar" dir="rtl">${seekable ? line.text_ar.split(/(\s+)/).map((w) => (/\S/.test(w) ? `<span class="aw">${esc(w)}</span>` : w)).join('') : esc(line.text_ar)}</p>` : '<p class="line-ar pending" dir="rtl">…</p>'}</div>`;
  return `
    <div class="line${seekable ? ' seekable has-words' : ''}" data-id="${line.id}" data-start="${line.start_seconds ?? ''}">
      ${seekable ? `<button class="ts" data-seek="${line.start_seconds}" title="انتقل إلى هذه الجملة في الفيديو">${fmtTime(line.start_seconds)}</button>` : '<span class="ts-spacer"></span>'}
      ${body}
    </div>`;
}

/** The place where the learner stopped, kept in this browser (seconds) — 0 when there is none or it is older than 30 days. */
const localPlace = (id) => {
  try {
    const l = JSON.parse(localStorage.getItem(`lt.pos.${id}`) || 'null');
    return l && Date.now() - l.at < 30 * 864e5 ? Number(l.t) || 0 : 0;
  } catch { return 0; }
};

export async function render(view, { segments, params }) {
  // 🔒 the full summary and the periodic recaps are owner-only and off unless she switched them on (they spend AI credit)
  const paid = (state.config || await api.config().catch(() => null))?.paid || { summary: false, recap: false };
  const id = Number(segments[1]);
  // the copy kept on this phone opens at once; the server's version replaces it in the background
  const cacheKey = `${state.user?.id || 0}:${id}`;
  const copy = await readSourceCache(cacheKey);
  const fromCache = !!copy;
  let alive = true; // false once the learner leaves the page (declared first: the background loaders read it at once)
  let data;
  let partial = false; // only the part around the learner's place came; the rest follows in steps
  try {
    if (copy) data = dedupeLines(copy);
    else {
      view.innerHTML = readerShell(); // the page is arranged at once; the text fills it in a moment
      data = dedupeLines(await api.source(id, { at: localPlace(id) })); // the part around where the learner stopped comes first
      partial = (data.source.total_lines || 0) > data.lines.length;
      if (!partial && !data.source.words_pending) writeSourceCache(cacheKey, data);
    }
  } catch (err) {
    if (err.data?.code === 'watch_limit') { (await import(`./subscription.js?v=${BUILD_ID}`)).limitScreen(view); return; } // the day's minutes are over: the plans, right here
    view.innerHTML = emptyState('🔎', 'ما لقينا هذا المقطع', err.message, '<a class="btn" href="#/add">أضف مصدرًا</a>');
    return;
  }
  const { source } = data;
  const isVideo = source.kind === 'youtube';
  const hasTimes = data.lines.some((l) => l.start_seconds != null);
  let showAr = pref('reader.ar', '1') === '1';
  let arLayout = pref('reader.arLayout', 'side') === 'below' ? 'below' : 'side';
  CHUNK_TABLET = false; ROW_CAP = 7;
  let fit = 1; // 📐 one size factor for the whole transcript (see measureFit)
  let fitRaf = 0;
  function measureFit() {
    let next = 1;
    const host = linesEl.querySelector('.line-body:not(.chunked), .chunk');
    if (TABLET() && host && linesEl.classList.contains('bilingual') && !linesEl.classList.contains('ar-below') && getComputedStyle(host).gridTemplateColumns.split(' ').length >= 2) {
      const ctx = document.createElement('canvas').getContext('2d');
      // the English words sit in small pills: each one takes its padding/margin on top of its letters
      const sw = linesEl.querySelector('.line-en .w, .c-en .w');
      const pill = sw ? ['paddingLeft', 'paddingRight', 'marginLeft', 'marginRight'].reduce((n, k) => n + (parseFloat(getComputedStyle(sw)[k]) || 0), 0) : 0;
      const width = (el, px, txt, en) => { const cs = getComputedStyle(el); ctx.font = `${cs.fontWeight} ${px}px ${cs.fontFamily}`; return ctx.measureText(txt).width + (en ? txt.split(/\s+/).length * pill : 0); };
      const colOf = (el) => { const cs = getComputedStyle(el); return el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); };
      const scales = []; let perWord = 0; let nWords = 0; let col = 0;
      const push = (sel, px, en) => linesEl.querySelectorAll(sel).forEach((el) => {
        const t = el.textContent.trim(); if (t.length < 4) return;
        const w = width(el, px, t, en); const c = colOf(el); scales.push(c / Math.max(1, w));
        if (en) { perWord += w; nWords += t.split(/\s+/).length; col = c; }
      });
      push('.line-en, .c-en', fontPx, true); push('.line-ar:not(.pending), .c-ar:not(.pending)', fontPx - 1, false);
      if (scales.length) {
        scales.sort((x, y) => x - y);
        const p5 = scales[Math.floor(scales.length * 0.05)];
        const floor = 13 / fontPx;
        if (p5 < floor && !CHUNK_TABLET && nWords) {
          // too long even at 13px: short phrase rows instead (each English phrase with its Arabic on the same row), then measure again
          CHUNK_TABLET = true;
          ROW_CAP = Math.max(3, Math.min(8, Math.floor((col * 0.72) / ((perWord / nWords) * floor)))); // words that fit one row at the smallest size (13px)
          drawLines();
          return;
        }
        next = Math.max(floor, Math.min(1, p5));
      }
    }
    next = Math.round(next * 100) / 100;
    if (next !== fit) { fit = next; applyFont(); }
    // phrase rows: if a few rows still wrap at this size, cut the phrases shorter (down to 3 words) and draw again
    if (CHUNK_TABLET && ROW_CAP > 3) {
      const wraps = [...linesEl.querySelectorAll('.c-en, .c-ar')].some((el) => el.getBoundingClientRect().height > parseFloat(getComputedStyle(el).lineHeight) * 1.3);
      if (wraps) { ROW_CAP -= 1; drawLines(); }
    }
  }
  function fitSoon() { cancelAnimationFrame(fitRaf); fitRaf = requestAnimationFrame(() => { (document.fonts?.ready || Promise.resolve()).then(measureFit).catch(() => {}); }); }
  let follow = pref('reader.follow', '1') === '1';
  let player = null;
  let currentId = null;
  let currentWord = -1;
  let syncTimer = null;
  let frame = 0;
  let playing = false;
  let lastSelfPause = 0;
  const selfPause = () => { lastSelfPause = Date.now(); };
  // ⏱ «ضبط التزامن»: if the highlight comes before (or after) the voice, the learner moves it (kept for this video)
  let syncShift = Math.max(-5, Math.min(5, Number(pref(`sync.${id}`, '0')) || 0));
  let timeline = buildTimeline(data.lines, syncShift);
  let userScrollUntil = 0; // the learner is scrolling: don't pull the transcript back for a moment
  let tab = 'text';

  view.innerHTML = `
    <div class="reader-head slim one-row">
      <a class="btn icon sm ghost" href="#/add" id="backLink" aria-label="رجوع">${icon.prev}</a>
      <div class="reader-title-sm en" dir="auto" title="${esc(source.title)}">${esc(source.title)}</div>
      ${isVideo ? `<button type="button" class="rb-btn rb-ic play-btn" id="playBtn" title="تشغيل / إيقاف (مسافة)" aria-label="تشغيل أو إيقاف">${icon.play}</button>` : ''}
      ${paid.summary && (isVideo || data.lines.length) ? `<button type="button" class="rb-btn sum-top" id="sumTop" title="ملخص المقطع كامل: أبرز الأفكار، خطوات عملية، الحكم والرسالة">${icon.doc}<span>ملخص المقطع</span></button>` : ''}
      ${data.lines.length ? `<button type="button" class="rb-btn rb-ic" id="gptTop" title="اسأل ChatGPT عن المقطع: ينسخ رسالة تلخيص جاهزة مع النص ويفتح ChatGPT" aria-label="اسأل ChatGPT">${icon.gpt}</button>` : ''}
      <button type="button" class="rb-btn words-btn" id="wordsBtn" aria-pressed="false" title="الكلمات الجديدة في المقطع">${icon.list}<span>الكلمات</span> <b id="wcount2">${data.items.length}</b></button>
      ${data.lines.length ? `<button type="button" class="rb-btn rb-ic gram-btn" id="gramBtn" aria-pressed="false" title="وضع القواعد: فوق كل جملة قاعدتها" aria-label="وضع القواعد">${icon.book}<span>قواعد</span></button>` : ''}
      <button type="button" class="rb-btn rb-ic" id="focusBtn" aria-pressed="false" title="توسيع الشاشة">${icon.expand}</button>
      <button type="button" class="btn icon sm ghost set-btn" id="setBtn" aria-expanded="false" title="إعدادات المقطع">${icon.settings}</button>
    </div>
    <div class="listen-bar hidden" id="listenBar"><span id="listenNote">🎧 يقرأ…</span>
      <div class="segmented" id="listenOrder"><button data-order="ar-en">عربي ← إنجليزي</button><button data-order="en-ar">إنجليزي ← عربي</button></div>
      <button class="btn sm" id="listenStop">⏹ إيقاف</button></div>
    <div class="reader-tabs segmented"><button data-tab="text" class="active">${isVideo ? 'الفيديو والنص' : 'النص'}</button><button data-tab="words">كلمات جديدة (<span id="wcount">${data.items.length}</span>)</button></div>
    <div class="reader-grid" data-tab="text">
      <div class="reader-main">
        <div class="rset hidden" id="rset">
          <div class="rset-grip" id="rsetGrip" role="separator" aria-orientation="horizontal" tabindex="0" aria-label="اسحب لتكبير القائمة أو تصغيرها"><span></span></div>
          <div class="rset-title row between"><span>إعدادات المقطع</span><span class="rset-tools"><button type="button" class="btn icon sm ghost" id="ideasBtn" title="أفكار: اسأل ChatGPT، احفظ ملخصه، اكتب ملاحظة" aria-label="أفكار"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" width="20" height="20"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/></svg></button><button type="button" class="btn icon sm ghost" id="setClose" aria-label="إغلاق">✕</button></span></div>
          <div class="rset-new">
            ${isVideo && hasTimes ? `<div class="nrow"><div class="nlab">السرعة</div><div class="sopts" id="speed">${[0.5, 0.75, 0.9, 1, 1.25, 1.5].map((r) => `<button type="button" class="sopt en-inline" data-rate="${r}">${r}×</button>`).join('')}</div></div>` : ''}
            <div class="nrow nrow-h"><div class="nlab">حجم الخط</div><span class="fsz"><button type="button" class="sopt" data-font="-1" aria-label="تصغير الخط">−</button><b class="en-inline" id="fontNow"></b><button type="button" class="sopt" data-font="1" aria-label="تكبير الخط">+</button></span></div>
            ${isVideo ? `<div class="nrow nrow-h"><div class="nlab">مكان الفيديو</div><div class="sopts" id="vidPos"><button type="button" class="sopt" data-vpos="top">فوق</button><button type="button" class="sopt" data-vpos="bottom">تحت</button></div></div>` : ''}
            ${isVideo && hasTimes ? `<div class="nrow nrow-h"><div class="nlab">قف بعد كل فقرة للترديد<span class="nsub">يقرأ التظليل الأخضر كامل (٣ أسطر تقريبًا) ثم يقف لتعيده</span></div><label class="tg-switch"><input type="checkbox" id="swShadow"><span class="tg-track" aria-hidden="true"><span class="tg-knob"></span></span></label></div>
            <div class="nrow nrow-h"><div class="nlab">تكرار الجملة<span class="nsub">كل جملة تنعاد مرتين</span></div><label class="tg-switch"><input type="checkbox" id="swRepeat"><span class="tg-track" aria-hidden="true"><span class="tg-knob"></span></span></label></div>` : ''}
            <div class="nrow nrow-h"><div class="nlab">قائمة الكلمات<span class="nsub">تطلع الكلمات الجديدة بعد كل ١٠ كلمات</span></div><label class="tg-switch"><input type="checkbox" id="wbOn"><span class="tg-track" aria-hidden="true"><span class="tg-knob"></span></span></label></div>
            ${isVideo && hasTimes ? `<div class="nrow nrow-h"><div class="nlab">شريط الوقت<span class="nsub">شريط صغير يوريك وين وصلت في المقطع</span></div><label class="tg-switch"><input type="checkbox" id="stripToggle"><span class="tg-track" aria-hidden="true"><span class="tg-knob"></span></span></label></div>` : ''}
            ${hasTimes ? `<div class="nrow nrow-h"><div class="nlab">وقت كل جملة<span class="nsub">يظهر وقت الجملة بجنبها</span></div><label class="tg-switch"><input type="checkbox" id="timesToggle"><span class="tg-track" aria-hidden="true"><span class="tg-knob"></span></span></label></div>` : ''}
            ${hasTimes ? '<p class="nsub nhint">الشريط والأوقات مخفيّين تلقائيًا في الجوال الصغير، وتشغّلهم متى تبي.</p>' : ''}
            <div class="nlegend"><div><span class="mk-l new">جديد</span><span>كلمة جديدة عليك من هذا المقطع</span></div><div><span class="mk-l mine">كلماتي</span><span>كلمة كانت في كلماتك قبل هذا المقطع</span></div></div>
          </div>
          <div class="rset-legacy" hidden>
          <div class="rset-fbar"><span class="fb-t">👁 شوف التغيير فوق: <b id="fbName"></b></span><button type="button" class="btn sm ghost" id="fbAll">↩ كل الإعدادات</button><span class="tiny muted fb-note" id="fbNote"></span></div>
          <p class="tiny muted rset-hint">غيّر أي إعداد وبتنقلك الصفحة للجزء اللي تغيّر عشان تشوف أثره، ثم اضغط «اعتمد». علامة ؟ تشرح لك كل ميزة.</p>
          ${isVideo && hasTimes ? `<div class="sgroup">التشغيل</div><div id="mode" class="rgrp">
            <div class="srow"><span class="slabel">السرعة</span><div class="sopts" id="speedOld">${[0.5, 0.75, 0.9, 1, 1.25, 1.5].map((r) => `<button type="button" class="sopt en-inline" data-rate="${r}">${r}×</button>`).join('')}</div></div>
            ${hasTimes ? `<div class="srow"><span class="slabel">ضبط التزامن</span><div class="sopts" id="syncRow"><button type="button" class="sopt" data-sync="-0.25" title="التظليل متأخر عن الصوت: قدّمه">⏪ قدّم</button><b class="en-inline sync-val" id="syncVal">0</b><button type="button" class="sopt" data-sync="0.25" title="التظليل يسبق الصوت: أخّره">أخّر ⏩</button><button type="button" class="sopt" data-sync="0">↺ صفر</button></div></div>` : ''}
            <div class="srow"><span class="slabel">بعد كل جملة</span><div class="sopts am-list" id="amList">
              <button type="button" class="sopt am-opt" data-am="normal">${icon.play}<span>عادي</span></button>
              <button type="button" class="sopt am-opt" data-am="gap">${icon.pause}<span>وقفة بثواني</span></button>
              <span class="sopts am-gap" id="gapChips">${[500, 1000, 2000, 3000].map((ms) => `<button type="button" class="sopt en-inline" data-gap="${ms}">${ms / 1000}ث</button>`).join('')}</span>
              <button type="button" class="sopt am-opt" data-am="shadow">${icon.mic}<span>وقفة للترديد</span></button>
              <button type="button" class="sopt am-opt" data-am="twice">${icon.repeat}<span>كل جملة مرتين</span></button></div></div>
          </div>
          <div class="sgroup">المساعدة</div>
          <div class="srow sw-row"><span class="slabel">قائمة الكلمات</span><div class="sopts"><label class="tg-switch"><input type="checkbox" id="wbOnOld"><span class="tg-track" aria-hidden="true"><span class="tg-knob"></span></span></label>
            <div class="sw-sub"><span class="sopts">كل <input class="input sopt-num" id="wbN" type="number" min="3" max="300" inputmode="numeric"> <span class="tiny">كلمة</span></span>
            <span class="sopts" id="wbWhen"><button type="button" class="sopt" data-when="before">قبلها</button><button type="button" class="sopt" data-when="after">بعدها</button></span></div></div></div>
          ${false ? `<div class="srow sw-row"><span class="slabel">ملخص كل فترة</span><div class="sopts"><label class="tg-switch"><input type="checkbox" id="recapOn"><span class="tg-track" aria-hidden="true"><span class="tg-knob"></span></span></label>
            <div class="sw-sub"><span class="sopts" id="recapMin"><span class="tiny">كل</span>${[3, 6].map((m) => `<button type="button" class="sopt en-inline" data-rmin="${m}">${m}د</button>`).join('')}<input class="input sopt-num" id="recapMinN" type="number" min="1" max="60" inputmode="numeric" placeholder="اكتب" aria-label="كل كم دقيقة"></span>
            <span class="sopts" id="recapWhen"><button type="button" class="sopt" data-rwhen="before">قبل</button><button type="button" class="sopt" data-rwhen="after">بعد</button></span>
            <span class="sopts" id="recapPause"><span class="tiny">لما يطلع:</span><button type="button" class="sopt" data-rpause="none">يكمّل المقطع</button><button type="button" class="sopt" data-rpause="read">يوقف بقدر قراءته</button><button type="button" class="sopt" data-rpause="5">يوقف ٥ ثواني</button></span></div></div></div>` : ''}` : ''}
          <div class="sgroup">🧠 اعتمد على نفسك</div>
          <div class="srow sw-row"><span class="slabel">أخفِ معاني كلماتي</span><div class="sopts"><label class="tg-switch"><input type="checkbox" id="memHideAr"><span class="tg-track" aria-hidden="true"><span class="tg-knob"></span></span></label><span class="tiny muted">المعنى موجود دايمًا — المس لإظهاره</span></div></div>
          <div class="srow sw-row"><span class="slabel">أخفِ الكلمات المتقنة</span><div class="sopts"><label class="tg-switch"><input type="checkbox" id="memMastered"><span class="tg-track" aria-hidden="true"><span class="tg-knob"></span></span></label><span class="tiny muted">اللي تدرّبت عليها وأتقنتها</span></div></div>
          <div class="srow sw-row"><span class="slabel">أطفئ الكلمات الجديدة</span><div class="sopts"><label class="tg-switch"><input type="checkbox" id="memOffNew"><span class="tg-track" aria-hidden="true"><span class="tg-knob"></span></span></label><span class="tiny muted">تظهر كلماتي فقط</span></div></div>
          <div class="sgroup">العرض</div>
          <div id="viewPick" class="rgrp"><button type="button" class="hidden" id="viewBtn"></button><div id="viewMenu" class="rgrp">
            <div class="srow sw-row"><span class="slabel">📚 وضع القواعد</span><div class="sopts"><label class="tg-switch"><input type="checkbox" id="gramOn"><span class="tg-track" aria-hidden="true"><span class="tg-knob"></span></span></label><div class="sw-sub"><span class="tiny">بدل الكلمات: كل سطر يظهر فوقه اسم القاعدة (مثل «الماضي البسيط») — اضغطه تشوف شرحها وأمثلتها وتحفظ المثال.</span></div></div></div>
            <div class="srow sw-row"><span class="slabel">الترجمة</span><div class="sopts"><label class="tg-switch"><input type="checkbox" id="arToggle" ${showAr ? 'checked' : ''}><span class="tg-track" aria-hidden="true"><span class="tg-knob"></span></span></label><div class="sw-sub"><span class="sopts" id="arLayout"><button type="button" class="sopt" data-layout="side">بجانبه</button><button type="button" class="sopt" data-layout="below">تحته</button></span></div></div></div>
            <div class="srow"><span class="slabel">شكل الكلمات</span><div class="sopts mk-set">
              <span class="mk-row"><span class="mk-lbl">جديد</span>${MK_NEW.map(([c, n]) => `<button type="button" class="mk-sw" data-mkn="${c}" style="--c:${c}" title="${n}" aria-label="${n}"></button>`).join('')}</span>
              <span class="mk-row"><span class="mk-lbl">كلماتي</span>${MK_MINE.map(([c, n]) => `<button type="button" class="mk-sw" data-mkm="${c}" style="--c:${c}" title="${n}" aria-label="${n}"></button>`).join('')}</span></div></div>
            <div class="srow sw-row tb-only"><span class="slabel">أزرار تحت</span><div class="sopts"><label class="tg-switch"><input type="checkbox" id="tbOn"><span class="tg-track" aria-hidden="true"><span class="tg-knob"></span></span><span class="tiny" id="tbOnTxt"></span></label></div></div>
            <div class="srow"><span class="slabel">الخلفية</span><div class="sopts" id="rBg">${[['light', '☀️ فاتح'], ['night', '🌙 داكن']].map(([k, l]) => `<button type="button" class="sopt" data-rbg="${k}">${l}</button>`).join('')}</div></div>
            ${hasTimes ? `<div class="srow sw-row"><span class="slabel">متابعة تلقائية</span><div class="sopts"><label class="tg-switch"><input type="checkbox" id="followToggle" ${follow ? 'checked' : ''}><span class="tg-track" aria-hidden="true"><span class="tg-knob"></span></span></label></div></div>` : ''}
            <div class="srow"><span class="slabel">حجم الخط</span><div class="sopts"><span class="sopts fontsize"><button type="button" class="sopt" data-font="-1">A−</button><b class="en-inline fontnow" id="fontNowOld"></b><button type="button" class="sopt" data-font="1">A+</button></span></div></div>
            ${hasTimes ? '<div class="srow sw-row"><span class="slabel">وقت كل سطر</span><div class="sopts"><label class="tg-switch"><input type="checkbox" id="timesToggleOld"><span class="tg-track" aria-hidden="true"><span class="tg-knob"></span></span><span class="tiny" id="timesTxt"></span></label></div></div>' : ''}
            ${isVideo && hasTimes ? '<div class="srow sw-row"><span class="slabel">شريط الوقت</span><div class="sopts"><label class="tg-switch"><input type="checkbox" id="stripToggleOld"><span class="tg-track" aria-hidden="true"><span class="tg-knob"></span></span><span class="tiny" id="stripTxt"></span></label></div></div>' : ''}
          </div></div>
          ${isVideo ? `<div class="srow"><span class="slabel">الفيديو</span><div class="sopts" id="vidPosOld"><button type="button" class="sopt" data-vpos="top">فوق</button><button type="button" class="sopt" data-vpos="bottom">تحت</button><button type="button" class="sopt" data-vpos="float">عائم</button></div></div>` : ''}
          <div class="srow"><span class="slabel">بحث</span><div class="sopts tr-search"><input class="input sm" id="trQ" type="search" placeholder="ابحث في النص" aria-label="ابحث في النص"><span class="tiny muted" id="trQn"></span></div></div>
          <div class="sgroup">أدوات</div>
          <div class="srow"><span class="slabel">أدوات</span><div class="sopts">
            <button class="sopt" id="ideasBtnOld" title="أفكار: اسأل ChatGPT، احفظ ملخصه، اكتب ملاحظة، انسخ النص">💡 أفكار</button>
            <span hidden id="ideasSrc">${paid.summary ? '<button type="button" id="summaryBtn">summary</button>' : ''}<button type="button" id="copyAll">copy</button><button type="button" id="saveGpt">save</button><button type="button" id="askGpt">ask</button></span>
            <button class="sopt" id="del" style="color:var(--bad)">🗑 حذف</button></div></div>
          <button type="button" class="btn rset-reset" id="resetAll">↺ رجّع كل الإعدادات للأصل</button>
          <div class="rset-ok-row"><button type="button" class="btn primary rset-ok" id="setOk">اعتمد</button></div>
                  </div>
        </div>
        <div class="font-bar" id="fontBar" role="group" aria-label="معاينة حجم الخط"><button type="button" class="fb" data-font="-1" aria-label="تصغير الخط">−</button><b class="en-inline" id="fontNow2"></b><button type="button" class="fb" data-font="1" aria-label="تكبير الخط">+</button><button type="button" class="fb ok" id="fontOk" aria-label="اعتماد">✓</button></div>
        <div class="reader-status"><span class="tiny mode-note" id="modeNote"></span><span class="tiny muted" id="trNote"></span></div>
        <div class="vid-pin" id="vidPin">
        ${isVideo ? '<div class="player-box yt-clean"><div id="player"></div><button type="button" class="yt-shield" id="ytShield" aria-label="أظهر أزرار يوتيوب"></button></div><div class="split" id="split" role="separator" aria-orientation="horizontal" title="اسحب لتكبير الفيديو أو النص"><span></span></div>' : ''}
        ${isVideo && hasTimes ? '<div class="time-strip hidden" id="timeStrip" aria-label="وين وصلت في المقطع"><span class="en-inline" id="tsNow">0:00</span><div class="ts-bar"><span id="tsFill"></span></div><span class="en-inline" id="tsDur">0:00</span></div>' : ''}
        <button type="button" class="btn sm primary back-now hidden" id="backNow">↓ الجملة الحالية</button>
        </div>
        <div class="transcript ${showAr ? 'bilingual' : 'hide-ar'}${arLayout === 'below' ? ' ar-below' : ''}" id="lines"></div>
        <p class="tiny muted reader-hint">${isVideo && hasTimes ? 'اضغط أي كلمة: يقف الفيديو عندها ويظهر معناها، ويكمل حين تغلقها أو تحفظها. اسحب الفاصل تحت الفيديو لتكبيره أو تصغيره. لوحة المفاتيح: مسافة تشغيل/إيقاف · ← → الجملة السابقة/التالية · R أعد الجملة · L كرّرها · A أخفِ العربي.' : 'اضغط على أي كلمة لترى معناها في هذه الجملة.'} جديدة: <span class="mark s-suggested u-common">شائعة</span> <span class="mark s-suggested u-medium">أقل شيوعًا</span> <span class="mark s-suggested u-rare">نادرة</span> · <span class="mark s-saved">في كلماتي</span></p>
      </div>
      <aside class="reader-side card" id="side"></aside>
    </div>`;

  const linesEl = $('#lines', view);
  let grammar = null; // 📚 وضع القواعد (set up below)
  // ⚙ One settings panel instead of a row of buttons.
  const rset = $('#rset', view);
  // 📋 wide screens: the words list folds into a slim rail (icon + count) and opens again with a tap — remembered
  const wideScreen = () => window.matchMedia('(min-width: 901px)').matches;
  const setSideMini = (on) => {
    $('.reader-grid', view)?.classList.toggle('side-mini', on);
    try { localStorage.setItem('reader.sideMini', on ? '1' : '0'); } catch { /* ignore */ }
    setTimeout(() => window.dispatchEvent(new Event('resize')), 260);
  };
  // ✕ = back to the video without keeping what was changed since ⚙ was opened
  const snapReader = () => { const o = {}; try { Object.keys(localStorage).filter((k) => k.startsWith('reader.') && !/^reader\.(saveall|new|new2|newhere)\./.test(k)).forEach((k) => { o[k] = localStorage.getItem(k); }); } catch { /* ignore */ } return o; };
  let setSnap = null;
  const toggleSet = (open) => { if (open) { location.hash = `#/clip-settings/${id}?v=${isVideo ? 1 : 0}&t=${hasTimes ? 1 : 0}`; return; } if (open) setSnap = snapReader(); rset.classList.remove('focus'); rset.querySelectorAll('.focus-row').forEach((r) => r.classList.remove('focus-row')); rset.classList.toggle('hidden', !open); if (open) rset.scrollTop = 0; $('#setBtn', view).setAttribute('aria-expanded', String(open)); $('#setBtn', view).classList.toggle('primary', open); };
  $('#setBtn', view).addEventListener('click', (e) => { e.stopPropagation(); if (rset.classList.contains('hidden')) toggleSet(true); else discardSet(); });
  // closing without «حفظ» (✕, a tap outside, ⚙ again) = nothing changed is kept
  const discardSet = () => { toggleSet(false); }; // changes apply at once now: closing keeps them
  const discardSetOld = () => {
    const now = snapReader();
    const before = setSnap || now;
    const changed = Object.keys({ ...before, ...now }).filter((k) => before[k] !== now[k] && k !== 'reader.focus');
    toggleSet(false);
    if (!changed.length) return;
    try { changed.forEach((k) => (before[k] == null ? localStorage.removeItem(k) : localStorage.setItem(k, before[k]))); } catch { /* ignore */ }
    toast('رجعنا بدون حفظ التغييرات');
    setTimeout(() => location.reload(), 400); // the video goes on from where it was
  };
  // the sheet stays at the bottom while the video/text above shows every choice live; only «اعتمد» keeps them
  // (✕ or ⚙ again = back without saving). A tap elsewhere no longer discards, so the learner can look and touch the page.
  $('#setOk', view).addEventListener('click', () => { toggleSet(false); toast('✓ تم اعتماد الإعدادات'); });
  $('#setClose', view)?.addEventListener('click', () => toggleSet(false));
  // ↕ pull the sheet's top edge up or down (remembered on this device, not part of the video settings)
  (() => {
    const grip = $('#rsetGrip', view);
    if (!grip) return;
    const MIN = 150;
    const maxH = () => Math.max(MIN, window.innerHeight - 110);
    const setH = (h) => rset.style.setProperty('--rset-h', `${Math.round(Math.max(MIN, Math.min(maxH(), h)))}px`);
    const stored = Number((() => { try { return localStorage.getItem('rset.h'); } catch { return 0; } })());
    if (stored) setH(stored);
    const keep = () => { try { localStorage.setItem('rset.h', String(Math.round(rset.getBoundingClientRect().height))); } catch { /* ignore */ } };
    let from = null;
    grip.addEventListener('pointerdown', (e) => { e.preventDefault(); grip.setPointerCapture?.(e.pointerId); from = { y: e.clientY, h: rset.getBoundingClientRect().height }; });
    grip.addEventListener('pointermove', (e) => { if (from) setH(from.h + (from.y - e.clientY)); });
    const end = () => { if (from) { from = null; keep(); } };
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
    grip.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      setH(rset.getBoundingClientRect().height + (e.key === 'ArrowUp' ? 40 : -40));
      keep();
    });
    window.addEventListener('resize', () => { if (rset.style.getPropertyValue('--rset-h')) setH(rset.getBoundingClientRect().height); });
  })();
  // 👁 every change is shown: the sheet shrinks to the setting that changed, the page goes to the part that changed and
  // flashes it, then «اعتمد». A grey ? beside each setting says in one line what it is for.
  (() => {
    const T = [
      ['#speed', 'سرعة الفيديو: أبطأ تفهم أوضح، وأسرع توفّر وقتك.', '.player-box', ''],
      ['#syncRow', 'لو التظليل يسبق الصوت اضغط «أخّر»، ولو يتأخر عنه اضغط «قدّم». يتحرّك التظليل ووقفة «ردّد معي» معًا وينحفظ لهذا المقطع.', '.line.current', ''],
      ['#amList', 'وش يصير بعد كل فقرة (التظليل الأخضر كامل): يكمّل، أو يوقف شوي، أو يوقف بقدر نطق الفقرة عشان تردّدها (بدون ميكروفون) — يعلّمك النطق.', '.player-box', 'يظهر أثره وأنت تشغّل المقطع.'],
      ['#wbOn', 'يعرض لك كلمات جديدة قبل ما تجي أو بعدها، عشان تتجهّز لها وما تفوتك.', '.reader-side', 'القائمة تظهر أثناء التشغيل.'],
      ['#recapOn', 'كل فترة يلخّص لك اللي مرّ بجملتين، عشان ما تضيع في المقطع.', '', 'يظهر الملخص وأنت تشغّل المقطع.'],
      ['#gramOn', 'يكتب فوق كل جملة قاعدتها، وتضغط تشوف الشرح — تتعلّم القواعد من المقطع نفسه.', '#lines', ''],
      ['#arToggle', 'يظهر معنى كل جملة بالعربي بجنبها أو تحتها، عشان تفهم أسرع.', '.line-ar', ''],
      ['.mk-set', 'لون الكلمات الجديدة وكلماتك، عشان تعرف بنظرة اللي تحتاج تتعلّمه.', '.mark', ''],
      ['#tbOn', 'أزرار التشغيل والتنقل تحت الشاشة، سهلة لإبهامك.', '', 'تظهر تحت بعد ما تقفل القائمة.'],
      ['#rBg', 'يبدّل خلفية القراءة فاتح أو داكن — يريّح عينك.', '', ''],
      ['#followToggle', 'النص يمشي مع الفيديو ويثبّتك على الجملة الحالية.', '.line.current, .line.active, #lines', ''],
      ['[data-font]', 'يكبّر خط النص أو يصغّره عشان تقرأ براحة — اضغط وشوف الفرق فوق.', '#lines .line-en, #lines .c-en, #lines', ''],
      ['#timesToggle', 'يكتب وقت كل جملة جنبها، وتضغطه تروح لنفس اللحظة.', '.ts', ''],
      ['#stripToggle', 'شريط صغير تحت الفيديو يوريك وين وصلت وكم باقي، وتسحبه للتنقل.', '#timeStrip', ''],
      ['#vidPos', 'مكان الفيديو: فوق النص، أو تحته، أو عائم في زاوية.', '.player-box', ''],
    ];
    const fbName = $('#fbName', view);
    const fbNote = $('#fbNote', view);
    const build = () => T.forEach(([sel, help, target, note], i) => {
      const row = rset.querySelector(sel)?.closest('.srow');
      if (!row) return;
      row.dataset.pv = String(i);
      row.dataset.pvTarget = target;
      row.dataset.pvNote = note;
      const label = row.querySelector('.slabel');
      if (!label || label.querySelector('.rset-q')) return;
      row.dataset.pvName = (label.textContent || '').replace(/\s+/g, ' ').trim();
      row.querySelector('.rset-qa')?.remove();
      const q = document.createElement('button');
      q.type = 'button';
      q.className = 'rset-q';
      q.textContent = '?';
      q.setAttribute('aria-label', `وش هو «${row.dataset.pvName}»؟`);
      q.setAttribute('aria-expanded', 'false');
      label.appendChild(q);
      const a = document.createElement('p');
      a.className = 'rset-qa hidden';
      a.textContent = help;
      row.appendChild(a);
      q.addEventListener('click', (e) => { e.stopPropagation(); const open = a.classList.contains('hidden'); a.classList.toggle('hidden', !open); q.setAttribute('aria-expanded', String(open)); });
    });
    build();
    rset.addEventListener('lx:labels', build);
    const topEdge = () => {
      const pin = $('#vidPin', view)?.getBoundingClientRect();
      const head = $('.reader-head', view)?.getBoundingClientRect();
      return Math.max(pin ? pin.bottom : 0, head ? head.bottom : 0, 60) + 6;
    };
    const flash = (sel) => {
      const all = sel ? [...view.querySelectorAll(sel)] : [];
      const sheetTop = rset.getBoundingClientRect().top;
      const inView = (e) => { const r = e.getBoundingClientRect(); return r.height > 0 && r.width > 0 && r.bottom > 0 && r.top < sheetTop; };
      let picks = all.filter(inView).slice(0, 6);
      if (!picks.length) picks = all.filter((e) => e.getBoundingClientRect().height > 0).slice(0, 6); // not on screen yet → go to it
      if (!picks.length) { const l = $('#lines', view); if (l) picks = [l]; }
      if (!picks.length) return;
      const first = picks[0];
      const inPin = !!first.closest('#vidPin, .player-box');
      first.scrollIntoView({ block: 'nearest' });
      const r = first.getBoundingClientRect();
      if (!inPin && (r.bottom > sheetTop - 8 || r.top < topEdge())) window.scrollBy({ top: r.top - topEdge() - 12, behavior: 'smooth' });
      picks.forEach((e) => { e.classList.add('pv-flash'); setTimeout(() => e.classList.remove('pv-flash'), 2800); });
    };
    let pvT = 0;
    const preview = (row) => {
      rset.classList.add('focus');
      rset.querySelectorAll('.focus-row').forEach((r) => r.classList.remove('focus-row'));
      row.classList.add('focus-row');
      fbName.textContent = row.dataset.pvName;
      fbNote.textContent = row.dataset.pvNote || '';
      rset.scrollTop = 0;
      requestAnimationFrame(() => requestAnimationFrame(() => flash(row.dataset.pvTarget)));
    };
    const changed = (e) => {
      if (rset.classList.contains('hidden') || e.target.closest('.rset-q, .rset-qa, #setX, #setOk, #fbAll, .rset-grip, .rset-title')) return;
      const row = e.target.closest('.srow[data-pv]');
      if (!row) return;
      clearTimeout(pvT);
      pvT = setTimeout(() => preview(row), 60); // after the setting itself has been applied
    };
    rset.addEventListener('click', changed);
    rset.addEventListener('change', changed);
    $('#fbAll', view)?.addEventListener('click', () => {
      const row = rset.querySelector('.focus-row');
      rset.classList.remove('focus');
      row?.classList.remove('focus-row');
      requestAnimationFrame(() => row?.scrollIntoView({ block: 'center' }));
    });
  })();
  $('#setX', view)?.addEventListener('click', discardSet);
  // Video above the text, below it, or floating in a corner (drag it anywhere, it snaps to a corner).
  // 🎬 The video sits above the text by default; when the learner picks «عائم» it floats, large, over the lower half; it can be moved
  // anywhere (drag its top bar) and resized (drag its corner ↘ or pinch the bar with two fingers).
  let vidPos = ['top', 'bottom'].includes(pref('reader.vp', 'top')) ? pref('reader.vp', 'top') : 'top';
  const vw = () => window.innerWidth;
  const vh = () => window.innerHeight;
  let floatW = Number(pref('reader.fw', '0')) || 0; // 0 = automatic (large)
  let fpos = (() => { try { return JSON.parse(pref('reader.fpos', 'null')); } catch { return null; } })(); // {x,y} fractions
  const pbox = () => $('.player-box', view);
  // 🎬 clean video: YouTube's title, «more videos» strip and control bar sit outside the visible
  // frame (cropped), even when the video pauses (ردّد معي / التوقف). One tap = YouTube's own
  // buttons for a few seconds, then clean again.
  let ytShowT = 0;
  $('#ytShield', view)?.addEventListener('click', () => {
    const box = pbox();
    if (!box) return;
    box.classList.remove('yt-clean');
    clearTimeout(ytShowT);
    ytShowT = setTimeout(() => { if (alive) pbox()?.classList.add('yt-clean'); }, 6000);
  });
  function ensureFloatBar() {
    const b = pbox();
    if (!b || b.querySelector('.float-bar')) return;
    b.insertAdjacentHTML('afterbegin', '<div class="float-bar"><span class="fh" title="اسحب للتحريك">⠿ اسحب</span><button type="button" data-fs="-" title="أصغر">−</button><button type="button" data-fs="+" title="أكبر">＋</button><button type="button" data-fs="dock" title="أرجعه فوق النص">✕</button></div><span class="float-rs" title="اسحب للتكبير أو التصغير">↘</span>');
    bindFloatBar(b);
    floatHint();
  }
  const clearFloat = () => {
    const b = pbox();
    if (b) ['width', 'left', 'right', 'top', 'bottom'].forEach((k) => b.style.removeProperty(k));
    $('.reader-main', view)?.style.removeProperty('--float-h');
  };
  const widthNow = () => Math.round(Math.max(180, Math.min(vw() - 8, floatW || (vw() < 700 ? vw() - 16 : Math.min(720, vw() * 0.55)))));
  const placeFloat = () => {
    const b = pbox();
    if (!b || vidPos !== 'float') return;
    clearFloat();
    const w = widthNow();
    const h = Math.round((w * 9) / 16) + 30;
    b.style.width = `${w}px`;
    const bottomGap = vw() < 900 ? 78 : 16;
    let x = fpos ? fpos.x * vw() : (vw() - w) / 2;
    let y = fpos ? fpos.y * vh() : vh() - h - bottomGap; // lower half by default
    x = Math.max(0, Math.min(vw() - w, x));
    y = Math.max(0, Math.min(vh() - h, y));
    b.style.left = `${Math.round(x)}px`;
    b.style.top = `${Math.round(y)}px`;
    b.style.right = 'auto';
    b.style.bottom = 'auto';
    // the text can scroll above the video: leave room under it
    $('.reader-main', view)?.style.setProperty('--float-h', `${h + 12}px`);
  };
  const showVidPos = () => {
    const m = $('.reader-main', view);
    m.classList.toggle('video-bottom', vidPos === 'bottom');
    m.classList.toggle('video-float', vidPos === 'float');
    view.querySelectorAll('#vidPos [data-vpos]').forEach((b) => b.classList.toggle('active', b.dataset.vpos === vidPos));
    if (vidPos === 'float') { ensureFloatBar(); placeFloat(); } else clearFloat();
  };
  const setVidPos = (v) => { vidPos = v; setPref('reader.vp', vidPos); showVidPos(); };
  view.querySelectorAll('#vidPos [data-vpos]').forEach((b) => b.addEventListener('click', () => setVidPos(b.dataset.vpos)));
  const savePos = () => {
    const r = pbox().getBoundingClientRect();
    fpos = { x: r.left / vw(), y: r.top / vh() };
    setPref('reader.fpos', JSON.stringify(fpos));
    setPref('reader.fw', String(floatW));
  };
  // 👆 a short hint the first three times
  function floatHint() {
    const n = Number(pref('reader.fhint', '0')) || 0;
    if (n >= 3) return;
    setPref('reader.fhint', String(n + 1));
    const b = pbox();
    b.insertAdjacentHTML('beforeend', '<div class="float-hint"><b>👆</b><span>اسحب الشريط لتحريك الفيديو</span><span>اسحب الزاوية ↘ أو قرّص بإصبعين للتكبير والتصغير</span></div>');
    const h = b.querySelector('.float-hint');
    const close = () => h?.remove();
    h.addEventListener('click', close);
    setTimeout(close, 6000);
  }
  function bindFloatBar(b) {
    const bar = b.querySelector('.float-bar');
    bar.addEventListener('click', (e) => {
      const f = e.target.closest('[data-fs]')?.dataset.fs;
      if (!f) return;
      if (f === 'dock') return setVidPos('top');
      floatW = Math.max(180, Math.min(vw() - 8, widthNow() + (f === '+' ? 80 : -80)));
      placeFloat();
      savePos();
    });
    // drag (one finger) or pinch (two fingers) on the bar
    const pts = new Map();
    let start = null;
    bar.addEventListener('pointerdown', (e) => {
      if (e.target.closest('[data-fs]')) return;
      bar.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const r = b.getBoundingClientRect();
      const [p1, p2] = [...pts.values()];
      start = { r, p1: { ...p1 }, dist: p2 ? Math.hypot(p1.x - p2.x, p1.y - p2.y) : 0, w: r.width };
      b.classList.add('moving');
    });
    bar.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId) || !start) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const [p1, p2] = [...pts.values()];
      if (p2 && start.dist) {
        floatW = Math.max(180, Math.min(vw() - 8, start.w * (Math.hypot(p1.x - p2.x, p1.y - p2.y) / start.dist)));
        b.style.width = `${Math.round(floatW)}px`;
      } else {
        b.style.left = `${Math.max(0, Math.min(vw() - start.r.width, start.r.left + p1.x - start.p1.x))}px`;
        b.style.top = `${Math.max(0, Math.min(vh() - start.r.height, start.r.top + p1.y - start.p1.y))}px`;
      }
    });
    const up = (e) => {
      pts.delete(e.pointerId);
      if (pts.size) return;
      b.classList.remove('moving');
      start = null;
      savePos();
      placeFloat();
    };
    bar.addEventListener('pointerup', up);
    bar.addEventListener('pointercancel', up);
    // the corner handle: drag to resize
    const rs = b.querySelector('.float-rs');
    rs.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      rs.setPointerCapture(e.pointerId);
      const r = b.getBoundingClientRect();
      const x0 = e.clientX;
      b.classList.add('moving');
      const mv = (ev) => { floatW = Math.max(180, Math.min(vw() - r.left, r.width + (ev.clientX - x0))); b.style.width = `${Math.round(floatW)}px`; };
      const done = () => { b.classList.remove('moving'); rs.removeEventListener('pointermove', mv); savePos(); placeFloat(); };
      rs.addEventListener('pointermove', mv);
      rs.addEventListener('pointerup', done, { once: true });
      rs.addEventListener('pointercancel', done, { once: true });
    });
  }
  window.addEventListener('resize', placeFloat);
  showVidPos();

  // Small cards over the page that never block the view for long.
  function popNote(html, { ms = 0, cls = '' } = {}) {
    document.querySelectorAll('.lt-note').forEach((n) => n.remove());
    const n = document.createElement('div');
    n.className = `lt-note ${cls}`;
    n.innerHTML = `<button type="button" class="lt-x" aria-label="إغلاق">✕</button>${html}`;
    document.body.appendChild(n);
    const close = () => n.remove();
    n.querySelector('.lt-x').addEventListener('click', close);
    if (ms) setTimeout(close, ms);
    return n;
  }

  // 🏁 The video ended: a quick 5-question quiz on its words.
  let endedFlow = null; // set below: the summary, then «أحسنت»
  const onEnded = () => endedFlow?.();
  window.addEventListener('lexitube:ended', onEnded);
  // 🔔 Every N new words of the video: a list with meanings — before they come, or after they went by.
  // A word shown once in this video is never listed again (so new words always take the place).
  let wbN = 10; // fixed: every 10 words
  let wbOn = pref('reader.wbOn3', '1') === '1' && !params.jump; // on by default
  let wbWhen = 'after'; // fixed: shown after
  // the words already listed are remembered for THIS play only: playing the clip again (or going back to an earlier part) lists them again
  const shown = new Set();
  const saveShown = () => {};
  let maxT = 0; // the furthest point reached in this play
  const passed = new Map(); // vocabulary_id → item (words heard, not listed yet)
  const showWb = () => {
    const on = $('#wbOn', view); if (on) on.checked = wbOn;
    const n = $('#wbN', view); if (n) n.value = String(wbN);
    view.querySelectorAll('#wbWhen [data-when]').forEach((b) => b.classList.toggle('active', b.dataset.when === wbWhen));
  };
  $('#wbOn', view)?.addEventListener('change', (e) => { wbOn = e.target.checked; setPref('reader.wbOn3', wbOn ? '1' : '0'); passed.clear(); });
  $('#wbN', view)?.addEventListener('change', (e) => { wbN = Math.max(3, Math.min(300, Number(e.target.value) || 10)); setPref('reader.wbN2', String(wbN)); showWb(); });
  view.querySelectorAll('#wbWhen [data-when]').forEach((b) => b.addEventListener('click', () => { wbWhen = b.dataset.when; setPref('reader.wbWhen2', wbWhen); passed.clear(); showWb(); }));
  showWb();
  // the words still to come, in the order they are said, that were never listed
  const upcoming = (n) => {
    const out = [];
    const seen = new Set();
    const cur = linesEl.querySelector('.line.current');
    let started = !cur;
    for (const l of linesEl.querySelectorAll('.line')) {
      if (!started) { if (l === cur) started = true; else continue; }
      for (const m of l.querySelectorAll('.mark[data-vid]')) {
        const vid = Number(m.dataset.vid);
        if (shown.has(vid) || seen.has(vid) || knownBefore.has(vid)) continue;
        const it = data.items.find((x) => x.vocabulary_id === vid);
        if (!it) continue;
        seen.add(vid);
        out.push(it);
        if (out.length >= n) return out;
      }
    }
    return out;
  };
  function listCard(list, title, actionLabel) {
    list.forEach((w) => shown.add(w.vocabulary_id));
    saveShown();
    selfPause(); player?.pause?.();
    held = true; // the video stays stopped (no automatic restart, repeat or shadowing) until ✕ or «عد للمقطع»
    const href = `#/practice?${new URLSearchParams({ source: id, title: source.title.slice(0, 40), mode: 'quiz', vids: list.map((w) => w.vocabulary_id).join(','), n: Date.now() })}`;
    const n = popNote(`<div class="lt-title">${title}</div>
      <div class="lt-words">${list.map((w) => `<div class="lt-w u-${esc(w.usage || '')}"><b class="en">${esc(w.term)}</b><span>${esc(w.arabic || '')}</span></div>`).join('')}</div>
      <div class="lt-actions"><a class="btn primary sm" href="${href}">🎮 العبها</a><button type="button" class="btn sm" data-back>${actionLabel}</button></div>`, { cls: 'lt-words-card lt-contrast' });
    n.querySelector('[data-back]').addEventListener('click', () => { n.remove(); held = false; player?.play?.(); });
    // ✕ also carries on with the video (it used to just close the card and stay paused)
    n.querySelector('.lt-x')?.addEventListener('click', () => { held = false; player?.play?.(); });
  }
  let previewDone = false;
  const previewSet = new Set(); // words announced and not yet heard
  function previewNext() {
    const list = upcoming(wbN);
    previewSet.clear();
    list.forEach((w) => previewSet.add(w.vocabulary_id));
    if (list.length) listCard(list, `👀 الكلمات القادمة (${list.length})`, '▶ كمّل المقطع');
  }
  function wordsPassed(lineEl) {
    if (!lineEl) return;
    for (const m of lineEl.querySelectorAll('.mark[data-vid]')) {
      const vid = Number(m.dataset.vid);
      countPassed(vid);
      previewSet.delete(vid);
      if (shown.has(vid) || passed.has(vid) || knownBefore.has(vid)) continue;
      const it = data.items.find((x) => x.vocabulary_id === vid);
      if (it) passed.set(vid, it);
    }
    if (!wbOn) return;
    if (wbWhen === 'before') {
      // all the announced words were heard: announce the next ones
      if (previewDone && !previewSet.size) { passed.clear(); previewNext(); }
      return;
    }
    if (passed.size < wbN) return;
    const list = [...passed.values()];
    passed.clear();
    listCard(list, `🔔 مرّت عليك ${list.length} كلمة جديدة`, '↩ عد للمقطع');
  }

  // 🎯 a NEW word that goes by counts toward today's goal (once a day, no need to open it)
  function countPassed(vid) {
    if (knownBefore.has(vid) || !data.items.some((it) => it.vocabulary_id === vid)) return;
    notePassed(vid);
  }

  // 🎛 Practise exactly the words you want: part of the video, how many, level, how common,
  // new or saved, and a list to tick — then cards, a quiz or games.
  function openPracticeFilter() {
    const dur = Number(source.duration_seconds) || Math.max(60, ...data.lines.map((l) => Number(l.start_seconds) || 0));
    const now = player?.time?.() || 0;
    const f = JSON.parse(pref('reader.pf', '{}') || '{}');
    const F = { part: f.part || 'all', from: f.from ?? '', to: f.to ?? '', count: f.count || 'all', n: f.n || 30, levels: f.levels || [], usage: f.usage || [], state: f.state || 'all', mode: f.mode || 'cards' };
    const chips = (name, opts, multi) => opts.map(([k, l]) => `<button type="button" class="sopt" data-f="${name}" data-v="${k}" data-multi="${multi ? 1 : 0}">${l}</button>`).join('');
    const box = openModal(`<div class="pf">
      <div class="rset-title">🎛 تدرّب على كلمات المقطع</div>
      <div class="srow"><span class="slabel">الجزء</span><div class="sopts">${chips('part', [['all', 'الكل'], ['q1', 'الربع ١'], ['q2', 'الربع ٢'], ['q3', 'الربع ٣'], ['q4', 'الربع ٤'], ['sofar', 'حتى موضعي'], ['range', 'من–إلى']])}
        <span class="pf-range"><input class="input sopt-num" id="pfFrom" type="number" min="0" placeholder="من" value="${esc(String(F.from))}"> – <input class="input sopt-num" id="pfTo" type="number" min="0" placeholder="إلى" value="${esc(String(F.to))}"> <span class="tiny">دقيقة</span></span></div></div>
      <div class="srow"><span class="slabel">العدد</span><div class="sopts">${chips('count', [['all', 'الكل'], ['first', 'أول'], ['last', 'آخر']])}<input class="input sopt-num" id="pfN" type="number" min="1" value="${F.n}"> <span class="tiny">كلمة</span></div></div>
      <div class="srow"><span class="slabel">المستوى</span><div class="sopts">${chips('levels', ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].map((l) => [l, l]), true)}</div></div>
      <div class="srow"><span class="slabel">الشيوع</span><div class="sopts">${chips('usage', [['common', '🟢 شائعة'], ['medium', '🟡 أقل'], ['rare', '🔴 نادرة']], true)}</div></div>
      <div class="srow"><span class="slabel">الحالة</span><div class="sopts">${chips('state', [['all', 'الكل'], ['new', 'الجديدة'], ['saved', 'المحفوظة']])}</div></div>
      <div class="srow"><span class="slabel">التمرين</span><div class="sopts">${chips('mode', [['cards', '🃏 بطاقات'], ['quiz', '✅ اختبار'], ['games', '🎮 ألعاب']])}</div></div>
      <div class="pf-res"><b id="pfCount"></b> <button type="button" class="link-btn" id="pfAll">تحديد الكل</button> · <button type="button" class="link-btn" id="pfNone">إلغاء الكل</button></div>
      <div class="pf-list" id="pfList"></div>
      <div class="btn-row"><a class="btn primary" id="pfGo">ابدأ</a><button type="button" class="btn ghost" data-close>إغلاق</button></div></div>`);
    const off = new Set();
    const pick = () => {
      let lo = 0;
      let hi = Infinity;
      if (/^q[1-4]$/.test(F.part)) { const k = Number(F.part[1]); lo = (dur * (k - 1)) / 4; hi = (dur * k) / 4; }
      if (F.part === 'sofar') hi = now + 1;
      if (F.part === 'range') { lo = (Number(F.from) || 0) * 60; hi = F.to === '' ? Infinity : (Number(F.to) || 0) * 60; }
      let list = data.items.filter((it) => {
        const t = Number(it.timestamp_seconds) || 0;
        if (t < lo || t > hi) return false;
        if (F.levels.length && !F.levels.includes(it.level)) return false;
        if (F.usage.length && !F.usage.includes(it.usage)) return false;
        if (F.state === 'new' && it.user_state === 'saved') return false;
        if (F.state === 'saved' && it.user_state !== 'saved') return false;
        return Boolean(it.arabic);
      }).sort((a, b) => (Number(a.timestamp_seconds) || 0) - (Number(b.timestamp_seconds) || 0));
      const n = Math.max(1, Number(F.n) || 30);
      if (F.count === 'first') list = list.slice(0, n);
      if (F.count === 'last') list = list.slice(-n);
      return list;
    };
    const draw = () => {
      box.querySelectorAll('[data-f]').forEach((b) => {
        const v = F[b.dataset.f];
        b.classList.toggle('active', Array.isArray(v) ? v.includes(b.dataset.v) : v === b.dataset.v);
      });
      box.querySelector('.pf-range').classList.toggle('hidden', F.part !== 'range');
      const list = pick();
      const chosen = list.filter((it) => !off.has(it.vocabulary_id)).slice(0, 600);
      box.querySelector('#pfCount').textContent = `${chosen.length} كلمة`;
      box.querySelector('#pfList').innerHTML = list.map((it) => `<label class="pf-item"><input type="checkbox" class="check" data-pv="${it.vocabulary_id}" ${off.has(it.vocabulary_id) ? '' : 'checked'}> ${usageDot(it.usage)}<b class="en">${esc(it.term)}</b> <span class="tiny ink-2">${esc(it.arabic || '')}</span> <span class="tiny muted en-inline">${fmtTime(Number(it.timestamp_seconds) || 0)}</span></label>`).join('') || '<p class="small muted">ما فيه كلمات بهذه الفلاتر.</p>';
      const go = box.querySelector('#pfGo');
      go.href = `#/practice?${new URLSearchParams({ source: id, title: source.title.slice(0, 40), mode: F.mode, vids: chosen.map((it) => it.vocabulary_id).join(','), n: Date.now() })}`;
      go.classList.toggle('disabled', !chosen.length);
      setPref('reader.pf', JSON.stringify(F));
    };
    box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-f]');
      if (b) {
        const k = b.dataset.f;
        if (b.dataset.multi === '1') F[k] = F[k].includes(b.dataset.v) ? F[k].filter((x) => x !== b.dataset.v) : [...F[k], b.dataset.v];
        else F[k] = b.dataset.v;
        off.clear();
        return draw();
      }
      if (e.target.closest('#pfAll')) { off.clear(); return draw(); }
      if (e.target.closest('#pfNone')) { pick().forEach((it) => off.add(it.vocabulary_id)); return draw(); }
      if (e.target.closest('#pfGo') && box.querySelector('#pfGo').classList.contains('disabled')) e.preventDefault();
    });
    box.addEventListener('change', (e) => {
      const c = e.target.closest('[data-pv]');
      if (c) { const v = Number(c.dataset.pv); if (c.checked) off.delete(v); else off.add(v); draw(); return; }
      if (e.target.id === 'pfFrom') F.from = e.target.value;
      if (e.target.id === 'pfTo') F.to = e.target.value;
      if (e.target.id === 'pfN') F.n = Number(e.target.value) || 30;
      draw();
    });
    draw();
  }
  view.addEventListener('click', (e) => { if (e.target.closest('#pfOpen')) openPracticeFilter(); });

  // 📝 What it is about, in a few words of everyday Saudi Arabic — when and how often the learner chooses.
  let recapOn = false; // owner-only and off unless she switches it on in the settings
  const recapBox = $('#recapOn', view);
  if (recapBox) {
    recapBox.checked = recapOn;
    recapBox.addEventListener('change', () => { recapOn = recapBox.checked; setPref('reader.recap3', recapOn ? '1' : '0'); resetRecap(); });
  }
  // ⏱ every N minutes (3 / 5 / 10 / any number) · «قبل» = what the next part is about, «بعد» = what was just said
  let recapMin = Math.max(1, Math.min(60, Number(pref('reader.recapMin2', '3')) || 3)); // every 3 minutes
  let recapWhen = pref('reader.recapWhen2', 'after') === 'before' ? 'before' : 'after';
  const showRecap = () => {
    view.querySelectorAll('[data-rmin]').forEach((b) => b.classList.toggle('active', Number(b.dataset.rmin) === recapMin));
    const n = $('#recapMinN', view); if (n && ![3, 6].includes(recapMin)) n.value = String(recapMin);
    view.querySelectorAll('[data-rwhen]').forEach((b) => b.classList.toggle('active', b.dataset.rwhen === recapWhen));
  };
  const showRPause = () => view.querySelectorAll('[data-rpause]').forEach((b) => b.classList.toggle('active', b.dataset.rpause === pref('reader.recapPause', 'none')));
  showRPause();
  view.querySelectorAll('[data-rpause]').forEach((b) => b.addEventListener('click', () => { setPref('reader.recapPause', b.dataset.rpause); showRPause(); }));
  showRecap();
  view.querySelectorAll('[data-rmin]').forEach((b) => b.addEventListener('click', () => { recapMin = Number(b.dataset.rmin); setPref('reader.recapMin2', String(recapMin)); const n = $('#recapMinN', view); if (n) n.value = ''; resetRecap(); showRecap(); }));
  $('#recapMinN', view)?.addEventListener('change', (e) => { recapMin = Math.max(1, Math.min(60, Number(e.target.value) || 3)); setPref('reader.recapMin2', String(recapMin)); resetRecap(); showRecap(); });
  view.querySelectorAll('[data-rwhen]').forEach((b) => b.addEventListener('click', () => { recapWhen = b.dataset.rwhen; setPref('reader.recapWhen2', recapWhen); resetRecap(); showRecap(); }));
  // 📝 «السالفة باختصار» every N minutes OF THE VIDEO (not of the clock): the video is cut into
  // fixed parts (0–5, 5–10, …). Entering a new part shows the part just watched («بعد») or the
  // part about to start («قبل»). Fixed parts = the same text each time, so the AI answer is cached
  // and reused (never asked twice). Speed, pauses and seeking back don't trigger it.
  let lastPart = null;
  let recapBusy = false;
  const readMs = (text) => Math.max(5000, Math.min(12000, String(text).split(/\s+/).length * 330 + 1500));
  // every recap that was shown is kept on this device, to read again from the summary (📝)
  const recapKey = `recaps.${id}`;
  const savedRecaps = () => { try { return JSON.parse(localStorage.getItem(recapKey) || '[]'); } catch { return []; } };
  const keepRecap = (from, to, title, text) => {
    const all = savedRecaps().filter((r) => !(r.from === from && r.to === to));
    all.push({ from, to, title, text });
    all.sort((a, b) => a.from - b.from);
    try { localStorage.setItem(recapKey, JSON.stringify(all.slice(-80))); } catch { /* ignore */ }
  };
  // ⏱ «السالفة باختصار» in the summary: a clear button; tapping it opens EVERY part of the video (not only the ones that
  // already popped up) and prepares the missing ones — one short AI answer per part, saved for everyone and kept here
  const recapParts = () => {
    const span = recapMin * 60;
    const dur = Number(source.duration_seconds) || player?.duration?.() || 0;
    const out = [];
    for (let from = 0; dur && from < dur - 20; from += span) out.push({ from, to: from + span, end: Math.min(dur, from + span) });
    return out;
  };
  const rcRows = () => {
    const saved = savedRecaps();
    const parts = recapParts();
    const rows = parts.length ? parts : saved.map((r) => ({ from: r.from, to: r.to, end: r.to }));
    return rows.map((p) => ({ ...p, hit: saved.find((r) => r.from === p.from && r.to === p.to) })).filter((p) => p.hit?.text !== '');
  };
  const rcCount = () => { const rows = rcRows(); return `${rows.filter((p) => p.hit?.text).length}/${rows.length}`; };
  const recapsSection = () => {
    if (!isVideo) return '';
    return `<div class="sum-sec rc-sec"><button type="button" class="rc-head" id="rcHead" aria-expanded="false"><span class="ico-wrap">⏱</span><span class="rc-t"><b>السالفة باختصار</b><span class="tiny muted">كل أجزاء المقطع — اضغط لعرضها</span></span><span class="rc-n tiny" id="rcN">${rcCount()}</span><span class="rc-caret" aria-hidden="true">▾</span></button><div class="rc-body hidden" id="rcBody"></div></div>`;
  };
  let rcRunning = false;
  const bindRecaps = (box) => {
    const head = box.querySelector('#rcHead');
    const body = box.querySelector('#rcBody');
    if (!head || !body) return;
    const draw = (note = '') => {
      if (!box.isConnected) return;
      const rows = rcRows();
      box.querySelector('#rcN').textContent = rcCount();
      body.innerHTML = `${note ? `<p class="tiny muted rc-note">${note}</p>` : ''}${rows.length ? rows.map((p) => (p.hit?.text
        ? `<details class="rc-item"><summary><span class="en-inline">${fmtTime(p.from)} – ${fmtTime(p.end)}</span></summary><p>${esc(p.hit.text)}</p></details>`
        : `<div class="rc-item rc-wait"><span class="en-inline">${fmtTime(p.from)} – ${fmtTime(p.end)}</span><span class="tiny muted">${rcRunning ? '⏳ نجهّزها…' : 'ما انجهزت بعد'}</span></div>`)).join('')
        : '<p class="tiny muted">ما عرفنا مدة المقطع — شغّله شوي وارجع.</p>'}`;
    };
    const fill = async () => {
      if (rcRunning) return;
      if (!state.config.ai.available) { draw('الذكاء الاصطناعي غير مفعّل على هذا الموقع، فنعرض فقط السوالف اللي ظهرت لك.'); return; }
      const todo = rcRows().filter((p) => !p.hit);
      if (!todo.length) return;
      rcRunning = true;
      draw(`نجهّز سوالف المقطع كله… (${todo.length} جزء، مرة وحدة وبعدها تنحفظ)`);
      const worker = async () => {
        while (todo.length && alive && box.isConnected) {
          const p = todo.shift();
          try {
            const r = await api.recap(id, p.from, p.to);
            keepRecap(p.from, p.to, 'السالفة باختصار', r.ok && r.text ? r.text : '');
          } catch { /* left for the next tap */ }
          draw(`نجهّز سوالف المقطع كله… (باقي ${todo.length})`);
        }
      };
      await Promise.all([worker(), worker()]);
      rcRunning = false;
      draw();
    };
    head.addEventListener('click', () => {
      const open = body.classList.contains('hidden');
      body.classList.toggle('hidden', !open);
      head.setAttribute('aria-expanded', String(open));
      if (open) { draw(); fill(); }
    });
  };
  const showRecapNote = (from, to, title) => {
    if (!state.config.ai.available || recapBusy) return;
    recapBusy = true;
    api.recap(id, from, to).then((r) => {
      if (!alive || !r.ok || !r.text) return;
      keepRecap(from, to, title, r.text);
      // stays up as long as it takes to read it (5–12 s), then hides by itself
      const ms = readMs(r.text);
      popNote(`<div class="lt-title">${title}</div><p class="lt-text">${esc(r.text)}</p>`, { ms, cls: 'lt-recap' });
      // ⚙ while it shows: keep playing (default), or pause for the reading time / 5 s, then go on
      const how = pref('reader.recapPause', 'none');
      if (how !== 'none' && playing) {
        selfPause(); player?.pause?.();
        const at = player?.time?.() || 0;
        setTimeout(() => { if (alive && !playing && Math.abs((player?.time?.() || 0) - at) < 1) player?.play?.(); }, how === '5' ? 5000 : ms);
      }
    }).catch(() => {}).finally(() => { recapBusy = false; });
  };
  // a new choice (minutes / before-after): start counting from where the video is now
  const resetRecap = () => { lastPart = null; };
  const recapTimer = setInterval(() => {
    if (!playing || !player || !recapOn) return;
    const t = player.time?.() || 0;
    const span = recapMin * 60;
    const part = Math.floor(t / span);
    if (lastPart == null) {
      lastPart = part;
      if (recapWhen === 'before') showRecapNote(part * span, (part + 1) * span, 'الجاي باختصار');
      return;
    }
    if (part <= lastPart) { lastPart = part; return; } // same part, or the learner went back
    lastPart = part;
    if (recapWhen === 'before') showRecapNote(part * span, (part + 1) * span, 'الجاي باختصار');
    else showRecapNote((part - 1) * span, part * span, 'السالفة باختصار');
  }, 1000);
  // Arabic beside the English (same row) or under it — the learner chooses.
  const showLayout = () => {
    linesEl.classList.toggle('ar-below', arLayout === 'below');
    fitSoon();
    view.querySelectorAll('#arLayout [data-layout]').forEach((b) => b.classList.toggle('active', b.dataset.layout === arLayout));
  };
  showLayout();
  view.querySelectorAll('#arLayout [data-layout]').forEach((b) => b.addEventListener('click', () => {
    arLayout = b.dataset.layout;
    setPref('reader.arLayout', arLayout);
    showLayout();
    recenter();
  }));
  // ⚙ Settings: one clear list, every section open — a soft grey line between sections,
  // each title in a rounded tinted pill with its own line icon (the site's theme).
  (() => {
    const rset = $('#rset', view);
    if (!rset) return;
    const sv = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
    const IC = {
      'السرعة': sv('<path d="M4 15a8 8 0 1 1 16 0"/><path d="m12 15 4-5"/>'),
      'بعد كل جملة': sv('<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>'),
      'التدريب': sv('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'),
      'قائمة الكلمات': sv('<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>'),
      'ملخص كل فترة': sv('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
      'الترجمة': sv('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>'),
      'شكل الكلمات': sv('<path d="M4 20h16"/><rect x="5" y="5" width="14" height="9" rx="2"/>'),
      'أزرار تحت': sv('<rect x="3" y="14" width="18" height="7" rx="2"/><path d="M8 17.5h.01M12 17.5h.01M16 17.5h.01"/>'),
      'الخلفية': sv('<path d="M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9z"/>'),
      'النص': sv('<path d="M5 7V5h14v2M12 5v14M9 19h6"/>'),
      'حجم الخط': sv('<path d="M5 7V5h14v2M12 5v14M9 19h6"/>'),
      'متابعة تلقائية': sv('<path d="M12 5v14M6 13l6 6 6-6"/>'),
      'وقت كل سطر': sv('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
      'شرح التكبير 👆': sv('<path d="M12 4v16M8 8l4-4 4 4M8 16l4 4 4-4"/>'),
      'الفيديو': sv('<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3z"/>'),
      'بحث': sv('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'),
      'شرح': sv('<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.7M12 17h.01"/>'),
      'أدوات': sv('<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.5-.5-.5-2.5z"/>'),
    };
    rset.querySelectorAll('.slabel').forEach((l) => {
      const name = l.textContent.replace(/\?$/, '').trim(); // (a ? help button may already be inside)
      l.innerHTML = `${IC[name] || ''}<span>${esc(name)}</span>`;
    });
    rset.dispatchEvent(new CustomEvent('lx:labels')); // the ? marks (built earlier) are added again after this rewrite
    rset.classList.add('rs-list');
    // 🔲 expanded mode keeps only ⏯ 📝 ⚙ on top — the rest lives here
    const fr = document.createElement('div');
    fr.className = 'rs-focus-row';
    fr.innerHTML = `<button type="button" class="btn sm" data-fx="wordsBtn">📋 الكلمات <b class="en-inline" data-fx-count></b></button><button type="button" class="btn sm" data-fx="focusBtn">↙ تصغير الشاشة</button>`;
    fr.addEventListener('click', (e) => {
      const b = e.target.closest('[data-fx]');
      if (!b) return;
      $('#setBtn', view)?.click();
      $(`#${b.dataset.fx}`, view)?.click();
    });
    rset.insertBefore(fr, rset.querySelector('.rset-title')?.nextSibling || rset.firstChild);
  })();
  // 🎨 words: highlight or frame, colour of new words and of «كلماتي»; 🌗 page background — for every video
  applyMarkLook();
  // just two: فاتح / داكن (none chosen yet = like the site; old white / beige = فاتح)
  const rbgOf = () => { const v = pref('reader.bg', ''); return v === 'night' ? 'night' : v ? 'light' : (siteTheme() === 'dark' ? 'night' : 'light'); };
  // night = the whole page in the site's dark colours; white / beige = the light colours —
  // so every icon and button keeps its contrast (back to the site's own theme when leaving)
  const siteTheme = () => { try { return localStorage.getItem('theme') || 'light'; } catch { return 'light'; } };
  const applyBg = () => {
    const bg = rbgOf();
    if (bg === 'night') document.documentElement.dataset.rbg = 'night'; else delete document.documentElement.dataset.rbg;
    applyTheme(bg === 'night' ? 'dark' : 'light');
  };
  applyBg();
  const drawLook = () => {
    view.querySelectorAll('[data-mks]').forEach((b) => b.classList.toggle('active', b.dataset.mks === pref('reader.mkStyle', 'fill')));
    view.querySelectorAll('[data-mkn]').forEach((b) => b.classList.toggle('on', b.dataset.mkn === pref('reader.mkNew2', MK_NEW[0][0])));
    view.querySelectorAll('[data-mkm]').forEach((b) => b.classList.toggle('on', b.dataset.mkm === pref('reader.mkMine', MK_MINE[0][0])));
    view.querySelectorAll('[data-rbg]').forEach((b) => b.classList.toggle('active', b.dataset.rbg === rbgOf()));
  };
  // 👍 phone buttons under the thumb: when to show them and how big (for every video)
  const applyTb = () => { document.body.dataset.tb = 'off'; document.body.dataset.tbsize = 's'; }; // the buttons under the video are gone
  applyTb();
  const drawTb = () => {
    const on = pref('reader.tbOn', '1') === '1';
    const c = $('#tbOn', view); if (c) c.checked = on;
    const t = $('#tbOnTxt', view); if (t) t.textContent = on ? 'شغّالة' : 'مطفأة';
  };
  drawTb();
  $('#tbOn', view)?.addEventListener('change', (e) => { setPref('reader.tbOn', e.target.checked ? '1' : '0'); applyTb(); drawTb(); });
  drawLook();
  $('#rset', view)?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-mks],[data-mkn],[data-mkm],[data-rbg]');
    if (!b) return;
    if (b.dataset.mks) setPref('reader.mkStyle', b.dataset.mks);
    if (b.dataset.mkn) setPref('reader.mkNew2', b.dataset.mkn);
    if (b.dataset.mkm) setPref('reader.mkMine', b.dataset.mkm);
    if (b.dataset.rbg !== undefined) { setPref('reader.bg', b.dataset.rbg); applyBg(); }
    applyMarkLook();
    drawLook();
  });
  // Font size of the transcript (remembered). Phones start at 13 until the learner changes it.
  const defFont = window.matchMedia?.('(max-width: 760px)').matches ? '13' : '16';
  let fontPx = Number(pref('reader.font', defFont)) || Number(defFont);
  // 📐 side by side, every English line and its Arabic must stay on ONE row each: when the longest lines would wrap, the whole transcript
  // gets one slightly smaller size (never per line, so nothing jumps), down to 11px.
  const applyFont = () => linesEl.style.setProperty('--reader-font', `${(fontPx * fit).toFixed(2)}px`);
  applyFont();
  const stepFont = (d) => {
    fontPx = Math.max(12, Math.min(30, fontPx + d));
    setPref('reader.font', String(fontPx));
    applyFont();
    fitSoon();
    recenter();
    document.querySelectorAll('#fontNow, #fontNow2').forEach((n) => { n.textContent = String(fontPx); });
  };
  view.querySelectorAll('#fontNow, #fontNow2').forEach((n0) => { n0.textContent = String(fontPx); });
  const fontBar = $('#fontBar', view);
  view.querySelectorAll('[data-font]').forEach((b) => b.addEventListener('click', () => {
    stepFont(Number(b.dataset.font));
    // from the settings: the sheet closes, the clip shows the change, and a small bar (− + ✓) lets you adjust and accept
    if (b.closest('#rset')) { toggleSet(false); fontBar?.classList.add('on'); }
  }));
  $('#fontOk', view)?.addEventListener('click', () => fontBar?.classList.remove('on'));
  // "العرض" menu: Arabic, layout, hide Arabic, follow, font size — all in one place.
  const viewMenu = $('#viewMenu', view);
  const toggleView = (open) => { viewMenu.classList.toggle('hidden', !open); $('#viewBtn', view).setAttribute('aria-expanded', String(open)); };
  $('#viewBtn', view).addEventListener('click', () => toggleView(viewMenu.classList.contains('hidden')));
  const closeView = (e) => { if (!e.target.closest?.('#viewPick')) toggleView(false); };
  document.addEventListener('click', closeView);
  // After a font change or rotating the phone, bring the spoken sentence back into view.
  function recenter() {
    requestAnimationFrame(() => {
      const el = currentId != null && linesEl.querySelector(`.line[data-id="${currentId}"]`);
      if (el) bringIntoView(el, true);
    });
  }
  let resizeTimer = 0;
  const onResize = () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { fitSoon(); recenter(); }, 250); };
  window.addEventListener('resize', onResize);
  // Playback speed (slower = easier to follow), remembered.
  let rate = Number(pref('reader.rate', '1')) || 1;
  const speedMenu = $('#speed .speed-menu', view);
  const toggleSpeed = (open) => {
    speedMenu?.classList.toggle('hidden', !open);
    $('#speedBtn', view)?.setAttribute('aria-expanded', String(open));
  };
  const showRate = () => {
    view.querySelectorAll('#speed [data-rate]').forEach((b) => b.classList.toggle('active', Number(b.dataset.rate) === rate));
    const v = $('#speedVal', view);
    if (v) v.textContent = `${rate}×`;
  };
  showRate();
  const showSync = () => { const v = $('#syncVal', view); if (v) v.textContent = syncShift ? `${syncShift > 0 ? '+' : ''}${syncShift.toFixed(2).replace(/\.?0+$/, '')}ث` : '0'; };
  showSync();
  view.querySelectorAll('#syncRow [data-sync]').forEach((b) => b.addEventListener('click', () => {
    const d = Number(b.dataset.sync);
    syncShift = d === 0 ? 0 : Math.max(-5, Math.min(5, Math.round((syncShift + d) * 100) / 100));
    setPref(`sync.${id}`, String(syncShift));
    timeline = buildTimeline(data.lines, syncShift);
    steady = null; lastT = null; prevEntry = null; gapDoneFor = null;
    showSync();
    tick(); // the highlight moves at once, so the change is seen
    toast(syncShift ? `التظليل ${syncShift > 0 ? 'يتأخر' : 'يتقدّم'} ${Math.abs(syncShift)} ث` : 'رجع التزامن الأصلي');
  }));
  const closeSpeed = (e) => { if (!e.target.closest?.('#speed')) toggleSpeed(false); };
  document.addEventListener('click', closeSpeed);
  $('#speed', view)?.addEventListener('click', (e) => {
    if (e.target.closest('#speedBtn')) { toggleSpeed(speedMenu.classList.contains('hidden')); return; }
    const b = e.target.closest('[data-rate]');
    if (!b) return;
    toggleSpeed(false);
    rate = Number(b.dataset.rate);
    setPref('reader.rate', String(rate));
    player?.setRate?.(rate);
    showRate();
  });
  // Focus mode: hide everything but the video and the transcript (toggle).
  let focusFs = false;
  const setFocus = (on) => {
    document.body.classList.toggle('reader-focus', on);
    setTimeout(() => window.dispatchEvent(new Event('resize')), 50);
    const b = $('#focusBtn', view);
    b?.setAttribute('aria-pressed', String(on));
    b?.classList.toggle('primary', on);
    if (b) {
      b.title = on ? 'تصغير: رجوع للشاشة العادية' : 'توسيع الشاشة';
      b.innerHTML = icon.expand;
    }
    setTimeout(placeFloat, 50);
    if (on && document.documentElement.requestFullscreen && !document.fullscreenElement) {
      document.documentElement.requestFullscreen().then(() => { focusFs = true; }).catch(() => {});
    } else if (!on && focusFs && document.fullscreenElement) {
      focusFs = false;
      document.exitFullscreen().catch(() => {});
    }
  };
  $('#focusBtn', view)?.addEventListener('click', () => {
    const on = !document.body.classList.contains('reader-focus');
    // ⛶ just for this video: how videos open is chosen once in الإعدادات («الفيديو يفتح على»)
    setFocus(on);
  });
  // a video opens wide by itself (no site bars) unless the learner shrank it last time
  // …and a link just pasted on «أضف» always opens wide (only the top bar + ⚙)
  let justAdded = false;
  try { justAdded = sessionStorage.getItem('reader.openWide') === String(id); sessionStorage.removeItem('reader.openWide'); } catch { /* ignore */ }
  // opens the way chosen in الإعدادات: «عادي» (default — every button in sight) or «شاشة موسّعة»
  if (isVideo && pref('app.openWide2', '0') === '1') setFocus(true);
  void justAdded;
  // The browser may leave full screen by itself (on iPad: scrolling up to read earlier lines).
  // Focus mode stays on — only the ✕ / shrink button takes the learner back.
  const onFsChange = () => { if (focusFs && !document.fullscreenElement) focusFs = false; };
  document.addEventListener('fullscreenchange', onFsChange);
  // Turning the iPad (or leaving/entering full screen) while the screen is expanded: Safari changes the page size late and may
  // leave the old scroll position, so the page showed an empty cream screen. The layout is set again a few times after the turn.
  const settleLayout = () => {
    if (!document.body.classList.contains('reader-focus')) return;
    for (const ms of [150, 500, 1100]) {
      setTimeout(() => {
        if (!view.isConnected) return;
        window.scrollTo(0, 0);
        try { applySplit(splitPct); } catch { /* not ready */ } // the video/transcript split is measured again for the new size
        window.dispatchEvent(new Event('resize'));
        placeFloat?.();
      }, ms);
    }
  };
  window.addEventListener('orientationchange', settleLayout);
  document.addEventListener('fullscreenchange', settleLayout);
  try { screen.orientation?.addEventListener('change', settleLayout); } catch { /* old browser */ }
  // Draggable divider: bigger video ↔ more transcript (remembered).
  const mainEl = $('.reader-main', view);
  const applySplit = (pct) => {
    const p = Math.max(30, Math.min(100, pct));
    mainEl.style.setProperty('--pw', `${p}%`);
    const box = $('.player-box', view);
    if (box) mainEl.style.setProperty('--ph', `${Math.round(box.getBoundingClientRect().height)}px`);
    return p;
  };
  const sizeHintOn = () => false; // no automatic zoom demo any more: it is explained in the «i» help and the clip settings
  // 👆 each opening (unless switched off in ⚙): the video starts a little smaller and a finger
  // shows — and plays — that dragging the line resizes it (up = smaller, down = bigger)
  try { if (localStorage.getItem('reader.sideMini') === '1') $('.reader-grid', view)?.classList.add('side-mini'); } catch { /* ignore */ }
  // 📜 the text fills the screen down to the bottom (the translation matters most)
  const fitText = () => {
    const tr = $('#lines', view);
    if (!tr || !view.isConnected) return;
    if (document.body.classList.contains('reader-focus')) { tr.style.height = ''; return; }
    const bar = [...document.querySelectorAll('.tabbar, .thumb-bar')].map((x) => (x.offsetParent ? x.getBoundingClientRect().height : 0)).reduce((a, b) => Math.max(a, b), 0);
    tr.style.height = `${Math.max(260, Math.floor(window.innerHeight - tr.getBoundingClientRect().top - bar - 14))}px`;
  };
  window.addEventListener('resize', fitText);
  setTimeout(fitText, 300); setTimeout(fitText, 1500);
  let splitPct = applySplit(isVideo && sizeHintOn() ? Math.min(85, Number(pref('reader.split', '70'))) : Number(pref('reader.split', '70')));
  $('#split', view)?.addEventListener('pointerdown', (e) => {
    const box = $('.player-box', view);
    const startY = e.clientY;
    const startH = box.getBoundingClientRect().height;
    const full = mainEl.getBoundingClientRect().width * (9 / 16);
    e.currentTarget.setPointerCapture(e.pointerId);
    box.style.pointerEvents = 'none';
    mainEl.classList.add('dragging');
    const move = (ev) => {
      splitPct = applySplit(((startH + ev.clientY - startY) / full) * 100);
    };
    const up = () => {
      box.style.pointerEvents = '';
      setPref('reader.split', String(Math.round(splitPct)));
      mainEl.classList.remove('dragging');
      fitText();
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });
  const side = $('#side', view);
  bindSpeech(view);

  // 🧠 «اعتمد على نفسك»: make the learner rely on memory — my words show no meaning (it is one tap away), mastered words are not marked, new words can be off
  const mem = { hideAr: pref('reader.memHideAr', '0') === '1', mastered: pref('reader.memMastered', '0') === '1', offNew: pref('reader.memOffNew', '0') === '1' };
  let masteredIds = new Set();
  let masteredLoaded = false;
  const loadMastered = async () => {
    if (!mem.mastered || masteredLoaded) return;
    masteredLoaded = true;
    try { masteredIds = new Set((await api.words({ status: 'mastered' })).map((w) => w.vocabulary_id)); } catch { masteredLoaded = false; }
  };
  const isHidden = (vid, state) => (mem.offNew && state !== 'saved') || (mem.mastered && masteredIds.has(vid));
  const visibleMarks = () => (mem.offNew || (mem.mastered && masteredIds.size) ? data.marks.filter((m) => !isHidden(m.vocabulary_id, m.state)) : data.marks);
  for (const [sel, key, flag] of [['#memHideAr', 'reader.memHideAr', 'hideAr'], ['#memMastered', 'reader.memMastered', 'mastered'], ['#memOffNew', 'reader.memOffNew', 'offNew']]) {
    const box = $(sel, view);
    if (!box) continue;
    box.checked = mem[flag];
    box.addEventListener('change', async () => {
      mem[flag] = box.checked;
      setPref(key, mem[flag] ? '1' : '0');
      if (flag === 'mastered') await loadMastered();
      drawLines();
      drawSide();
      toast(mem[flag] ? 'شغّلتها — الكلمات تظهر بدون معناها لين تلمسها' : 'رجعت الكلمات والمعاني كاملة');
    });
  }
  const drawLines = () => {
    const keep = linesEl.scrollTop;
    const vmarks = visibleMarks();
    linesEl.innerHTML = data.lines.map((l) => lineHtml(l, vmarks)).join('') || '<p class="muted">ما فيه نص.</p>';
    linesEl.scrollTop = keep;
    if (currentId) linesEl.querySelector(`.line[data-id="${currentId}"]`)?.classList.add('current');
    currentWord = -1; // re-applied on the next tick
    markParas();
    fitSoon();
  };
  // Lines that make one complete sentence or idea (about 2–4 lines) form a paragraph:
  // it lights up green as a whole; inside it the spoken line is yellow, and the word orange.
  let currentPara = null;
  function markParas() {
    const byId = new Map(data.lines.map((l) => [String(l.id), l]));
    let para = 0;
    let n = 0;
    let chars = 0;
    let prevEnd = null;
    for (const el of linesEl.querySelectorAll('.line')) {
      const l = byId.get(el.dataset.id);
      const text = String(l?.text || '').trim();
      const start = Number(l?.start_seconds);
      // a long pause also starts a new paragraph
      if (n && prevEnd != null && Number.isFinite(start) && start - prevEnd > 6) { para += 1; n = 0; chars = 0; }
      // never more than 3 rows on screen in one green paragraph
      const rows = el.querySelectorAll('.chunk').length || 1;
      if (n && n + rows > 3) { para += 1; n = 0; chars = 0; }
      el.dataset.para = String(para);
      n += rows;
      chars += text.length;
      prevEnd = Number.isFinite(start) ? start + Math.max(1, text.split(/\s+/).length * 0.35) : prevEnd;
      const ends = /[.?!…]["')\]]?$/.test(text);
      if ((ends && (n >= 2 || chars >= 90)) || n >= 3) { para += 1; n = 0; chars = 0; }
    }
    if (currentPara != null) showPara(currentPara, false);
  }
  function showPara(p, fadePrev = true) {
    linesEl.querySelectorAll('.line.para-now, .line.past-fade').forEach((x) => x.classList.remove('para-now', 'para-first', 'para-last', 'past-fade'));
    const lines = [...linesEl.querySelectorAll(`.line[data-para="${p}"]`)];
    lines.forEach((x, k) => {
      x.classList.add('para-now');
      x.classList.toggle('para-first', k === 0);
      x.classList.toggle('para-last', k === lines.length - 1);
    });
    // everything already said is faded (80% transparent), so the eye stays on the green block
    void fadePrev;
    for (const x of linesEl.querySelectorAll('.line[data-para]')) if (Number(x.dataset.para) < Number(p)) x.classList.add('past-fade');
    return lines[0];
  }

  // Suggested words: filter by level, search, only unsaved; long lists shown 150 at a time.
  const sideKey = `reader.side.${id}`;
  const sideF = (() => { try { return { level: '', q: '', unsaved: false, ...JSON.parse(pref(sideKey, '{}')) }; } catch { return { level: '', q: '', unsaved: false }; } })();
  let sideLimit = 150;
  let sidePop = '';
  let svOpen = false; // «حفظ مستوى معين» is unfolded
  const svLv = new Set(); // the levels ticked there
  // Only NEW words are suggested: words already in «كلماتي» (or marked «أعرفها») before this
  // video was opened are left out; a word saved here stays in the list (with ✓) until you leave.
  const seenItems = new Set();
  const knownBefore = new Set();
  // 📝 the video's NEW words are fixed the first time it is opened (kept on this device), so the
  // count never drops to 0 after saving them — saved ones stay listed with ✓
  const newKey = `reader.new2.${id}`; // v2: the old lists could hold words known before (auto-save bug)
  const firstNew = (() => { try { const v = JSON.parse(localStorage.getItem(newKey) || 'null'); return Array.isArray(v) ? new Set(v) : null; } catch { return null; } })();
  const newSet = firstNew || new Set();
  const noteKnown = () => {
    let added = false;
    for (const it of data.items) {
      if (seenItems.has(it.vocabulary_id)) continue;
      seenItems.add(it.vocabulary_id);
      const had = it.user_state === 'saved' || it.user_state === 'dismissed';
      if (newSet.has(it.vocabulary_id)) continue;
      if (had && !it.saved_here) knownBefore.add(it.vocabulary_id); // in «كلماتي» before this video: never «new» here
      else { newSet.add(it.vocabulary_id); added = true; }
    }
    if (added) { try { localStorage.setItem(newKey, JSON.stringify([...newSet].slice(-3000))); } catch { /* ignore */ } }
  };
  let autoSaveAll = (() => { try { return localStorage.getItem(`reader.saveall.${id}`) === '1' || localStorage.getItem('app.autoSave') === '1'; } catch { return false; } })(); // «احفظ الكل» once = the later ones too
  noteKnown();
  // a word saved FROM this video is always one of its new words (on any device)
  const isNew = (it) => it.saved_here || hereSetHas(it.vocabulary_id) || !knownBefore.has(it.vocabulary_id);
  let hereSetHas = () => false;
  // 🟦 this video's NEW words stay teal in the text even after they are saved — a clear record of
  // what this video added; purple is only for words that were in «كلماتي» before it.
  // any word seen NOT saved in this video's text is «new here» from then on (kept on this device)
  const hereKey = `reader.newhere.${id}`;
  const hereSet = (() => { try { return new Set(JSON.parse(localStorage.getItem(hereKey) || '[]')); } catch { return new Set(); } })();
  newSet.forEach((v) => hereSet.add(v));
  hereSetHas = (v) => hereSet.has(v);
  const paintNew = () => {
    let grew = false;
    linesEl.querySelectorAll('.mark[data-vid]').forEach((m) => {
      const v = Number(m.dataset.vid);
      if (!m.classList.contains('s-saved') && !hereSet.has(v)) { hereSet.add(v); grew = true; }
      const on = hereSet.has(v);
      if (on !== m.classList.contains('s-newhere')) m.classList.toggle('s-newhere', on);
    });
    if (grew) { try { localStorage.setItem(hereKey, JSON.stringify([...hereSet].slice(-4000))); } catch { /* ignore */ } }
  };
  paintNew();
  const newObs = new MutationObserver(paintNew);
  newObs.observe(linesEl, { childList: true, subtree: true });
  const sideShown = () => data.items.filter(isNew).filter((it) => (!sideF.level || it.level === sideF.level)
    && (!sideF.show || sideF.show === 'all' || (sideF.show === 'unsaved' ? !it.user_state : it.user_state === 'saved'))
    && !isHidden(it.vocabulary_id, it.user_state)
    && (!sideF.q || `${it.term} ${it.arabic || ''}`.toLowerCase().includes(sideF.q.toLowerCase())));
  const drawSide = () => {
    const shown = sideShown();
    const unsavedShown = shown.filter((i) => !i.user_state);
    const unsavedAll = data.items.filter(isNew).filter((i) => !i.user_state && !isHidden(i.vocabulary_id, i.user_state));
    const fresh = data.items.filter(isNew);
    const levels = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].filter((l) => fresh.some((i) => i.level === l));
    $('#wcount', view).textContent = fresh.length;
    if ($('#wcount2', view)) $('#wcount2', view).textContent = fresh.length;
    view.querySelectorAll('[data-fx-count]').forEach((x) => { x.textContent = fresh.length; });
    const q = (extra) => `#/practice?${new URLSearchParams({ source: id, title: source.title.slice(0, 40), ...extra })}`;
    side.innerHTML = `<button type="button" class="side-rail" title="افتح قائمة الكلمات" aria-label="افتح قائمة الكلمات"><span class="sr-arrow">›</span>${icon.list}<b class="en-inline">${fresh.length}</b><span class="sr-t">الكلمات</span></button>
      <div class="side-head sh2">
        <div class="sh-top"><b class="sh-title">الكلمات الجديدة <span class="sh-n en-inline">${shown.length}${shown.length !== fresh.length ? `/${fresh.length}` : ''}</span></b>
          <span class="u-dots u-keys sh-keys" title="ألوان الكلمات حسب الصعوبة"><i class="u-d common">سهل</i><i class="u-d medium">متوسط</i><i class="u-d rare">متقدم</i></span>
          <button type="button" class="pop-x side-close" id="sideClose" aria-label="إغلاق">✕</button></div>
        <div class="sh-tools">
          <button type="button" class="sh-tool${sidePop === 'save' ? ' open' : ''}" data-pop="save" title="حفظ">${icon.bookmark}<span>حفظ</span><i class="sh-caret">▾</i></button>
          <button type="button" class="sh-tool${sideF.level ? ' on' : ''}${sidePop === 'lv' ? ' open' : ''}" data-pop="lv" title="فلتر المستوى">${icon.sliders}<span>${sideF.level || 'فلتر'}</span></button>
          <button type="button" class="sh-tool sh-ic${sideF.q ? ' on' : ''}" data-pop="q" title="بحث" aria-label="بحث">${icon.search}</button>
        </div>
        ${sidePop === 'save' ? `<div class="sv-menu">
          <button type="button" class="sv-opt" id="saveAll" ${unsavedAll.length ? '' : 'disabled'}>${icon.bookmark}<span>حفظ الكل</span><b class="en-inline">${unsavedAll.length}</b></button>
          <button type="button" class="sv-opt${svOpen ? ' open' : ''}" data-svlevel ${unsavedAll.length ? '' : 'disabled'}>${icon.sliders}<span>حفظ مستوى معين</span><i class="sh-caret">▾</i></button>
          ${svOpen ? `<div class="sv-levels">${['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].map((l) => { const n = unsavedAll.filter((i) => i.level === l).length; return `<button type="button" class="sv-lv${svLv.has(l) ? ' on' : ''}" data-svl="${l}" ${n ? '' : 'disabled'}>${l}<small class="en-inline">${n}</small></button>`; }).join('')}<button type="button" class="btn sm primary sv-go" id="saveLevels" ${svLv.size ? '' : 'disabled'}>حفظ</button></div>` : ''}
          <button type="button" class="sv-opt${sideF.show === 'saved' ? ' on' : ''}" id="savedOnly">${icon.check}<span>المحفوظات</span><b class="en-inline">${fresh.filter((i) => i.user_state === 'saved').length}</b></button></div>` : ''}
        ${sidePop === 'lv' ? `<div class="sv-menu sv-lvmenu"><div class="sv-levels"><button type="button" class="sv-lv${sideF.level ? '' : ' on'}" data-lv="">الكل</button>${['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].map((l) => { const n = fresh.filter((i) => i.level === l).length; return `<button type="button" class="sv-lv${sideF.level === l ? ' on' : ''}" data-lv="${l}" ${n ? '' : 'disabled'}>${l}<small class="en-inline">${n}</small></button>`; }).join('')}</div></div>` : ''}
        ${sidePop === 'q' || sideF.q ? `<div class="row" style="gap:6px;margin-top:6px"><input class="input sm" id="sideQ" type="search" placeholder="ابحث…" value="${esc(sideF.q)}" style="flex:1;min-width:0"><button type="button" class="pop-x" data-clearq>✕</button></div>` : ''}
        <p class="tiny muted" id="refineNote" style="margin:4px 0 0">${source.extractor === 'dictionary' && state.config.ai.available ? '<span class="spinner"></span>' : ''}</p>
      </div>
      <div class="side-list">${shown.slice(0, sideLimit).map((it) => `
        <div class="side-item ${it.user_state === 'dismissed' ? 'dim' : ''}" data-vid="${it.vocabulary_id}" data-line="${it.line_id}">
          <div style="min-width:0"><div class="row" style="gap:6px">${usageDot(it.usage)}<b class="en u-t-${esc(it.usage || '')}">${esc(it.term)}</b>${levelChip(it.level)}</div>
            ${mem.hideAr && it.user_state === 'saved' && it.arabic ? `<button type="button" class="ar-veil" data-veil>••• المس لإظهار المعنى</button><div class="small ink-2 clamp1 hidden">${esc(it.arabic)}</div>` : `<div class="small ink-2 clamp1">${esc(it.arabic || '')}</div>`}</div>
          ${it.user_state === 'saved' ? '<span class="saved-tick" title="محفوظة">✓</span>' : `<button class="btn sm" data-save="${it.vocabulary_id}" data-occ="${it.occurrence_id}">حفظ</button>`}
        </div>`).join('') || '<p class="small muted">ما فيه كلمات هنا. غيّر الفلتر، أو اضغط أي كلمة في النص لتفهمها وتحفظها.</p>'}
        ${shown.length > sideLimit ? `<button class="btn sm ghost" id="sideMore" style="width:100%;margin-top:8px">عرض ${Math.min(150, shown.length - sideLimit)} أخرى (${shown.length - sideLimit} متبقية)</button>` : ''}</div>`;
  };
  const saveSideF = () => setPref(sideKey, JSON.stringify(sideF));
  side.addEventListener('click', (e) => {
    const pop = e.target.closest('[data-pop]');
    if (pop) { sidePop = sidePop === pop.dataset.pop ? '' : pop.dataset.pop; drawSide(); if (sidePop === 'q') $('#sideQ', view)?.focus(); return; }
    if (e.target.closest('[data-clearq]')) { sideF.q = ''; sidePop = ''; saveSideF(); drawSide(); return; }
    if (e.target.closest('#sideClose')) { if (wideScreen()) setSideMini(true); else switchTab('text'); return; }
    if (e.target.closest('.side-rail')) { setSideMini(false); return; }
    if (e.target.closest('[data-svlevel]')) { svOpen = !svOpen; drawSide(); return; }
    const svl = e.target.closest('[data-svl]');
    if (svl) { const l = svl.dataset.svl; if (svLv.has(l)) svLv.delete(l); else svLv.add(l); drawSide(); return; }
    if (e.target.closest('#savedOnly')) { sideF.show = sideF.show === 'saved' ? 'all' : 'saved'; sidePop = ''; svOpen = false; saveSideF(); drawSide(); return; }
    const sh = e.target.closest('[data-show]');
    if (sh) { sideF.show = sh.dataset.show; sidePop = ''; saveSideF(); drawSide(); return; }
    const lv = e.target.closest('[data-lv]');
    if (lv) { sideF.level = lv.dataset.lv; sideLimit = 150; sidePop = ''; saveSideF(); drawSide(); return; }
    if (e.target.closest('#sideMore')) { sideLimit += 150; drawSide(); }
  });
  side.addEventListener('input', (e) => {
    if (e.target.id !== 'sideQ') return;
    sideF.q = e.target.value;
    sideLimit = 150;
    const pos = e.target.selectionStart;
    drawSide();
    const q = $('#sideQ', view);
    q.focus();
    q.setSelectionRange(pos, pos);
  });
  side.addEventListener('change', (e) => {
    if (e.target.id !== 'sideUnsaved') return;
    sideF.unsaved = e.target.checked;
    saveSideF();
    drawSide();
  });

  const refresh = async () => {
    data = dedupeLines(await api.source(id));
    writeSourceCache(cacheKey, data);
    noteKnown?.();
    if (autoSaveAll) {
      const later = data.items.filter((it) => !it.user_state && newSet.has(it.vocabulary_id));
      if (later.length) {
        await api.saveWordsBulk(later.map((it) => ({ vocabulary_id: it.vocabulary_id, occurrence_id: it.occurrence_id }))).catch(() => {});
        data = dedupeLines(await api.source(id));
      }
    }
    timeline = buildTimeline(data.lines, syncShift);
    drawLines();
    drawSide();
    refreshStats();
  };
  if (fromCache) refresh().catch(() => {}); // the server's version, quietly, after the page is on screen
  // merge lines and words of a part of the video into what is on screen (a part may overlap what is already there)
  const mergeLines = (part) => {
    const byIdx = new Map(data.lines.map((l) => [l.idx, l]));
    for (const l of part.lines || []) byIdx.set(l.idx, l);
    const seenOcc = new Set(data.items.map((i) => i.occurrence_id));
    for (const it of part.items || []) if (!seenOcc.has(it.occurrence_id)) { seenOcc.add(it.occurrence_id); data.items.push(it); }
    const seenMark = new Set((data.marks || []).map((m) => `${m.line_id}:${m.start}:${m.vocabulary_id}`));
    data.marks = [...(data.marks || []), ...(part.marks || []).filter((m) => !seenMark.has(`${m.line_id}:${m.start}:${m.vocabulary_id}`))];
    data.lines = [...byIdx.values()].sort((a, b) => a.idx - b.idx);
    timeline = buildTimeline(data.lines, syncShift);
    drawLines();
    drawSide();
  };
  // the rest of the video, in steps, while the learner watches (the page does not wait for it)
  const loadRest = async () => {
    const total = data.source.total_lines || 0;
    let loadFails = 0;
    const firstMissing = () => {
      const have = new Set(data.lines.map((l) => l.idx));
      for (let i = 0; i < total; i += 1) if (!have.has(i)) return i;
      return -1;
    };
    while (alive) {
      const from = firstMissing();
      if (from < 0) break;
      let part;
      try { part = await api.source(id, { from, to: from + 1499 }); } catch { if (++loadFails > 5) break; await sleep(2000); continue; } // the same part again, a few times
      mergeLines(part);
    }
    if (alive && firstMissing() < 0) writeSourceCache(cacheKey, data); // the whole video is kept on this phone now
    // a part that did not arrive (a dropped request): the whole text is asked for once more
    else if (alive) refresh().catch(() => {});
  };
  const restLoaded = partial ? loadRest().catch(() => {}) : Promise.resolve();
  // the words of the rest of the video, in steps, in the background (the page is already open)
  const finishWords = async () => {
    for (let i = 0; alive && i < 400; i += 1) {
      const r = await api.wordsStep(id);
      if (r.done) break;
      await sleep(300);
    }
    if (alive) await refresh();
  };
  if (data.source.words_pending) finishWords().catch(() => {});

  await loadMastered(); // only does anything when «أخفِ الكلمات المتقنة» is on
  drawLines();
  drawSide();
  // 📚 وضع القواعد: grammar labels instead of the words (⚙ → «وضع القواعد», remembered)
  grammar = attachGrammar({
    linesEl, source, getLines: () => data.lines,
    isPlaying: () => playing, pause: () => { selfPause(); player?.pause?.(); }, play: () => player?.play?.(),
  });
  const gramToggle = $('#gramOn', view);
  const gramBtn = $('#gramBtn', view);
  // one switch in two places: the visible «قواعد» button in the top row, and the one inside ⚙
  const setGram = (on, say = false) => {
    setPref('reader.grammar', on ? '1' : '0');
    grammar.set(on);
    if (gramToggle) gramToggle.checked = on;
    if (gramBtn) { gramBtn.setAttribute('aria-pressed', String(on)); gramBtn.classList.toggle('primary', on); }
    if (say) toast(on ? '📚 وضع القواعد شغّال: فوق كل جملة قاعدتها، واضغطها تشوف الشرح' : 'وضع القواعد انطفى');
  };
  setGram(pref('reader.grammar', '0') === '1' && grammarOn()); // the whole feature is off unless switched on in the settings
  gramToggle?.addEventListener('change', (e) => setGram(e.target.checked));
  gramBtn?.addEventListener('click', () => setGram(pref('reader.grammar', '0') !== '1', true));
  // «احفظ الكل» was pressed on an earlier visit: words that arrived since are saved now
  if (autoSaveAll && data.items.some((it) => !it.user_state && newSet.has(it.vocabulary_id))) refresh().catch(() => {});

  // AI work runs in short steps (one request each) so it fits any hosting
  // time limit; every finished step is saved, and the page stops when you leave.
  const ai = () => state.config.ai.available;

  // 1) Arabic subtitles: shown side by side with the English when switched on.
  const trNote = $('#trNote', view);
  const missingAr = () => data.lines.some((l) => !l.text_ar);
  const untranslated = () => Math.max(data.source.total_lines || 0, data.lines.length) - data.lines.filter((l) => l.text_ar).length;
  let translating = false;
  const setTrNote = (html) => {
    trNote.innerHTML = html;
    $('#retryTr', view)?.addEventListener('click', ensureTranslation);
  };
  // Phrase-by-phrase alignment (English ↔ Arabic on the same row), from where the learner is.
  let aligning = false;
  const redrawLine = (line) => {
    const el = linesEl.querySelector(`.line[data-id="${line.id}"]`);
    if (!el) return;
    const wasCurrent = el.classList.contains('current');
    const para = el.dataset.para;
    const cls = ['para-now', 'para-first', 'para-last', 'past-fade'].filter((c) => el.classList.contains(c));
    el.outerHTML = lineHtml(line, visibleMarks());
    const fresh = linesEl.querySelector(`.line[data-id="${line.id}"]`);
    if (fresh) { fresh.dataset.para = para; fresh.classList.add(...cls); }
    if (wasCurrent) {
      linesEl.querySelector(`.line[data-id="${line.id}"]`)?.classList.add('current');
      currentWord = -1;
    }
  };
  async function ensureAlignment() {
    if (!showAr || aligning || !hasTimes || !state.config.ai.available || WHOLE_LINES()) return; // (tablets show whole lines: no phrase split to prepare)
    aligning = true;
    let complete = false;
    // ONE batch at a time (five at once filled the browser's connections, so every other tap — sounds, word cards, pages — waited
    // behind them), starting where the learner is so the visible lines are ready first.
    const worker = async (offset) => {
      for (let step = 0; alive && showAr && !complete && step < 90; step += 1) {
        const cur = data.lines.find((l) => l.id === currentId);
        const from = cur ? cur.idx : 0;
        let r;
        try {
          r = await api.alignStep(id, from, offset); // each worker takes a different batch
        } catch {
          return;
        }
        for (const a of r.lines || []) {
          const line = data.lines.find((l) => l.id === a.id);
          if (!line) continue;
          line.align = a.align;
          if (!line.text_ar && a.ar) line.text_ar = a.ar;
          redrawLine(line);
        }
        if (r.complete || r.ai_error) {
          complete = true;
          return;
        }
        if (!r.lines?.length) return; // nothing left for this worker
        await sleep(400); // room for what the learner is doing
      }
    };
    try {
      await worker(0);
    } finally {
      aligning = false;
    }
  }

  // one translation step for the lines from `from` on. A step that timed out, lost its connection, or came back with «the AI did not
  // answer» (busy, slow, a limit) is NOT the end of the translation: it is asked again after a pause (2.5 s, 5 s, 10 s … up to 6 tries)
  const translateOnce = async (from) => {
    let r;
    for (let t = 0; ; t++) {
      let wait = Math.min(30000, 2500 * 2 ** t);
      try {
        r = await api.translateStep(id, from);
        if (!(r.complete && r.ai_error && untranslated() > 0) || t >= 8 || !alive) break;
        if (r.retry_after_s) wait = Math.min(60000, r.retry_after_s * 1000 + 500); // the server says how long AI will be busy: wait exactly that
      } catch (err) {
        if (t >= 8 || !alive || (err.status && err.status < 500)) throw err;
      }
      await sleep(wait);
    }
    for (const { id: lineId, ar, en } of r.lines || []) {
      const line = data.lines.find((l) => l.id === lineId);
      // an Arabic video: the English becomes the text (the words to learn) and the Arabic original moves beside it
      if (en && line && !line.text_ar) { line.text = en; line.text_ar = ar; redrawLine(line); continue; }
      if (line && !line.text_ar) {
        line.text_ar = ar;
        if (!line.align) redrawLine(line);
      }
    }
    return r;
  };
  // the translation is made in THREE lanes at once, starting at the learner's place and 60 / 120 lines after it, so the first
  // minutes appear almost at once and the whole clip is ready in a third of the time (the same AI work, side by side)
  // …and it never stays stuck: whenever the learner moves to a line with untranslated lines just ahead of it, the translation starts again
  // (at most once every 15 s, and only while the learner is reading — nothing runs in the background)
  let lastTrTry = 0;
  const resumeTranslationNear = (lineId) => {
    if (!showAr || translating || document.hidden || Date.now() - lastTrTry < 15000) return;
    const at = data.lines.find((l) => l.id === lineId)?.idx;
    if (at == null || !data.lines.some((l) => l.idx >= at && l.idx <= at + 25 && !l.text_ar)) return;
    lastTrTry = Date.now();
    ensureTranslation();
  };
  const EXTRA_LANES = [60, 120, 180].slice(0, Math.max(0, (state.config?.limits?.translate_lanes ?? 3) - 1)); // «ai.translate_lanes» in the control panel
  const laneFrom = async (start) => {
    let cursor = start;
    for (let n = 0; alive && showAr && n < APP_CONFIG.maxAiSteps; n += 1) {
      const r = await translateOnce(cursor);
      if (r.complete || !r.lines?.length) return;
      cursor = Math.max(cursor, ...r.lines.map((l) => l.idx ?? cursor)) + 1; // the next step starts after what this one translated
      await sleep(APP_CONFIG.aiStepPauseMs);
    }
  };
  async function ensureTranslation() {
    if (!showAr || !missingAr() || translating) return;
    if (!state.config.ai.configured) {
      setTrNote('ترجمة المقطع بالذكاء الاصطناعي غير متاحة — نعرض المتوفر فقط.');
      return;
    }
    translating = true;
    try {
      const extra = [];
      for (let step = 0; alive && showAr && step < APP_CONFIG.maxAiSteps; step += 1) {
        setTrNote(''); // quiet: the translation is prepared silently
        // the lines at the learner's place come first (so a jump in the video is translated next)
        const here = data.lines.find((l) => l.id === currentId)?.idx ?? 0;
        const r = await translateOnce(here);
        // the other lanes join after the first step — not for an Arabic video (its steps change the text itself and must go one by one)
        if (step === 0 && !r.complete && !(r.lines || []).some((l) => l.en) && untranslated() > 45) {
          for (const off of EXTRA_LANES) extra.push(laneFrom(here + off).catch(() => {}));
        }
        if (r.complete) {
          if (r.reload && !r.ai_error) { toast('✓ تمت الترجمة للإنجليزي'); setTimeout(() => location.reload(), 600); break; } // the English words were just picked: show them
          if (r.ai_error && missingAr()) setTrNote(`ما قدرنا نترجم: ${esc(r.ai_error)} <button class="link-btn" id="retryTr">أعد المحاولة</button>`);
          else setTrNote('');
          break;
        }
        await sleep(APP_CONFIG.aiStepPauseMs);
      }
      await Promise.all(extra); // the other lanes finish their part too
    } catch {
      setTrNote('ما قدرنا نترجم الحين. <button class="link-btn" id="retryTr">أعد المحاولة</button>');
    } finally {
      translating = false;
      if (!alive) return;
      if (!missingAr()) { setTrNote(''); repairTranslation(); }
    }
  }
  // Translations made before the fix could slip to the wrong line (a whole sentence put into
  // its first fragment): such windows are translated again, line by line, and redrawn.
  // the learner touching the page: background steps wait for a quiet moment
  let lastTouch = Date.now();
  for (const ev of ['pointerdown', 'touchstart', 'keydown', 'wheel']) view.addEventListener(ev, () => { lastTouch = Date.now(); }, { passive: true });
  const idleFor = async (ms = 3500) => { while (alive && Date.now() - lastTouch < ms) await sleep(700); };
  // new words found in the background redraw the page at most every 15 s, and only while the learner is not touching it
  let lastRefresh = 0;
  let refreshTimer = 0;
  function refreshSoon() {
    if (refreshTimer) return;
    const tryNow = async () => {
      if (!alive) { refreshTimer = 0; return; }
      if (Date.now() - lastTouch < 3500) { refreshTimer = setTimeout(tryNow, 2000); return; }
      refreshTimer = 0;
      lastRefresh = Date.now();
      try { await refresh(); } catch { /* the next one */ }
    };
    refreshTimer = setTimeout(tryNow, Math.max(0, 15000 - (Date.now() - lastRefresh)));
  }
  let repairing = false;
  async function repairTranslation() {
    if (repairing || source.is_demo || !ai()) return;
    repairing = true;
    let fixed = 0;
    try {
      for (let i = 0; alive && i < 40; i++) {
        const r = await api.repairTranslation(id);
        fixed += r.fixed || 0;
        if (r.fixed) setTrNote(''); // quiet
        if (!r.more) break;
      }
    } catch { /* try again next time */ }
    repairing = false;
    if (!alive) return;
    setTrNote('');
    if (fixed) { await refresh(); ensureAlignment(); }
  }
  // 🌐 «ترجمة أدق»: translate this video again with the newer rules (once, then saved)
  $('#retrBtn', view)?.addEventListener('click', async () => {
    toggleSet(false);
    try {
      await api.retranslate(id);
      setTrNote(''); // quiet
      repairing = false;
      await repairTranslation();
      toast('تمت الترجمة الأدق ✓');
    } catch (err) { toast(err.message); }
  });

  // 2) Smarter word choice: AI reads the transcript in chunks and adds the
  //    useful words / expressions with their meaning in context.
  // ⚡ the rest of the words found in the site index arrive in short steps (started by the background lanes below)
  const indexRest = async () => {
    if (source.is_demo) return;
    try {
      for (let i = 0; alive && i < 40; i++) {
        const r = await api.indexStep(id);
        if (r.added) refreshSoon();
        if (!r.more) break;
      }
    } catch { /* the first words are already there */ }
  };
  let refining = false;
  async function refineWords() {
    if (source.is_demo || source.extractor === 'ai' || !ai()) return;
    const note = () => $('#refineNote', view);
    refining = true;
    try {
      for (let step = 0; alive && step < APP_CONFIG.maxAiSteps; step += 1) {
        const r = await api.refineStep(id);
        if (!alive) return;
        if (r.added) refreshSoon();
        const n = note();
        if (r.done) {
          if (n) n.innerHTML = r.ai_error ? `${esc(r.ai_error)}` : '';
          if (!source.is_demo) simplifyWords(); // the AI's words too, in their simplest form
          if (!r.ai_error) source.extractor = 'ai';
          refining = false;
          drawSide();
          break;
        }
        if (n) n.innerHTML = `<span class="spinner"></span> نجمع كلمات أكثر… ${Math.round((100 * r.cursor) / Math.max(1, r.total))}%`;
        await sleep(APP_CONFIG.aiStepPauseMs);
      }
    } catch {
      refining = false;
      /* the dictionary words stay; nothing lost */
    }
  }
  // ⚡ BACKGROUND WORK, two lanes (it used to be five AI loops started at once, fighting over the connections and slowing the
  // text, the seeking and the page). Nothing starts before the text is on screen, and every step waits while the learner is touching.
  (async () => {
    const lane = async (steps) => {
      for (const step of steps) {
        if (!alive) return;
        await idleFor();
        try { await step(); } catch { /* the next step still runs */ }
      }
    };
    await Promise.all([
      // the translation starts the moment the first part of the text is on screen, and does not wait for the learner to stop touching the page
      (async () => {
        try {
          await ensureTranslation(); await restLoaded; await ensureTranslation(); // twice: the part on screen first, then what arrived after it
          // lines still without Arabic (the AI was busy for a while): another round, up to 3 times, a little later
          for (let k = 0; k < 3 && alive && showAr && untranslated() > 0; k += 1) { await sleep(20000); await ensureTranslation(); }
        } catch { /* the notes inside say what happened */ }
        await lane([() => ensureAlignment(), () => { if (!missingAr()) return repairTranslation(); return undefined; }]);
      })(),
      (async () => {
        await restLoaded;
        await sleep(2500);
        await lane([() => indexRest(), () => refineWords()]);
      })(),
    ]);
  })();
  // 🎯 Today's goal (target from the learner's settings; the count is the words gone through).
  // the goal the learner chose (words that went by / minutes watched / answers) — reached here
  const onGoal = (e) => {
    closeWordPanel();
    selfPause(); player?.pause?.();
    celebrateGoal(e.detail, `#/practice?${new URLSearchParams({ source: id, title: source.title.slice(0, 40), mode: 'cards' })}`);
  };
  window.addEventListener('lexitube:goal-reached', onGoal);
  // ⏱ minutes watched (counted on this device only, while the video really plays)
  let watchAt = Date.now();
  const watchTimer = isVideo ? setInterval(() => {
    const now = Date.now();
    if (playing && document.visibilityState === 'visible') noteWatched(); // a playing video is activity (counted with taps and scrolls)
    watchAt = now;
  }, 5000) : 0;
  // Every word of the built-in dictionary used in this video (once per video, no AI).
  // Then every suggested word moves to its simplest form, a few seconds per call.
  let simplifying = null;
  const simplifyWords = () => {
    simplifying ??= (async () => {
      let changed = 0;
      for (let i = 0; alive && i < 25; i++) {
        const r = await api.dictionaryWords(id);
        changed += (r.added || 0) + (r.simplified || 0);
        if (!r.more) break;
      }
      if (alive && changed) await refresh();
    })().catch(() => {}).finally(() => { simplifying = null; });
    return simplifying;
  };
  if ((!String(source.dict_words_at || '').startsWith('v2:') || !source.simplified) && !source.is_demo) simplifyWords();
  // words of this video that never had their level checked get it now — once, then saved for good
  (async () => {
    if (source.is_demo || !ai()) return;
    let changed = 0;
    try {
      for (let i = 0; alive && i < 12; i++) {
        const r = await api.ensureLevels(id);
        changed += r.levelled || 0;
        if (!r.more) break;
      }
    } catch { /* next time */ }
    if (alive && changed) await refresh();
  })();
  // the meanings of this video's words are checked once by the careful meaning check (the general senses and the meaning in
  // their sentence), so what is shown and asked in the games is right; corrections are shown at once
  (async () => {
    if (source.is_demo || !ai()) return;
    await restLoaded;
    let fixed = 0;
    try {
      for (let i = 0; alive && i < 20; i++) {
        await idleFor(1500);
        const r = await api.ensureMeanings(id);
        fixed += r.fixed || 0;
        if (!r.more) break;
      }
    } catch { /* next time */ }
    if (alive && fixed) await refresh();
  })();

  // Player + sync.
  const startAt = params.t ? Number(params.t) : null;
  // Continue where the learner stopped last time (unless a link asks for a moment).
  // the place is also kept in this browser (free: nothing is sent), so a dropped connection or a closed tab does not lose it
  const saved = Math.max(Number(source.progress_seconds) || 0, localPlace(id));
  const resumeAt = isVideo && hasTimes && startAt == null && !params.line && saved > 5
    && (!source.duration_seconds || saved < source.duration_seconds - 10) ? saved : null;
  // the place to resume (maybe saved on another device) has no text on screen yet: that part is fetched now, ahead of the rest
  if (resumeAt && partial && !data.lines.some((l) => Math.abs((Number(l.start_seconds) || 0) - resumeAt) < 40)) api.source(id, { at: resumeAt }).then((part) => { if (alive) mergeLines(part); }).catch(() => {});
  if (isVideo) {
    const box = $('#player', view);
    if (source.is_demo) {
      player = demoPlayer(box.parentElement, source.duration_seconds || 600);
      setTimeout(showVidPos, 0);
      player.setRate(rate);
      if (resumeAt != null) player.seek(resumeAt, { play: false });
    } else {
      box.parentElement.innerHTML = '<div id="player"></div>';
      window.__ytMuted = false; // a new video
      youtubePlayer($('#player', view), source.youtube_id, startAt ?? resumeAt, (isPlaying) => setPlaying(isPlaying)).then((p) => {
        player = p;
        player.setRate?.(rate);
        showVidPos();
      }).catch(() => {
        $('.player-box', view).innerHTML = `<div class="alert info">ما قدرنا نحمّل مشغّل يوتيوب. يمكنك القراءة هنا، أو <a href="https://www.youtube.com/watch?v=${esc(source.youtube_id)}" target="_blank" rel="noopener">فتح الفيديو في يوتيوب</a>.</div>`;
      });
    }
  }

  // The spoken block stays near the top and still while the yellow phrase moves down
  // through it; only when the block ends does the text glide up one step. The block
  // just finished stays above it, faded, then scrolls away.
  // 🧈 tablets: the line being said stays at the same height (about a third from the top) and the text glides up under it, a little with every
  // line — one eased movement (no jump, no half line dropping), stopped at once when the learner touches the text.
  let glideRaf = 0;
  const stopGlide = () => { if (glideRaf) { cancelAnimationFrame(glideRaf); glideRaf = 0; } };
  ['touchstart', 'wheel', 'pointerdown'].forEach((ev) => linesEl.addEventListener(ev, stopGlide, { passive: true }));
  const glideLine = (el, force = false) => {
    if (!el || isPanelOpen() || (!force && Date.now() < userScrollUntil)) return;
    const box = linesEl.getBoundingClientRect();
    const h = linesEl.clientHeight;
    const delta = (el.getBoundingClientRect().top - box.top) - h * 0.3;
    if (Math.abs(delta) < 6) return;
    const from = linesEl.scrollTop;
    const to = Math.max(0, Math.min(from + delta, linesEl.scrollHeight - h));
    stopGlide();
    linesEl.style.scrollBehavior = 'auto'; // the box's own «smooth» would fight these steps
    if (force || Math.abs(to - from) < 1) { linesEl.scrollTop = to; return; }
    const dur = Math.min(900, 380 + Math.abs(to - from) * 0.6);
    const t0 = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - t0) / dur);
      linesEl.scrollTop = from + (to - from) * (k < 0.5 ? 4 * k * k * k : 1 - ((-2 * k + 2) ** 3) / 2); // ease in-out
      glideRaf = k < 1 ? requestAnimationFrame(step) : 0;
    };
    glideRaf = requestAnimationFrame(step);
  };
  const bringIntoView = (el, force = false) => {
    if (!el || isPanelOpen() || (!force && Date.now() < userScrollUntil)) return;
    // Position inside the transcript box, measured on screen (independent of offsetParent).
    const box = linesEl.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const top = r.top - box.top + linesEl.scrollTop;
    const view0 = linesEl.scrollTop;
    const h = linesEl.clientHeight;
    const prev = el.previousElementSibling?.classList.contains('line') ? el.previousElementSibling : null; // last line of the paragraph before
    const prevH = prev ? Math.min(prev.getBoundingClientRect().height, h * 0.22) : 0;
    const target = Math.max(0, Math.min(top - prevH - 6, linesEl.scrollHeight - h));
    if (Math.abs(target - view0) > 3) linesEl.scrollTo({ top: target, behavior: force ? 'auto' : 'smooth' });
  };
  const setCurrent = (lineId, { scroll = follow, force = false } = {}) => {
    if (lineId === currentId) return;
    linesEl.querySelectorAll('.c-now, .c-said').forEach((c) => c.classList.remove('c-now', 'c-said'));
    const was = linesEl.querySelector('.line.current');
    was?.classList.remove('current');
    linesEl.querySelectorAll('.w-now, .w-said').forEach((w) => w.classList.remove('w-now', 'w-said'));
    currentId = lineId;
    currentWord = -1;
    resumeTranslationNear(lineId);
    grammar?.near(lineId);
    const el = lineId != null && linesEl.querySelector(`.line[data-id="${lineId}"]`);
    if (!el) return;
    el.classList.add('current');
    if (was && was !== el && playing) wordsPassed(was);
    // a new paragraph: the green moves on, the one just said fades above it, the text glides up
    if (el.dataset.para !== currentPara || force) {
      const jump = currentPara == null || Math.abs(Number(el.dataset.para) - Number(currentPara)) !== 1;
      currentPara = el.dataset.para;
      const first = showPara(currentPara, !jump);
      if (scroll && !WHOLE_LINES()) bringIntoView(first || el, force);
    }
    if (scroll && WHOLE_LINES()) glideLine(el, force);
  };
  const setWord = (wi) => {
    if (wi === currentWord) return;
    currentWord = wi;
    const el = currentId != null && linesEl.querySelector(`.line[data-id="${currentId}"]`);
    if (!el) return;
    el.querySelectorAll('.w-now, .w-said').forEach((w) => w.classList.remove('w-now', 'w-said'));
    // Phrase rows: the phrase being spoken lights up in English and Arabic together.
    el.querySelectorAll('.chunk').forEach((c) => {
      const w0 = Number(c.dataset.w0);
      const w1 = Number(c.dataset.w1);
      const on = wi >= 0 && wi >= w0 && wi <= w1;
      c.classList.toggle('c-now', on);
      c.classList.toggle('c-said', wi >= 0 && w1 >= 0 && w1 < wi);
    });

    // Arabic follows the same progress through the sentence (word order differs, so it is proportional).
    const ar = el.querySelectorAll('.aw');
    if (ar.length) {
      const total = el.querySelectorAll('[data-wi]').length || 1;
      const upto = wi < 0 ? -1 : Math.min(ar.length - 1, Math.floor(((wi + 0.5) / total) * ar.length));
      ar.forEach((a, k) => {
        a.classList.toggle('w-said', k < upto);
        a.classList.toggle('w-now', k === upto);
      });
    }
    if (wi < 0) return;
    el.querySelectorAll('[data-wi]').forEach((w) => {
      const k = Number(w.dataset.wi);
      if (k < wi) w.classList.add('w-said');
      else if (k === wi) w.classList.add('w-now');
    });
  };
  const lineAt = (t) => {
    const i = positionAt(timeline, t).line;
    return i >= 0 ? timeline[i] : null;
  };
  // One sync step from the real player time.
  let lastT = null;
  let steady = null; // last shown position (keeps the highlight moving forward)
  let resumeAfterWord = false;
  // Playback modes: a short pause after each sentence, or "repeat after me"
  // (a silence as long as the sentence, so the learner can say it, then it continues).
  let playMode = pref('reader.mode', 'normal');
  let loopId = null; // the sentence being repeated
  let gapMs = Math.max(200, Math.min(3000, Number(pref('reader.gapMs', '1000')) || 1000));
  let gapTimer = 0;
  let gapTick = 0;
  let gapDoneFor = null;
  let held = false; // the learner stopped the video: no automatic restart
  let prevEntry = null;
  const modeNote = (t) => { const n = $('#modeNote', view); if (n) n.textContent = t; };
  // 🎤 «ردّد معي»: the mic listens during the pause — once you have said the line (voice, then a
  // short silence) the video goes on. The mic is open only during the pause (phones keep the
  // video's sound normal the rest of the time). No mic → a pause the length of the line.
  const sayNote = document.createElement('div');
  sayNote.className = 'say-note';
  ($('.player-box', view) || $('#vidPin', view) || view).appendChild(sayNote);
  const showSay = (t) => { sayNote.textContent = t; sayNote.classList.toggle('on', !!t); };
  const stopMic = () => showSay('');
  const UNLOCK_EVENTS = ['touchend', 'click', 'keydown']; // a touch anywhere continues the video if the browser refused to (see resumeVideo)
  const cancelGap = () => {
    const was = Boolean(gapTimer);
    stopMic();
    clearTimeout(gapTimer);
    clearInterval(gapTick);
    gapTimer = 0;
    gapTick = 0;
    modeNote('');
    showPlayBtn?.();
    return was;
  };
  // «ردّد ورائي» waits for the end of the whole green paragraph (a complete idea, ~3 lines).
  const paraOf = (entry) => {
    const el = entry && linesEl.querySelector(`.line[data-id="${entry.id}"]`);
    if (!el) return { last: true, start: entry?.start ?? 0 };
    const next = el.nextElementSibling;
    const last = !next?.classList.contains('line') || next.dataset.para !== el.dataset.para;
    const first = linesEl.querySelector(`.line[data-para="${el.dataset.para}"]`);
    const firstEntry = first && timeline.find((x) => String(x.id) === first.dataset.id);
    return { last, start: firstEntry ? firstEntry.start : entry.start };
  };
  const pauseHere = (entry) => paraOf(entry).last; // ردّد معي: the whole green paragraph (~3 lines) plays through, then it waits
  // Continue the video after a pause and CHECK that it really went on (iPhone may refuse a start without a touch):
  // two quiet retries, then a clear «المس الشاشة للمتابعة» — a touch anywhere continues it.
  let resumeNote = null;
  const hideResumeNote = () => { resumeNote?.classList.add('hidden'); };
  let resumeTouch = null;
  const clearResumeTouch = () => { if (resumeTouch) { UNLOCK_EVENTS.forEach((ev) => document.removeEventListener(ev, resumeTouch, true)); resumeTouch = null; } hideResumeNote(); };
  function resumeVideo(tries = 0) {
    if (!alive || !player || held) return;
    if (isPanelOpen()) return; // closing the word panel continues it
    player.play();
    setTimeout(() => {
      if (!alive || held || !player) return;
      if (player.playing?.() || player.buffering?.()) { clearResumeTouch(); return; }
      if (tries < 2) { resumeVideo(tries + 1); return; }
      if (resumeTouch) return;
      if (!resumeNote) {
        resumeNote = document.createElement('button');
        resumeNote.type = 'button';
        resumeNote.className = 'sound-note';
        resumeNote.textContent = '▶ المس الشاشة للمتابعة';
        ($('.player-box', view) || $('#vidPin', view) || view).appendChild(resumeNote);
      }
      resumeNote.classList.remove('hidden');
      resumeTouch = () => { clearResumeTouch(); held = false; player?.play?.(); };
      UNLOCK_EVENTS.forEach((ev) => document.addEventListener(ev, resumeTouch, true));
    }, 800);
  }
  function startGap(entry) {
    gapDoneFor = entry.id;
    if (held) return;
    const ms = playMode === 'shadow'
      ? Math.min(25000, Math.max(1500, ((entry.end - paraOf(entry).start) * 1000) / (rate || 1) + 800))
      : gapMs;
    selfPause(); player.pause();
    if (playMode === 'shadow') {
      // «ردّد معي»: the video waits as long as this sentence takes to say (at the current speed), then goes on — no microphone
      const lineSecs = Math.max(0.5, (speechEnd(entry) - paraOf(entry).start) / (rate || 1)); // as long as the whole green paragraph takes to say
      const wait = Math.min(20000, Math.max(1200, lineSecs * 1000 + 300));
      const until = Date.now() + wait;
      const tickNote = () => showSay(`🗣 ردّد الجملة… ${Math.max(0, Math.ceil((until - Date.now()) / 1000))}`);
      tickNote();
      gapTick = setInterval(tickNote, 250);
      gapTimer = setTimeout(() => { cancelGap(); resumeVideo(); }, wait);
      showPlayBtn();
      return;
    }
    const until = Date.now() + ms;
    const show = () => {
      const left = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      modeNote(playMode === 'shadow' ? `🗣 ردّد الفقرة الحين… ${left}` : '⏸ …');
    };
    show();
    gapTick = setInterval(show, 250);
    showPlayBtn();
    gapTimer = setTimeout(() => {
      cancelGap();
      if (alive && !isPanelOpen() && !held) player.play();
    }, ms);
  }
  const secs = () => `${gapMs >= 1000 ? gapMs / 1000 : (gapMs / 1000).toFixed(1)}ث`;
  const showMode = () => {
    const labels = { normal: '▶ تشغيل', gap: `⏸ توقف ${secs()}`, shadow: '🗣 ردّد ورائي' };
    const v = $('#modeVal', view);
    if (v) v.textContent = labels[playMode] || labels.normal;
    const on = $('#gapOn', view);
    if (on) on.checked = playMode === 'gap';
    view.querySelectorAll('#gapChips [data-gap]').forEach((b) => b.classList.toggle('active', playMode === 'gap' && Number(b.dataset.gap) === gapMs));
    view.querySelectorAll('#mode [data-mode]').forEach((b) => b.classList.toggle('active', b.dataset.mode === playMode));
    $('#modeBtn', view)?.classList.toggle('primary', playMode !== 'normal');
    $('#modeOff', view)?.classList.toggle('hidden', playMode === 'normal');
    $('#shadowBtn', view)?.classList.toggle('primary', playMode === 'shadow');
    $('#shadowBtn', view)?.setAttribute('aria-pressed', String(playMode === 'shadow'));
    if (typeof drawSw === 'function') drawSw();
  };
  const setMode = (m) => {
    playMode = m;
    setPref('reader.mode', playMode);
    gapDoneFor = null;
    if (cancelGap() && alive && !held) player?.play?.();
    showMode();
  };
  $('#shadowBtn', view)?.addEventListener('click', () => {
    setMode(playMode === 'shadow' ? 'normal' : 'shadow');
    toast(playMode === 'shadow' ? '🗣 ردّد معي: يقف بعد كل فقرة (التظليل الأخضر كامل) بقدر ما تحتاج لنطقها، وبعدها يكمّل' : 'رجع التشغيل عادي');
  });
  const modeMenu = $('#mode .speed-menu', view);
  const toggleMode = (open) => {
    modeMenu?.classList.toggle('hidden', !open);
    $('#modeBtn', view)?.setAttribute('aria-expanded', String(open));
  };
  const closeMode = (e) => { if (!e.target.closest?.('#mode')) toggleMode(false); };
  document.addEventListener('click', closeMode);
  $('#mode', view)?.addEventListener('click', (e) => {
    if (e.target.closest('#modeBtn')) { toggleMode(modeMenu.classList.contains('hidden')); return; }
    if (e.target.closest('#modeOff')) { setMode('normal'); return; }
    const chip = e.target.closest('[data-gap]');
    if (chip) {
      gapMs = Number(chip.dataset.gap);
      setPref('reader.gapMs', String(gapMs));
      setMode('gap');
      return;
    }
    const b = e.target.closest('[data-mode]');
    if (!b) return;
    toggleMode(false);
    setMode(playMode === b.dataset.mode ? 'normal' : b.dataset.mode);
  });
  $('#gapOn', view)?.addEventListener('change', (e) => setMode(e.target.checked ? 'gap' : 'normal'));
  showMode();

  // 🔁 Each green paragraph is played twice, then the video goes on.
  let repeatPara = pref('reader.repeatPara', '0') === '1';
  let repeatedPara = null;
  const showLoop = () => {
    for (const b of [$('#loopBtn', view), $('#againBtn', view)]) {
      if (!b) continue;
      b.classList.toggle('primary', repeatPara);
      b.setAttribute('aria-pressed', String(repeatPara));
    }
    if (typeof drawSw === 'function') drawSw();
  };
  const toggleLoop = () => {
    repeatPara = !repeatPara;
    repeatedPara = null;
    setPref('reader.repeatPara', repeatPara ? '1' : '0');
    showLoop();
    toast(repeatPara ? '🔁 كل جملة تُعاد مرتين تلقائيًا' : 'الإعادة متوقفة');
  };
  showLoop();
  $('#loopBtn', view)?.addEventListener('click', toggleLoop);
  // ⚙ «بعد كل جملة»: one choice — normal · a pause of N seconds · a pause as long as the sentence (to repeat it) · each sentence twice
  const amNow = () => (repeatPara && playMode === 'normal' ? 'twice' : playMode);
  const drawAm = () => {
    const cur = amNow();
    view.querySelectorAll('[data-am]').forEach((b) => b.classList.toggle('active', b.dataset.am === cur));
    $('#amList', view)?.classList.toggle('am-gap-on', cur === 'gap');
  };
  const setRepeat = (v) => { repeatPara = v; repeatedPara = null; setPref('reader.repeatPara', v ? '1' : '0'); showLoop(); };
  $('#amList', view)?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-am]');
    if (!b) { setTimeout(drawAm, 0); return; }
    const m = b.dataset.am;
    setRepeat(m === 'twice');
    setMode(m === 'twice' ? 'normal' : m);
    drawAm();
  });
  view.addEventListener('click', (e) => { if (e.target.closest('#shadowBtn, #againBtn')) setTimeout(drawAm, 0); });
  // ⚙ two plain switches: «قف بعد كل فقرة للترديد» and «تكرار الجملة»
  function drawSw() {
    try {
      const a = $('#swShadow', view); if (a) a.checked = playMode === 'shadow';
      const b = $('#swRepeat', view); if (b) b.checked = repeatPara;
    } catch { /* not ready yet */ }
  }
  $('#swShadow', view)?.addEventListener('change', (e) => { setMode(e.target.checked ? 'shadow' : 'normal'); drawSw(); });
  $('#swRepeat', view)?.addEventListener('change', (e) => { setRepeat(e.target.checked); drawSw(); });
  drawSw();
  drawAm();
  $('#againBtn', view)?.addEventListener('click', toggleLoop);
  $('#tourR', view)?.addEventListener('click', () => { toggleSet(false); startTour('reader'); });
  // back = where the learner came from (today, words…), not always «أضف»
  $('#backLink', view)?.addEventListener('click', (e) => { if (window.__navCount > 1) { e.preventDefault(); window.history.back(); } });
  $('#colorKey', view)?.addEventListener('click', () => {
    toggleSet(false);
    popNote(`<div class="lt-title">🎨 مفتاح الألوان</div><div class="ck">
      <div><span class="mark s-suggested u-common">كلمة</span> جديدة وشائعة — تستاهل تحفظها</div>
      <div><span class="mark s-suggested u-medium">كلمة</span> جديدة وأقل شيوع</div>
      <div><span class="mark s-suggested u-rare">كلمة</span> جديدة ونادرة</div>
      <div><span class="mark s-saved s-newhere">كلمة</span> جديدة من هذا المقطع وحفظتها — تبقى تيفاني</div>
      <div><span class="mark s-saved">كلمة</span> كانت في كلماتك قبل هذا المقطع</div>
      <div><span class="ck-line"></span> السطر اللي ينقال الحين</div></div>`, { cls: 'lt-contrast' });
  });
  // ↺ every look/behaviour setting back to the original (they are shared by ALL videos);
  // the learner's data — which words were new in each video, «احفظ الكل» — is kept
  const resetAll = () => {
    if (!confirm('ترجع كل إعدادات المقاطع للأصل؟ (كلماتك ما تتأثر)')) return;
    try { Object.keys(localStorage).filter((k) => k.startsWith('reader.') && !/^reader\.(saveall|new|new2|newhere)\./.test(k)).forEach((k) => localStorage.removeItem(k)); } catch { /* ignore */ }
    toast('رجعت كل الإعدادات للأصل ✓');
    setTimeout(() => location.reload(), 700);
  };
  $('#resetR', view)?.addEventListener('click', resetAll);
  $('#resetAll', view)?.addEventListener('click', resetAll);
  // a new account: every icon is explained with «التالي», then the clip's settings page is opened and explained too
  if (onboardingStep() === 'tour') {
    setTimeout(() => startTour('reader', { onDone: () => { setOnboardingStep('clipset'); location.hash = `#/clip-settings/${id}?v=${isVideo ? 1 : 0}&t=${hasTimes ? 1 : 0}`; } }), 1300);
  } else maybeTour('reader');

  // 🙈 Hide the Arabic until it is touched (try to understand first)
  let hideAr = false; // the «أخفه» button was removed (the «عربي» switch hides the Arabic)
  setPref('reader.hideAr', '0');
  const showHideAr = () => {
    linesEl.classList.toggle('ar-hidden', hideAr);
    linesEl.querySelectorAll('.ar-shown').forEach((x) => x.classList.remove('ar-shown'));
    const b = $('#hideArBtn', view);
    b?.classList.toggle('primary', hideAr);
    b?.setAttribute('aria-pressed', String(hideAr));
  };
  const toggleHideAr = () => {
    hideAr = !hideAr;
    setPref('reader.hideAr', hideAr ? '1' : '0');
    showHideAr();
  };
  $('#hideArBtn', view)?.addEventListener('click', toggleHideAr);
  showHideAr();
  linesEl.addEventListener('click', (e) => {
    if (!hideAr) return;
    const ar = e.target.closest('.c-ar, .line-ar');
    if (ar && !ar.classList.contains('ar-shown')) {
      ar.classList.add('ar-shown');
      e.stopPropagation();
    }
  }, true);

  // ⌨️ Keyboard: space, ← →, R, L, A
  const stepLine = (dir) => {
    const i = timeline.findIndex((x) => x.id === currentId);
    const next = timeline[Math.max(0, Math.min(timeline.length - 1, (i < 0 ? 0 : i) + dir))];
    if (!next || !player) return;
    if (loopId != null) { loopId = next.id; showLoop(); }
    player.seek(Math.max(0, next.start - 0.05));
    lastT = null;
    tick();
  };
  // ⏯ A stop that always holds: it also ends a «ردّد ورائي» pause, and nothing restarts
  // the video by itself until it is pressed again.
  function showPlayBtn() {
    const b = $('#playBtn', view);
    if (!b) return;
    const on = (playing || Boolean(gapTimer)) && !held;
    b.innerHTML = on ? icon.pause : icon.play;
    b.classList.toggle('primary', on);
    const tb = document.querySelector('.thumb-bar .tb-play');
    if (tb) tb.innerHTML = on ? icon.pause : icon.play;
  }
  function togglePlay() {
    if (!player) return;
    if ((player.playing?.() || gapTimer) && !held) {
      held = true;
      cancelGap();
      selfPause(); player.pause();
    } else {
      held = false;
      cancelGap();
      player.play();
    }
    showPlayBtn();
  }
  $('#playBtn', view)?.addEventListener('click', togglePlay);
  // 👍 phones: the main controls under the thumb (previous · play · again · next)
  let thumbBar = null;
  if (isVideo && hasTimes && window.matchMedia?.('(pointer: coarse) and (max-width: 760px)').matches) {
    thumbBar = document.createElement('div');
    thumbBar.className = 'thumb-bar';
    thumbBar.innerHTML = `<button type="button" data-tb="prev" aria-label="الجملة السابقة">${icon.next}</button><button type="button" data-tb="play" class="tb-play" aria-label="تشغيل أو إيقاف">${icon.play}</button><button type="button" data-tb="again" aria-label="أعد الجملة">↻</button><button type="button" data-tb="next" aria-label="الجملة التالية">${icon.prev}</button>`;
    document.body.appendChild(thumbBar);
    document.body.classList.add('has-thumb-bar');
    thumbBar.addEventListener('click', (e) => {
      const k = e.target.closest('[data-tb]')?.dataset.tb;
      if (k === 'play') togglePlay(); else if (k === 'again') againLine(); else if (k === 'prev') stepLine(-1); else if (k === 'next') stepLine(1);
    });
  }
  // 🔁 one press: the current sentence again (and the video plays even if it was stopped)
  function againLine() {
    const cur = timeline.find((x) => x.id === currentId) || timeline[0];
    if (!cur || !player) return;
    player.seek(Math.max(0, cur.start - 0.05));
    lastT = null;
    held = false;
    cancelGap();
    player.play();
    showPlayBtn();
  }

  const onKey = (e) => {
    if (e.target.closest?.('input, textarea, select, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey || isPanelOpen()) return;
    const k = e.key.toLowerCase();
    if (k === ' ' && player) {
      e.preventDefault();
      togglePlay();
    } else if (e.key === 'ArrowRight') { e.preventDefault(); stepLine(-1); } // RTL page: → goes back
    else if (e.key === 'ArrowLeft') { e.preventDefault(); stepLine(1); }
    else if (k === 'r') againLine(); else if (k === 'l') toggleLoop();
    else if (k === 'a') toggleHideAr();
  };
  document.addEventListener('keydown', onKey);
  // ⏱ the time strip is a seek bar: touch it and drag forward / back (RTL: it fills from the right)
  (() => {
    const strip = $('#timeStrip', view);
    const bar = strip?.querySelector('.ts-bar');
    if (!bar) return;
    let dragAt = null;
    const durOf = () => player?.duration?.() || Number(source.duration_seconds) || 0;
    const at = (x) => { const r = bar.getBoundingClientRect(); return Math.max(0, Math.min(1, (r.right - x) / r.width)); };
    const show = (ratio) => { const d = durOf(); $('#tsFill', view).style.width = `${ratio * 100}%`; $('#tsNow', view).textContent = fmtTime(ratio * d); };
    bar.addEventListener('pointerdown', (e) => {
      if (!durOf()) return;
      e.preventDefault();
      bar.setPointerCapture?.(e.pointerId);
      strip.classList.add('drag');
      dragAt = at(e.clientX); show(dragAt);
    });
    bar.addEventListener('pointermove', (e) => { if (dragAt == null) return; dragAt = at(e.clientX); show(dragAt); });
    const end = () => {
      if (dragAt == null) return;
      const t = dragAt * durOf();
      dragAt = null;
      strip.classList.remove('drag');
      if (!player?.seek) return;
      const go = () => {
        player.seek(t); lastT = null; tick();
        // the text jumps to the new place (the list keeps its old scroll otherwise)
        const near = data.lines.filter((l) => (Number(l.start_seconds) || 0) <= t + 0.5).pop();
        const el = near && linesEl.querySelector(`.line[data-id="${near.id}"]`);
        if (el) requestAnimationFrame(() => el.scrollIntoView({ block: 'center', behavior: 'auto' }));
      };
      // a place whose lines are not on screen yet: they are fetched first, so the text follows the video
      const covered = data.lines.some((l) => Math.abs((Number(l.start_seconds) || 0) - t) < 40);
      if (covered) go();
      else api.source(id, { at: t }).then((part) => { mergeLines(part); go(); }).catch(go);
    };
    bar.addEventListener('pointerup', end);
    bar.addEventListener('pointercancel', end);
  })();
  const tick = () => {
    if (!player || !timeline.length) return;
    let t = player.time();
    const strip = $('#timeStrip', view);
    if (strip && !strip.classList.contains('hidden') && !strip.classList.contains('drag')) {
      const d = player.duration?.() || Number(source.duration_seconds) || 0;
      $('#tsNow', view).textContent = fmtTime(t);
      $('#tsDur', view).textContent = d ? fmtTime(d) : '';
      $('#tsFill', view).style.width = d ? `${Math.min(100, (100 * t) / d)}%` : '0%';
    }
    // 🔁 Repeat one sentence: back to its start each time it ends.
    if (loopId != null && playing) {
      const e = timeline.find((x) => x.id === loopId);
      if (e && (t >= e.end - 0.12 || t < e.start - 1.5)) {
        player.seek(Math.max(0, e.start - 0.05));
        lastT = null;
        t = Math.max(0, e.start - 0.05);
      }
    }
    // A jump (seek on the YouTube bar, or a click here) brings the transcript along at once.
    const jumped = lastT !== null && Math.abs(t - lastT) > 2;
    lastT = t;
    const pos = steadyPosition(timeline, t, jumped ? null : steady, { playing });
    steady = pos;
    const entry = pos.line >= 0 ? timeline[pos.line] : null;
    setCurrent(entry ? entry.id : null, { force: jumped });
    setWord(pos.word);
    if (jumped) gapDoneFor = null; // after a seek, pause again at the end of the sentence reached
    // back to an earlier part (or the whole clip played again): the 10-word lists start over
    if (t > maxT) maxT = t; else if (t < maxT - 40) { shown.clear(); passed.clear(); previewSet.clear(); previewDone = false; maxT = t; }
    // 🔁 the end of a green paragraph heard once: back to its start for a second time
    if (repeatPara && playing && entry && !gapTimer) {
      const back = (e) => {
        const key = linesEl.querySelector(`.line[data-id="${e.id}"]`)?.dataset.para;
        if (key == null || repeatedPara === key || !paraOf(e).last) return false;
        repeatedPara = key;
        player.seek(Math.max(0, paraOf(e).start - 0.05));
        lastT = null;
        prevEntry = null;
        return true;
      };
      if (t >= entry.end - 0.25 && back(entry)) return;
      if (!jumped && prevEntry && prevEntry.id !== entry.id && t - entry.start < 1 && back(prevEntry)) return;
    }
    if (playMode !== 'normal' && loopId == null && (playing || player.buffering?.()) && entry && !gapTimer) {
      const lead = 0.3 + 0.12 * (rate || 1); // the pause takes a moment to reach the player
      if (gapDoneFor !== entry.id && t >= speechEnd(entry) - lead && pauseHere(entry)) {
        startGap(entry);
        // the player kept going a little: put it back at the end of this sentence so the next one does not start
        setTimeout(() => { if (alive && gapTimer && player && player.time() > entry.end + 0.15) { player.seek(Math.max(0, entry.end - 0.05), { play: false }); lastT = null; } }, 450);
      } else if (!jumped && prevEntry && prevEntry.id !== entry.id && gapDoneFor !== prevEntry.id && pauseHere(prevEntry) && entry.start >= prevEntry.end - 0.3 && t - entry.start < 2.5) {
        // The clock stepped past the end of the last sentence: go back to its end and pause there.
        player.seek(Math.max(0, entry.start - 0.05), { play: false });
        lastT = null;
        startGap(prevEntry);
      }
    }
    prevEntry = entry;
  };
  const loop = () => {
    tick();
    frame = playing ? requestAnimationFrame(loop) : 0;
  };
  // 💾 this browser's own copy of the place: written every 10 s while playing (no server call), and on pause / hide / leave
  const posKey = `lt.pos.${id}`;
  let posTimer = 0;
  const writeLocalPos = () => {
    try {
      const t = player?.time?.();
      if (isVideo && Number.isFinite(t) && t > 3) localStorage.setItem(posKey, JSON.stringify({ t: Math.round(t), at: Date.now() }));
    } catch { /* storage off or full: the server copy still works */ }
  };
  let srvPosTimer = 0;
  const localPosTick = (on) => {
    if (on && !posTimer) posTimer = setInterval(writeLocalPos, 10000);
    if (!on && posTimer) { clearInterval(posTimer); posTimer = 0; writeLocalPos(); }
    // the place also goes to the server every 30 s while playing: another device (iPad, phone) resumes from it
    if (on && !srvPosTimer) srvPosTimer = setInterval(() => saveProgress(), 30000);
    if (!on && srvPosTimer) { clearInterval(srvPosTimer); srvPosTimer = 0; }
  };
  // ⏱ today's minutes: the seconds the video really played, counted here and sent once per pause (no timer, no per-second calls)
  let watchFrom = null; let watchPending = 0;
  const flushWatch = (keepalive = false) => {
    if (watchFrom) { watchPending += (Date.now() - watchFrom) / 1000; watchFrom = Date.now(); }
    const s = Math.round(watchPending);
    if (s >= 1) { watchPending -= s; api.watchReport(s, keepalive); }
  };
  const watchTick = (on) => {
    if (on && !watchFrom) watchFrom = Date.now();
    if (!on && watchFrom) { watchPending += (Date.now() - watchFrom) / 1000; watchFrom = null; flushWatch(); }
  };
  function setPlaying(isPlaying) {
    if (isVideo) { watchTick(isPlaying); localPosTick(isPlaying); }
    if (playing && !isPlaying && !gapTimer) setTimeout(() => saveProgress(), 0);
    // ⏸ stopped on the YouTube player itself (not by our own pauses): it stays stopped
    if (playing && !isPlaying && Date.now() - lastSelfPause > 1500 && !gapTimer) held = true;
    if (isPlaying) { held = false; if (resumeTouch) clearResumeTouch(); } // started again (here or on the YouTube player)
    if (isPlaying && wbOn && wbWhen === 'before' && !previewDone) { previewDone = true; setTimeout(previewNext, 0); }
    playing = isPlaying;
    showPlayBtn();
    linesEl.classList.toggle('is-playing', isPlaying);
    if (isPlaying && !frame) frame = requestAnimationFrame(loop);
    if (!isPlaying) tick();
  }
  if (hasTimes) {
    // Smooth rAF while playing; a slow check otherwise (seek while paused, demo player).
    syncTimer = setInterval(() => {
      if (!player) return;
      const now = player.playing?.() ?? false;
      if (now !== playing) setPlaying(now);
      if (!playing) tick();
    }, 300);
    const markUserScroll = () => {
      userScrollUntil = Date.now() + 4000;
    };
    linesEl.addEventListener('wheel', markUserScroll, { passive: true });
    linesEl.addEventListener('touchmove', markUserScroll, { passive: true });
  }
  // Deep links: ?t=seconds or ?line=id
  if (startAt != null) {
    const l = lineAt(startAt);
    if (l) setTimeout(() => setCurrent(l.id, { scroll: true, force: true }), 50);
    if (player?.seek) player.seek(startAt);
    else setTimeout(() => player?.seek?.(startAt), 600);
  }
  if (resumeAt != null) {
    const l = lineAt(resumeAt);
    if (l) setTimeout(() => setCurrent(l.id, { scroll: true, force: true }), 50);
  }
  // Remember the position: while playing, on pause, and when leaving.
  let savedAt = resumeAt ?? saved;
  const saveProgress = (keepalive = false) => {
    if (!isVideo || !player?.time) return;
    const t = player.time();
    if (!Number.isFinite(t) || Math.abs(t - savedAt) < 3) return;
    savedAt = t;
    api.saveProgress(id, t, keepalive);
  };
  // no timer: the place is saved when the video is paused, the page is hidden or left (setPlaying / onHide / onLeave)
  // ⏯ the exact place is kept when the page is left, hidden or the phone is locked
  const onHide = () => { if (document.visibilityState === 'hidden') { saveProgress(true); writeLocalPos(); if (isVideo) flushWatch(true); } };
  const onLeave = () => { saveProgress(true); writeLocalPos(); if (isVideo) flushWatch(true); };
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', onLeave);
  // 🔊 the phone allowed only a muted start: the first touch anywhere on the page turns the sound on (no button)
  // (iPhone counts a sound-allowing tap only on the finished touch — «click» / «touchend», not «pointerdown» —
  // and it keeps listening until the sound is really on)
  // a visible hint on the video while it is muted (browsers never allow sound before a touch — so the touch is asked for)
  const UNMUTE_EVENTS = ['click', 'touchend', 'pointerup', 'keydown'];
  let soundNote = null;
  const showSoundNote = (on) => {
    if (on && !soundNote) {
      soundNote = document.createElement('button');
      soundNote.type = 'button';
      soundNote.className = 'sound-note';
      soundNote.textContent = '🔇 اضغط هنا ليشتغل الصوت'; // the phone blocks sound until a touch: the first touch anywhere turns it on
      ($('.player-box', view) || $('#vidPin', view) || view).appendChild(soundNote);
    }
    soundNote?.classList.toggle('hidden', !on);
  };
  const stopUnmute = () => { UNMUTE_EVENTS.forEach((ev) => document.removeEventListener(ev, unmuteOnTouch, true)); showSoundNote(false); };
  let soundSaid = false; // one touch fires several events (touchend, pointerup, click): say it once
  const unmuteOnTouch = () => {
    player?.unmute?.();
    setTimeout(() => {
      if (soundSaid || (player?.muted && player.muted())) return;
      soundSaid = true;
      stopUnmute();
      window.__ytMuted = false;
      toast('🔊 الصوت شغّال');
    }, 400);
  };
  const onMuted = () => {
    soundSaid = false; UNMUTE_EVENTS.forEach((ev) => document.addEventListener(ev, unmuteOnTouch, true)); showSoundNote(true); };
  window.addEventListener('lexitube:muted', onMuted);
  if (window.__ytMuted) onMuted(); // it may have been flagged before this listener was ready
  if (params.line) {
    setTimeout(() => {
      const el = linesEl.querySelector(`.line[data-id="${params.line}"]`);
      if (el) {
        setCurrent(Number(params.line), { scroll: true, force: true });
        el.classList.add('flash');
      }
    }, 50);
  }

  /* ----------------------------------------------------------- events */

  const onChange = () => refresh();
  const seekToLine = (lineEl) => {
    const t = Number(lineEl.dataset.start);
    if (!player || lineEl.dataset.start === '' || !Number.isFinite(t)) return false;
    if (cancelGap()) player.play?.();
    gapDoneFor = null;
    if (loopId != null) { loopId = Number(lineEl.dataset.id); showLoop(); }
    player.seek(t);
    setCurrent(Number(lineEl.dataset.id), { scroll: false });
    tick();
    return true;
  };
  linesEl.addEventListener('click', (e) => {
    const line = e.target.closest('.line');
    if (!line) return;
    if (e.target.closest('[data-seek]')) {
      seekToLine(line);
      return;
    }
    if (window.getSelection()?.toString()) return; // selecting text for "explain"
    const chunkAr = e.target.closest('.c-ar');
    if (chunkAr && player) {
      const entry0 = timeline.find((x) => String(x.id) === line.dataset.id);
      const w0 = Number(chunkAr.closest('.chunk')?.dataset.w0);
      const t0 = entry0?.words?.[w0]?.start ?? entry0?.start;
      if (Number.isFinite(t0)) {
        player.seek(Math.max(0, t0 - 0.1));
        lastT = null;
        tick();
      }
      return;
    }
    const mark = e.target.closest('.mark');
    const tok = e.target.closest('.tok');
    const wEl = e.target.closest('[data-wi]');
    const entry = timeline.find((x) => String(x.id) === line.dataset.id);
    const wi = wEl ? Number(wEl.dataset.wi) : -1;
    // A word: the video goes to it and waits (paused) while its meaning is open;
    // closing the meaning (or saving) plays the video again by itself.
    if (mark || tok) {
      const inGap = cancelGap();
      if (player && !isPanelOpen()) resumeAfterWord = resumeAfterWord || inGap || (player.playing?.() ?? false);
      if (player && entry?.words?.[wi]) {
        player.seek(Math.max(0, entry.words[wi].start - 0.15), { play: false });
        setCurrent(entry.id, { scroll: false });
        lastT = null;
        tick();
      }
      selfPause(); player?.pause?.();
      // closing the meaning (✕, tap outside, or after «حفظ») always plays the video again — no extra tap
      const onClose = () => {
        resumeAfterWord = false;
        if (!alive || !player || isPanelOpen()) return;
        held = false;
        cancelGap();
        player.play?.();
        showPlayBtn();
      };
      if (mark) openWordPanel(mark, { vocabulary_id: mark.dataset.vid, line_id: line.dataset.id }, { onChange, onClose });
      else openWordPanel(tok, { word: tok.dataset.w, line_id: line.dataset.id }, { onChange, onClose });
      return;
    }
    if (player && entry?.words?.[wi]) {
      player.seek(Math.max(0, entry.words[wi].start - 0.15)); // a small word (the, of…): jump there
      return;
    }
    seekToLine(line); // the sentence itself (not a word): jump there
  });

  side.addEventListener('click', async (e) => {
    const save = e.target.closest('[data-save]');
    try {
      if (save) {
        e.stopPropagation();
        save.disabled = true;
        await api.saveWord(Number(save.dataset.save), Number(save.dataset.occ));
        toast('تم الحفظ ✓');
        return refresh();
      }
      if (e.target.closest('#saveAll')) {
        const unsaved = data.items.filter(isNew).filter((i) => !i.user_state && !isHidden(i.vocabulary_id, i.user_state));
        const btn = e.target.closest('#saveAll');
        btn.disabled = true;
        // a small bar under the button (no spinner): the words are saved in steps, and it is fine to keep browsing meanwhile
        const prog = document.createElement('div');
        prog.className = 'sv-prog';
        prog.innerHTML = '<div class="bar"><span style="width:0%"></span></div><p class="tiny muted">كمّل تنقّلك — الحفظ يكمل هنا</p>';
        btn.after(prog);
        const total = unsaved.length;
        btn.textContent = `نحفظ… 0/${total}`;
        const r = { saved: 0 };
        const STEP = 20;
        for (let i = 0; i < total; i += STEP) {
          const part = unsaved.slice(i, i + STEP).map((it) => ({ vocabulary_id: it.vocabulary_id, occurrence_id: it.occurrence_id }));
          const out = await api.saveWordsBulk(part, i + STEP >= total); // "save all" does not count as words gone through
          r.saved += out.saved || 0;
          const done = Math.min(total, i + STEP);
          btn.textContent = `نحفظ… ${done}/${total}`;
          prog.querySelector('.bar span').style.width = `${Math.round((100 * done) / total)}%`;
        }
        prog.remove();
        toast(`تم حفظ ${r.saved} كلمة ✓`);
        // remembered for this video: every word that arrives later (now or on a later visit) is saved too
        autoSaveAll = true;
        try { localStorage.setItem(`reader.saveall.${id}`, '1'); } catch { /* ignore */ }
        if (!side.isConnected) return undefined; // you moved on to another page meanwhile: the saving still finished
        sideF.show = 'saved'; sidePop = ''; svOpen = false; saveSideF(); // the menu closes and the list shows what is saved
        return refresh();
      }
      if (e.target.closest('#saveLevels')) {
        const picked = data.items.filter(isNew).filter((i) => !i.user_state && svLv.has(i.level) && !isHidden(i.vocabulary_id, i.user_state));
        if (!picked.length) return;
        const btn = e.target.closest('#saveLevels');
        btn.disabled = true;
        btn.innerHTML = '<span class="spinner"></span>';
        const r = await api.saveWordsBulk(picked.map((it) => ({ vocabulary_id: it.vocabulary_id, occurrence_id: it.occurrence_id })));
        toast(`تم حفظ ${r.saved} كلمة (${[...svLv].join(' · ')}) ✓`);
        svLv.clear(); sideF.show = 'saved'; sidePop = ''; svOpen = false; saveSideF();
        return refresh();
      }
      const item = e.target.closest('.side-item');
      if (item) {
        if (window.matchMedia('(max-width: 900px)').matches) switchTab('text');
        const lineEl = linesEl.querySelector(`.line[data-id="${item.dataset.line}"]`);
        if (lineEl) {
          setCurrent(Number(item.dataset.line), { scroll: true });
          const it = data.items.find((x) => String(x.vocabulary_id) === item.dataset.vid);
          if (it?.timestamp_seconds != null) player?.seek?.(it.timestamp_seconds);
          const target = lineEl.querySelector(`.mark[data-vid="${item.dataset.vid}"]`) || lineEl;
          setTimeout(() => openWordPanel(target, { vocabulary_id: item.dataset.vid, line_id: item.dataset.line }, { onChange }), 350);
        }
      }
    } catch (err) {
      toast(err.message);
    }
  });

  /* ------------------------------------------- explain a selection (AI) */

  // one small bar over a highlighted passage: 📌 keep it in «أفكار» · ✨ explain it (short ones)
  const selBar = document.createElement('div');
  selBar.className = 'sel-fab hidden';
  selBar.innerHTML = '<button type="button" class="sel-keep" id="keepSel">📌 احفظ في «أفكار»</button>';
  document.body.append(selBar);
  // While a finger is on the button the bar stays (a tap clears the text selection, which used to hide the bar before the tap
  // counted). NOTHING here cancels the touch: cancelling touchstart/pointerdown makes iOS drop the tap itself.
  let pressing = false;
  const press = () => { pressing = true; };
  const release = () => setTimeout(() => { pressing = false; }, 700);
  selBar.addEventListener('touchstart', press, { passive: true });
  selBar.addEventListener('pointerdown', press);
  selBar.addEventListener('touchend', release, { passive: true });
  selBar.addEventListener('pointerup', release);
  selBar.addEventListener('mousedown', (e) => e.preventDefault()); // desktop: keep the text selection
  let selection = null;
  const hideExplain = () => { if (!pressing) selBar.classList.add('hidden'); };
  const lineOf = (node) => (node && linesEl.contains(node) ? (node.nodeType === 1 ? node : node.parentElement)?.closest('.line') : null);
  const onSelect = () => setTimeout(() => {
    const sel = window.getSelection();
    const text = sel?.toString().replace(/\s+/g, ' ').trim() || '';
    const a = lineOf(sel?.anchorNode);
    const b = lineOf(sel?.focusNode) || a;
    if (!a || text.length < 2 || text.length > 2000) return hideExplain();
    // the lines the passage covers (for its time and its Arabic)
    const all = [...linesEl.querySelectorAll('.line')];
    const [i, j] = [all.indexOf(a), all.indexOf(b)].sort((x, y) => x - y);
    const ids = all.slice(i, j + 1).map((el) => Number(el.dataset.id));
    const covered = data.lines.filter((l) => ids.includes(l.id));
    const r = sel.getRangeAt(0).getBoundingClientRect();
    // the English passage: the whole lines when several are covered, else the words picked (no Arabic / times)
    const picked = text.replace(/[\u0600-\u06FF\u0750-\u077F]+[^A-Za-z]*/g, ' ').replace(/\b\d{1,2}:\d{2}\b/g, ' ').replace(/\s+/g, ' ').trim();
    const en = covered.length > 1 ? covered.map((l) => l.text).join(' ') : (picked.length >= 2 ? picked : covered[0]?.text || text);
    selection = { text: picked || text, en, lineId: ids[0], t: Math.floor(Number(covered[0]?.start_seconds) || 0), ar: covered.map((l) => l.text_ar || '').filter(Boolean).join(' ') };
    // a fixed place (above the tabs), not moving with the text
    selBar.classList.remove('hidden');
    return undefined;
  }, 10);
  linesEl.addEventListener('mouseup', onSelect);
  linesEl.addEventListener('touchend', onSelect);
  document.addEventListener('selectionchange', () => {
    if (!window.getSelection()?.toString().trim()) setTimeout(hideExplain, 150);
  });
  selBar.addEventListener('mousedown', (e) => e.preventDefault()); // keep the selection
  selBar.querySelector('#keepSel').addEventListener('click', async (e) => {
    if (!selection) return;
    const btn = e.currentTarget;
    const { en, t, ar } = selection;
    // the press is shown at once: darker, then «✓ انحفظت» for a moment, then the bar closes
    btn.classList.add('is-busy');
    btn.textContent = '… نحفظ';
    try {
      await api.keepClip(id, t, en, ar);
      window.getSelection()?.removeAllRanges();
      btn.classList.remove('is-busy');
      btn.classList.add('is-done');
      btn.textContent = '✓ انحفظت في «أفكار»';
      toast('📌 انحفظت في «أفكار»'); // the notice stays (it was dropped by mistake when the button got its own feedback)
      setTimeout(() => { pressing = false; hideExplain(); btn.classList.remove('is-done'); btn.textContent = '📌 احفظ في «أفكار»'; }, 900);
    } catch (err) {
      btn.classList.remove('is-busy');
      btn.textContent = '📌 احفظ في «أفكار»';
      toast(err.message);
    }
  });

  $('#arToggle', view).addEventListener('change', (e) => {
    fitSoon();
    showAr = e.target.checked;
    setPref('reader.ar', showAr ? '1' : '0');
    linesEl.classList.toggle('hide-ar', !showAr);
    linesEl.classList.toggle('bilingual', showAr);
    $('#arLayout', view)?.classList.toggle('hidden', !showAr);
    ensureAlignment();
    ensureTranslation();
  });
  // ⏱ line times: hidden by default on phones (more room for the text), shown on bigger screens
  let showTimes = pref('reader.times', window.innerWidth < 700 ? '0' : '1') === '1';
  const applyTimes = () => { linesEl.classList.toggle('no-times', !showTimes); const c = $('#timesToggle', view); if (c) c.checked = showTimes; const t = $('#timesTxt', view); if (t) t.textContent = showTimes ? 'ظاهر' : 'مخفي'; };
  applyTimes();
  // ⏱ the time strip under the video: always there by default (so you know where you are), its own switch — separate from the line times
  let showStrip = pref('reader.strip', '1') === '1'; // on by default (turn it off in the clip settings)
  const applyStrip = () => { $('#timeStrip', view)?.classList.toggle('hidden', !showStrip); const c = $('#stripToggle', view); if (c) c.checked = showStrip; const s = $('#stripTxt', view); if (s) s.textContent = showStrip ? 'ظاهر' : 'مخفي'; };
  applyStrip();
  $('#stripToggle', view)?.addEventListener('change', (e) => { showStrip = e.target.checked; setPref('reader.strip', showStrip ? '1' : '0'); applyStrip(); });
  $('#timesToggle', view)?.addEventListener('change', (e) => { showTimes = e.target.checked; setPref('reader.times', showTimes ? '1' : '0'); applyTimes(); });
  $('#followToggle', view)?.addEventListener('change', (e) => {
    follow = e.target.checked;
    setPref('reader.follow', follow ? '1' : '0');
  });
  const switchTab = (t) => {
    tab = t;
    $('.reader-grid', view).dataset.tab = t;
    view.querySelectorAll('.reader-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === t));
    $('#wordsBtn', view)?.classList.toggle('primary', t === 'words');
  };
  $('#wordsBtn', view)?.addEventListener('click', () => { if (wideScreen()) { setSideMini(!$('.reader-grid', view).classList.contains('side-mini')); return; } switchTab(tab === 'words' ? 'text' : 'words'); window.scrollTo({ top: 0 }); });
  view.querySelector('.reader-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (b) switchTab(b.dataset.tab);
  });
  /* 📝 Summary of the video */
  let summaryCache = null;
  $('#sumTop', view)?.addEventListener('click', () => $('#summaryBtn', view)?.click());
  // done = a «✓ تم» button at the end (used when the video ends)
  const showSummary = async (done = null) => {
    const doneBtn = done ? '<div class="btn-row" style="justify-content:center;margin-top:14px"><button type="button" class="btn primary" id="sumDone">✓ تم</button></div>' : '';
    const box = openModal('<h2>📝 ملخص المقطع</h2><p class="muted"><span class="spinner"></span> نقرأ المقطع كاملًا ونلخّصه…</p>', { wide: true });
    try {
      summaryCache = summaryCache || await api.summary(id);
      const s = summaryCache;
      box.innerHTML = `<button class="btn icon sm ghost modal-close" data-close aria-label="إغلاق">${icon.x}</button>
        <h2 style="margin-bottom:4px">📝 ملخص المقطع</h2><div class="tiny muted en" style="margin-bottom:12px">${esc(source.title)}</div>
        ${summaryHtml(s)}
        ${recapsSection()}
        <div class="btn-row" style="justify-content:center;margin-top:12px"><button type="button" class="btn" id="sumKeep">${icon.bookmark} احفظ في «أفكار»</button></div>${doneBtn}`;
      bindSpeech(box);
      bindRecaps(box);
      box.querySelector('#sumKeep')?.addEventListener('click', async (e) => {
        const b = e.currentTarget;
        b.disabled = true;
        try { await api.keepNote(id, s); b.innerHTML = `${icon.check} محفوظ في <a href="#/notes" data-close>أفكار</a>`; } catch (err) { b.disabled = false; toast(err.message); }
      });
    } catch (err) {
      box.innerHTML = `<button class="btn icon sm ghost modal-close" data-close aria-label="إغلاق">${icon.x}</button><h2>📝 ملخص المقطع</h2><div class="alert">${esc(err.message)}</div>${recapsSection()}${doneBtn}`;
      bindRecaps(box);
    }
    box.querySelector('#sumDone')?.addEventListener('click', () => { closeModal(true); done(); });
  };
  $('#summaryBtn', view)?.addEventListener('click', () => showSummary());
  // 📋 the whole text (title + every sentence) to paste into ChatGPT or anywhere
  $('#copyAll', view)?.addEventListener('click', async () => {
    const text = `${source.title}\n\n${data.lines.map((l) => l.text).join('\n')}`;
    if (await copyText(text)) toast(`✓ نُسخ كل النص (${data.lines.length} جملة) — الصقه في ChatGPT`);
    else toast('ما قدرنا ننسخ — حدّد النص وانسخه يدويًا');
  });

  // 🧠 ChatGPT: a ready message («لخّص لي النص») with the whole text attached is copied, and ChatGPT opens in a new tab
  // (the learner is already signed in there): paste, send, then ask anything about the video. Nothing is sent from our side.
  // 💾 back from ChatGPT: a small pill (appears after the tap, nothing runs in the background) opens the paste-and-keep window for THIS video
  let gptPill = null;
  const dropGptPill = () => { gptPill?.remove(); gptPill = null; };
  const keepGpt = () => openGptNote({ sourceId: id, title: source.title, onSaved: dropGptPill });
  const showGptPill = () => {
    if (gptPill?.isConnected) return;
    gptPill = document.createElement('div');
    gptPill.className = 'gpt-pill';
    gptPill.innerHTML = '<button type="button" class="gpt-pill-go">رجعت من ChatGPT؟ <b>الصق الملخص واحفظه</b></button><button type="button" class="gpt-pill-x" aria-label="إغلاق">✕</button>';
    gptPill.querySelector('.gpt-pill-go').addEventListener('click', keepGpt);
    gptPill.querySelector('.gpt-pill-x').addEventListener('click', dropGptPill);
    document.body.appendChild(gptPill);
  };
  $('#saveGpt', view)?.addEventListener('click', keepGpt);
  // back from the settings page: ?fontbar=1 shows the small − + ✓ bar, ?ideas=1 opens the ideas window
  if (params.fontbar) { fontBar?.classList.add('on'); history.replaceState(null, '', `#/source/${id}`); }
  // 💡 «أفكار»: everything about ideas in one place — ask ChatGPT, keep its answer, write your own note, copy the text, the full summary (owner only)
  if (params.copy) { history.replaceState(null, '', `#/source/${id}`); setTimeout(() => $('#copyAll', view)?.click(), 700); }
  if (params.ideas) { history.replaceState(null, '', `#/source/${id}`); setTimeout(() => $('#ideasBtn', view)?.click(), 700); }
  $('#ideasBtn', view)?.addEventListener('click', () => { location.hash = `#/notes?source=${id}`; });
  view.querySelectorAll('#askGpt, #gptTop').forEach((btn) => btn.addEventListener('click', () => askChatGpt(data.lines.map((l) => l.text), { onTap: showGptPill })));

  // 🏁 the video ended: its summary, then «أحسنت» 🎉 with practice on its words (not a test) or finish
  const finishVideo = () => {
    const colors = ['#0ABAB5', '#8b5cf6', '#CBA55E', '#22a35a', '#ec4899', '#3b82f6', '#f59e0b'];
    const bits = Array.from({ length: 70 }, (_, i) => `<i style="--x:${Math.round(Math.random() * 100)}%;--d:${(Math.random() * 0.9).toFixed(2)}s;--t:${(1.6 + Math.random() * 1.4).toFixed(2)}s;--r:${Math.round(Math.random() * 720 - 360)}deg;--c:${colors[i % colors.length]}"></i>`).join('');
    const box = openModal(`<div class="confetti" aria-hidden="true">${bits}</div><div class="celebrate"><div class="celebrate-emoji">🎉</div>
      <h2>أحسنت! خلّصت المقطع</h2>
      <p class="ink-2">${data.items.length ? `فيه <b class="en-inline">${data.items.length}</b> كلمة جديدة — ثبّتها الحين وهي طازجة في بالك.` : 'خطوة زينة في طريقك.'}</p>
      <div class="stack" style="gap:8px;margin-top:14px">
        ${data.items.length ? `<a class="btn primary" href="#/practice?${new URLSearchParams({ source: id, title: source.title.slice(0, 40) })}" data-close>🎮 تدرّب على ${Math.min(15, data.items.length)} كلمة من المقطع</a>` : ''}
        <button type="button" class="btn" id="endExit">إنهاء</button></div></div>`);
    box.querySelector('#endExit')?.addEventListener('click', () => { closeModal(); location.hash = '#/add'; });
  };
  endedFlow = () => (paid.summary ? showSummary(finishVideo) : finishVideo());

  /* 🎧 Listen: each sentence read aloud, Arabic then English (or the other way) — follow by ear */
  let listenRun = 0;
  let listenOrder = pref('reader.listenOrder', 'ar-en');
  let wakeLock = null;
  const listenBar = $('#listenBar', view);
  const showOrder = () => view.querySelectorAll('#listenOrder [data-order]').forEach((b) => b.classList.toggle('active', b.dataset.order === listenOrder));
  const stopListening = () => {
    listenRun += 1;
    stopSpeech();
    listenBar?.classList.add('hidden');
    $('#listenBtn', view)?.classList.remove('primary');
    wakeLock?.release?.().catch(() => {});
    wakeLock = null;
  };
  const startListening = async () => {
    const my = ++listenRun;
    selfPause(); player?.pause?.();
    listenBar.classList.remove('hidden');
    $('#listenBtn', view).classList.add('primary');
    showOrder();
    try { wakeLock = await navigator.wakeLock?.request?.('screen'); } catch { /* screen may sleep */ }
    const ok = () => my === listenRun && alive;
    let i = Math.max(0, data.lines.findIndex((l) => l.id === currentId));
    for (; i < data.lines.length && ok(); i += 1) {
      const line = data.lines[i];
      setCurrent(line.id, { scroll: true, force: true });
      $('#listenNote', view).textContent = `🎧 ${i + 1} / ${data.lines.length}`;
      const parts = listenOrder === 'ar-en' ? [[line.text_ar, 'ar'], [line.text, 'en']] : [[line.text, 'en'], [line.text_ar, 'ar']];
      for (const [text, lang] of parts) {
        if (!text || !ok()) continue;
        try { await speak(text, { lang }); } catch { /* skip */ }
        await sleep(250);
      }
      await sleep(450);
    }
    if (ok()) stopListening();
  };
  $('#listenBtn', view)?.addEventListener('click', () => (listenBar.classList.contains('hidden') ? startListening() : stopListening()));
  $('#listenStop', view)?.addEventListener('click', stopListening);
  view.querySelectorAll('#listenOrder [data-order]').forEach((b) => b.addEventListener('click', () => {
    listenOrder = b.dataset.order;
    setPref('reader.listenOrder', listenOrder);
    showOrder();
  }));

  /* 🔎 Search in the transcript (Enter = next match) */
  let hits = [];
  let hitAt = -1;
  const trQ = $('#trQ', view);
  const findHits = () => {
    const q = trQ.value.trim().toLowerCase();
    linesEl.querySelectorAll('.line.hit').forEach((l) => l.classList.remove('hit'));
    hits = q.length < 2 ? [] : data.lines.filter((l) => `${l.text} ${l.text_ar || ''}`.toLowerCase().includes(q)).map((l) => l.id);
    hits.forEach((lid) => linesEl.querySelector(`.line[data-id="${lid}"]`)?.classList.add('hit'));
    hitAt = -1;
    $('#trQn', view).textContent = q.length < 2 ? '' : hits.length ? `${hits.length} نتيجة` : 'لا نتائج';
  };
  const nextHit = () => {
    if (!hits.length) return;
    hitAt = (hitAt + 1) % hits.length;
    const el = linesEl.querySelector(`.line[data-id="${hits[hitAt]}"]`);
    userScrollUntil = Date.now() + 8000;
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el?.classList.remove('flash'); void el?.offsetWidth; el?.classList.add('flash');
    $('#trQn', view).textContent = `${hitAt + 1}/${hits.length}`;
  };
  trQ?.addEventListener('input', findHits);
  trQ?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); nextHit(); } });

  /* ↓ Back to the sentence being spoken after scrolling away */
  const backNow = $('#backNow', view);
  const checkBack = () => {
    const el = currentId != null && linesEl.querySelector(`.line[data-id="${currentId}"]`);
    if (!el || !backNow) return;
    const box = linesEl.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const inBox = r.bottom > box.top && r.top < box.bottom;
    const onScreen = r.bottom > 0 && r.top < window.innerHeight;
    backNow.classList.toggle('hidden', inBox && onScreen);
  };
  linesEl.addEventListener('scroll', () => requestAnimationFrame(checkBack), { passive: true });
  const backTimer = setInterval(checkBack, 700); // also after smooth scrolls and page scrolling
  backNow?.addEventListener('click', () => {
    userScrollUntil = 0;
    const el = linesEl.querySelector(`.line[data-id="${currentId}"]`);
    if (el) bringIntoView(el, true);
    backNow.classList.add('hidden');
  });

  $('#del', view).addEventListener('click', async () => {
    if (!confirm('حذف هذا المصدر ونصّه؟ كلماتك المحفوظة تبقى كما هي.')) return;
    await api.deleteSource(id);
    toast('تم الحذف');
    location.hash = '#/add';
  });

  return () => {
    window.removeEventListener('lexitube:ended', onEnded);
    document.removeEventListener('visibilitychange', onHide);
    window.removeEventListener('pagehide', onLeave);
    window.removeEventListener('lexitube:muted', onMuted);
    stopUnmute();
    alive = false;
    stopMic(); sayNote.remove(); clearResumeTouch(); resumeNote?.remove(); dropGptPill?.();

    saveProgress(true);
    document.removeEventListener('click', closeSpeed);
    document.removeEventListener('click', closeMode);
    document.removeEventListener('click', closeView);
    document.removeEventListener('keydown', onKey);
    stopListening();
    clearInterval(backTimer);
    if (posTimer) { clearInterval(posTimer); writeLocalPos(); }
    clearInterval(recapTimer);
    newObs.disconnect();
    thumbBar?.remove();
    document.body.classList.remove('has-thumb-bar');
    window.removeEventListener('resize', placeFloat);
    window.removeEventListener('resize', fitText);
    grammar?.destroy();
    document.querySelectorAll('.lt-note').forEach((n) => n.remove());
    window.removeEventListener('lexitube:goal-reached', onGoal);
    clearInterval(watchTimer);
    delete document.documentElement.dataset.rbg;
    applyTheme(siteTheme());
    delete document.body.dataset.tb; delete document.body.dataset.tbsize;
    window.removeEventListener('resize', onResize);
    cancelGap();
    document.removeEventListener('fullscreenchange', onFsChange);
    window.removeEventListener('orientationchange', settleLayout);
    document.removeEventListener('fullscreenchange', settleLayout);
    try { screen.orientation?.removeEventListener('change', settleLayout); } catch { /* old browser */ }
    setFocus(false);
    selBar.remove();
    clearInterval(syncTimer);
    if (frame) cancelAnimationFrame(frame);
    closeWordPanel();
    player?.destroy?.();
    void tab;
  };
}
