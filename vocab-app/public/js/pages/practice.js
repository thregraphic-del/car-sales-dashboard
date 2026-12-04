// تدرّب — one place to practise. The system chooses the words (mistakes first,
// then due, then difficult, then new); the learner just presses start.
// After every round, missed words can be replayed immediately.
import { api } from '../core/api.js';
import { state, loadGroups, grammarOn } from '../core/state.js';
import { esc, icon, emptyState } from '../core/ui.js';
import { runQuiz, TYPES, canPlay, GAME_ORDER } from '../practice/quiz.js';
import { runFlashcards } from '../practice/flashcards.js';
import { runListening } from '../practice/listen.js';
import { runStory } from '../reader/story.js';
import { refreshStats } from '../app.js';
import { renderBuilder } from '../practice/practice-builder.js';
import { renderGrammarSection } from '../grammar/grammar-practice.js';
import { runTwins } from '../practice/twins.js';

const twinsCard = () => `<a class="card tw-entry" href="#/practice?mode=twins"><span class="tw-entry-ic">${icon.search}</span><span><b>المتشابهة</b><small>كلمات متشابهة في النطق أو الكتابة — تعرّف عليها واختبر نفسك</small></span><span class="tw-entry-go" aria-hidden="true">‹</span></a>`;

// البطاقات والقصة صارت ضمن الألعاب (وفي اختيار التدريب)، وروابطها القديمة تعمل.
const FOCUS = [
  ['smart', 'اختيار ذكي'],
  ['difficult', 'تحتاج تدريب'],
  ['due', 'للمراجعة'],
  ['new', 'جديدة'],
];

const href = (p) => `#/practice?${new URLSearchParams(Object.entries(p).filter(([, v]) => v !== undefined && v !== null && v !== ''))}`;

const seenKey = (id) => `practice.seen.${id}`;
function seenOf(id) {
  try { return new Set(JSON.parse(sessionStorage.getItem(seenKey(id)) || '[]')); } catch { return new Set(); }
}
function saveSeen(id, set) {
  try { sessionStorage.setItem(seenKey(id), JSON.stringify([...set].slice(-2000))); } catch { /* storage unavailable */ }
}

export async function render(view, { params }) {
  let clipLeft = 0; // words of the clip not practised yet ("15 more" is offered while there are some)
  globalThis.__lastdayReview = params.review === 'lastday'; // answers of yesterday's words are not today's practice
  const groupsP = loadGroups(); // started now, awaited where the groups are first needed (the lists load side by side)
  if (params.mode === 'twins') {
    view.innerHTML = `<div class="page-head compact"><div><h1>المتشابهة</h1></div><a class="btn sm ghost" href="#/practice">${icon.prev} عد إلى الألعاب</a></div><div id="stage"></div>`;
    const stopTwins = await runTwins(view.querySelector('#stage'));
    return () => stopTwins();
  }
  const mode = params.mode || (params.session === 'today' ? 'cards' : 'quiz');
  const focus = params.focus || 'smart';
  const group = params.group ? Number(params.group) : null;
  const type = params.type || 'mixed';
  let cleanup = null;

  // Which words? Today's session / explicit ids (replay) / group / focus.
  let words;
  let distractors;
  let label = null;
  // the plain page (the filters + the ten games) needs no word list from the server: the builder reads «كلماتي» itself
  const isBuilder = !params.ids && !params.session && !params.source && !params.group && !params.focus && !params.type && mode !== 'story' && params.area !== 'grammar';
  // the plain «تدرّب» page is a section of «كلماتي» now (same filters)
  if (isBuilder && params.area !== 'grammar' && params.mode !== 'twins') { location.replace('#/words?tab=practice'); return undefined; }
  const wordsP = isBuilder && params.mode !== 'twins' ? api.words().catch(() => []) : null;
  if (isBuilder) {
    words = [];
    distractors = [];
  } else if (mode === 'story' && !params.ids) {
    words = [];
    distractors = [];
  } else if (params.session === 'today') {
    const { plan } = await api.today();
    words = plan.items.filter((i) => !i.completed);
    distractors = (await api.practice({ size: 1 })).distractors;
    label = 'جلسة اليوم';
  } else {
    const r = await api.practice({ ids: params.ids, exact: params.exact, group_id: group, source_id: params.source, vids: params.vids, seen: params.source && !params.vids ? [...seenOf(params.source)].slice(-600).join(',') || undefined : undefined, focus, size: params.size ? Math.max(3, Math.min(30, Number(params.size) || 10)) : params.source ? (state.config?.limits?.practice_size || 15) : 10 });
    words = r.words;
    clipLeft = r.remaining || 0;
    if (params.source && !params.vids) {
      // remember what was practised so "15 more" brings new words
      const seen = r.remaining ? seenOf(params.source) : new Set();
      for (const w of words) seen.add(w.vocabulary_id);
      saveSeen(params.source, seen);
    }
    distractors = r.distractors;
    if (params.ids) label = params.review ? 'مراجعة كلمات آخر يوم' : params.rescue ? '🔥 رجّع حماسك' : params.yesterday ? 'كلمات أمس' : params.replay ? 'الكلمات التي أخطأت فيها' : 'كلمات مختارة';
  }
  await groupsP;
  const groupObj = state.groups.find((g) => g.id === group);
  if (groupObj) label = `مجموعة: ${groupObj.name}`;

  if (params.source) label = `${params.vids ? 'كلمات مختارة من المقطع' : 'كلمات المقطع'}${params.title ? `: ${params.title}` : ''}`;
  const base = { exact: params.exact, mode, focus: params.ids || params.session || params.source ? undefined : focus, group: group || undefined, ids: params.ids, session: params.session, replay: params.replay, source: params.source, vids: params.vids, title: params.title, type: type !== 'mixed' ? type : undefined };

  view.innerHTML = `
    <div class="page-head compact"><div><h1>تدرّب</h1></div>
      <a class="btn sm ghost" href="#/practice">${icon.prev} عد إلى الألعاب</a>
    </div>
    ${label ? (params.source ? `<div class="chip-row"><span class="gchip on">${esc(label)}</span><a class="link-btn" href="#/source/${esc(params.source)}">↩ رجوع للمقطع</a></div>` : '')
      : `<div class="chip-row">${mode === 'story' ? `<a class="tab active" href="${href({ mode })}">كلماتي الأخيرة</a>` : params.focus ? FOCUS.map(([k, l]) => `<a class="tab ${k === focus ? 'active' : ''}" href="${href({ ...base, focus: k })}">${l}</a>`).join('') : ''}
        ${!params.focus && mode !== 'story' ? '' : state.groups.length > 6 ? `<select class="input sm group-select" id="groupSelect" aria-label="مجموعة"><option value="">أو اختر مجموعة…</option>${state.groups.map((g) => `<option value="${g.id}">${esc(g.name)}</option>`).join('')}</select>`
    : state.groups.length ? `<span class="tiny muted" style="margin-inline-start:6px">أو مجموعة:</span>${state.groups.map((g) => `<a class="gchip" href="${href({ mode, group: g.id })}">${esc(g.name)}</a>`).join('')}` : ''}</div>`}
    <div id="stage"></div>`;
  const stage = view.querySelector('#stage');
  view.querySelector('#groupSelect')?.addEventListener('change', (e) => {
    if (e.target.value) location.hash = href({ mode, group: e.target.value });
  });

  if (mode === 'story') {
    const stopStory = runStory(stage, { groupId: group, ids: params.ids || null, label: params.ids ? `${params.ids.split(',').length} كلمة اخترتها` : groupObj ? `مجموعة «${groupObj.name}»` : 'كلماتك الأخيرة' });
    return () => stopStory();
  }

  // No exact list asked for: the learner builds the session with the five filters.
  if (!label && mode !== 'story' && !params.focus && !params.type) {
    // two areas on one page: 🔤 الكلمات | 📚 القواعد (the grammar one has its own games that also TEACH the rule)
    const area = params.area === 'grammar' && grammarOn() ? 'grammar' : 'words';
    const tabsHtml = `<div class="lib-tabs segmented wd-seg" role="tablist" id="areaTabs"><a href="${href({})}" role="tab" class="${area === 'words' ? 'active' : ''}">الكلمات <b id="pCnt"></b></a><a href="${href({ area: 'grammar' })}" role="tab" class="${area === 'grammar' ? 'active' : ''}">القواعد <b id="gCnt"></b></a></div>`;
    // the lazy count of grammar rules (one light request), shown beside «القواعد»
    const fillGrammarCount = () => api.grammar().then((lib) => { const n = Object.values(lib.subs || {}).filter((e) => (e.examples?.length || 0) || e.seen || (e.status && e.status !== 'new')).length; const el = view.querySelector('#gCnt'); if (el && n) el.textContent = `(${n})`; }).catch(() => {});
    if (area === 'grammar') {
      view.querySelector('.page-head .btn')?.remove();
      stage.insertAdjacentHTML('beforebegin', tabsHtml);
      fillGrammarCount();
      const stopGrammar = renderGrammarSection(stage);
      cleanup = stopGrammar;
      return () => cleanup?.();
    }
    const all = await (wordsP || api.words());
    if (!all.length) {
      stage.innerHTML = twinsCard() + emptyState('📚', 'ما حفظت كلمات للحين', 'أضف فيديو أو كلمات، ثم ارجع هنا للتدريب.', `<a class="btn primary" href="#/add">${icon.plus} أضف</a>`);
      return;
    }
    // one page: the smart filter on top, every way to practise right under it
    view.querySelector('.page-head .btn')?.remove();
    const games = [
      { mode: 'quiz', icon: icon.check, name: 'اختبار', desc: 'أسئلة متنوعة' },
      { mode: 'cards', icon: icon.cards, name: 'البطاقات', desc: 'تذكّر وقيّم نفسك' },
      { mode: 'listen', icon: icon.headphones, name: 'استماع', desc: 'اسمع الكلمة ومعناها' },
      { mode: 'story', icon: icon.bookOpen, name: 'قصة', desc: 'قصة بكلماتك' },
      { mode: 'twins', icon: icon.search, name: 'المتشابهة', desc: 'كلمات متشابهة' },
      ...GAME_ORDER.map((k) => ({ mode: 'games', type: k, icon: icon[TYPES[k].icon] || '🎮', name: TYPES[k].name, desc: TYPES[k].description })),
    ];
    renderBuilder(stage, {
      words: all, groups: state.groups, games, tabs: tabsHtml,
      onGo: (list, m, t) => { if (m === 'twins') { location.hash = '#/practice?mode=twins'; return; } location.hash = href({ mode: m, type: t, ids: list.map((w) => w.uv_id).slice(0, m === 'story' ? 30 : 1000).join(','), exact: 1, n: Date.now() }); },
    });
    fillGrammarCount();
    return;
  }

  if (!words.length) {
    stage.innerHTML = emptyState('✨', focus === 'due' ? 'لا شيء للمراجعة الحين' : 'ما فيه كلمات هنا', 'جرّب الاختيار الذكي، أو أضف كلمات جديدة.',
      `<div class="btn-row" style="justify-content:center"><a class="btn primary" href="${href({ mode })}">اختيار ذكي</a><a class="btn" href="#/add">${icon.plus} أضف كلمات</a></div>`);
    return;
  }

  // 📚 «مراجعة كلمات آخر يوم»: the words of this set leave the waiting rest
  const restLeft = { n: 0 };
  const reviewNext = (() => {
    if (!params.review) return null;
    let rest = [];
    try { rest = JSON.parse(localStorage.getItem('review.rest') || '[]'); } catch { /* ignore */ }
    const cur = new Set(String(params.ids || '').split(',').map(Number));
    rest = rest.filter((x) => !cur.has(Number(x)));
    try { localStorage.setItem('review.rest', JSON.stringify(rest)); } catch { /* ignore */ }
    restLeft.n = rest.length;
    const next = rest.slice(0, Math.max(1, cur.size));
    return next.length ? `#/practice?mode=${mode}${mode === 'quiz' ? '&mix=random' : ''}&review=lastday&exact=1&ids=${next.join(',')}&n=${Date.now()}` : null;
  })();

  /* ----------------------------------------------------------- games */
  if (mode === 'games' && type === 'mixed') {
    stage.innerHTML = `
      <p class="small ink-2" style="margin-bottom:12px">كل لعبة تستخدم ${words.length} ${words.length === 1 ? 'كلمة' : 'كلمات'} من كلماتك — الأخطاء الحديثة والصعبة أولًا، وكل إجابة تحدّث جدول المراجعة.</p>
      <div class="game-grid">
        <a class="card game-card" href="${href({ ...base, mode: 'cards', type: undefined, n: Date.now() })}" style="text-decoration:none">
          <div class="row between"><div class="game-icon">${icon.cards}</div><span class="tiny muted en-inline">Flashcards</span></div>
          <h3 style="font-size:16.5px">البطاقات</h3><p class="small muted">اقلب البطاقة: تذكّر المعنى ثم قيّم نفسك.</p></a>
        <a class="card game-card" href="${href({ ...base, mode: 'story', type: undefined, ids: words.map((w) => w.uv_id).join(',') })}" style="text-decoration:none">
          <div class="row between"><div class="game-icon">${icon.book}</div><span class="tiny muted en-inline">Story</span></div>
          <h3 style="font-size:16.5px">قصة بكلماتك</h3><p class="small muted">قصة قصيرة مناسبة لكل الأعمار فيها نفس الكلمات.</p></a>
        ${GAME_ORDER.map((k) => {
        const playable = words.filter((w) => canPlay(k, w)).length;
        return `<a class="card game-card ${playable ? '' : 'off'}" href="${playable ? href({ ...base, mode: 'games', type: k }) : '#'}" style="text-decoration:none">
          <div class="row between"><div class="game-icon">${icon[TYPES[k].icon]}</div><span class="tiny muted en-inline">${TYPES[k].en}</span></div>
          <h3 style="font-size:16.5px">${TYPES[k].name}</h3><p class="small muted">${TYPES[k].description}</p>
          ${playable ? '' : '<span class="tiny muted">ما فيه كلمات مناسبة هنا</span>'}</a>`;
      }).join('')}</div>`;
    return;
  }

  /* ----------------------------------------------------------- ready */
  const start = () => {
    if (mode === 'cards') {
      cleanup = runFlashcards(stage, words, {
        source: params.session === 'today' ? 'today' : 'flashcard',
        doneActions: params.review ? `${reviewNext ? `<a class="btn primary" href="${reviewNext}">انتقل إلى مجموعة أخرى ←</a>` : ''}<a class="btn" href="#/">العودة للرئيسية</a>` : params.source ? sourceActions() : `<a class="btn" href="${href({ ...base, mode: 'quiz' })}">${icon.game} اختبار على نفس الكلمات</a><a class="btn ghost" href="#/practice">انتهيت</a>`,
        hardHref: params.source ? (list) => href({ ...base, mode: 'cards', vids: list.map((m) => m.vocabulary_id).join(','), n: Date.now() }) : null,
      });
      return;
    }
    if (mode === 'games') return runRound(words);
    if (mode === 'listen') {
      cleanup = runListening(stage, words);
      return;
    }
    runRound(words);
  };

  async function runRound(list) {
    const playable = list.filter((w) => canPlay(type, w));
    stage.innerHTML = `
      <div class="game-stage">
        <div class="game-top"><span class="small muted"><b class="game-name" id="gameName">🎮 ${type === 'mixed' ? 'أسئلة متنوعة' : TYPES[type].name}</b>${mode === 'games' ? ` · <a class="link-btn" href="${href({ ...base, mode: 'games', type: undefined })}">كل الألعاب</a>` : ''}</span><span class="row" style="gap:6px"><button type="button" class="btn sm ghost q-back" id="qBack" disabled title="السؤال السابق">↩ السابق</button><span class="score-pill" id="score">✅ 0 · ❌ 0</span></span></div>
        <div class="bar" style="margin-bottom:18px"><span id="gbar" style="width:0%"></span></div>
        <div id="q"></div>
      </div>`;
    const q = stage.querySelector('#q');
    const result = await runQuiz(q, {
      words: playable.length ? playable : list,
      distractors,
      type: playable.length ? type : 'mixed',
      random: params.mix === 'random',
      onProgress: (done, total, score) => {
        const bar = stage.querySelector('#gbar');
        if (!bar) return;
        bar.style.width = `${Math.round((100 * done) / total)}%`;
        stage.querySelector('#score').textContent = `✅ ${score.correct} · 🔁 ${score.wrong}`;
      },
    });
    if (!view.isConnected) return;
    refreshStats();
    summary(result);
  }

  function summary({ correct, wrong, missed, points }) {
    const total = correct + wrong;
    if (params.review || params.rescue) return reviewDone(correct, total);
    const replay = params.replay || params.ids;
    stage.innerHTML = `
      <div class="card done-panel">
        <div class="big">${!missed.length ? '🏆' : correct >= wrong ? '👏' : '💪'}</div>
        <h2 style="margin:10px 0 4px">${correct} من ${total} صحيحة</h2>
        ${points !== undefined ? `<p class="ink-2">⭐ نقاطك في تحدّي الدقيقة: <b>${points}</b></p>` : ''}
        ${missed.length ? `
          <div class="replay-box">
            <b>${missed.length} ${missed.length === 1 ? 'كلمة تحتاج' : 'كلمات تحتاج'} مراجعة</b>
            <div class="missed-list">${missed.map((m) => `<span><b class="en-inline">${esc(m.term)}</b> <span class="small ink-2">${esc(m.arabic || '')}</span></span>`).join('')}</div>
            <a class="btn primary lg" href="${href({ mode: 'quiz', ids: missed.map((m) => m.uv_id).join(','), replay: 1 })}">${icon.repeat} تدرّب عليها الحين</a>
            <p class="tiny muted" style="margin-top:8px">ستعود هذه الكلمات أيضًا في خطتك خلال الأيام القادمة.</p>
          </div>`
          : `<p class="ink-2">${replay ? 'ممتاز — راجعت كل الكلمات اللي كانت تحتاج مراجعة.' : 'ممتاز! ستتباعد مراجعة هذه الكلمات.'}</p>`}
        <div class="btn-row" style="justify-content:center;margin-top:18px">
          ${params.source ? sourceActions(missed) : `${mode === 'games' ? `<a class="btn" href="${href({ ...base, mode: 'games', type: undefined })}">${icon.game} لعبة أخرى</a>` : ''}
          <a class="btn" href="${href(mode === 'games' ? { ...base, mode: 'games', ids: undefined, replay: undefined } : { mode: 'quiz' })}">${icon.repeat} ${mode === 'games' ? 'العب مجددًا' : 'جولة جديدة'}</a>
          <a class="btn ghost" href="#/practice">انتهيت</a>`}
        </div>
      </div>`;
  }

  // 🎉 the daily review / the streak rescue: a real «well done» screen
  async function reviewDone(correct, total) {
    let flame = '';
    if (params.rescue) {
      try { const st = await api.rescueStreak(); flame = `<p class="rv-flame">🔥 رجعت شعلتك — <b>${st.current}</b> ${st.current === 1 ? 'يوم' : 'أيام'} متتالية</p>`; } catch { /* ignore */ }
    }
    stage.innerHTML = `<div class="card rv-done">
      <div class="rv-check">${icon.check}</div>
      <h2>${params.review === 'lastday' && !params.rescue ? 'برافو عليك، حققت هدفك 🎉' : 'أحسنت! 🎉'}</h2>
      <p class="ink-2">${params.rescue ? 'رجّعت حماسك بتدريب بسيط.' : params.review === 'lastday' ? 'هذي كلمات أمس، ما تنحسب ضمن تدريبات اليوم.' : 'أنهيت مراجعة كلمات آخر يوم بنجاح.'}</p>
      ${flame}
      <div class="rv-score en-inline">${correct} / ${total}</div>
      <p class="tiny muted">أتقنت <b>${correct}</b> · يحتاج مراجعة <b>${total - correct}</b></p>
      <div class="divider"></div>
      ${params.review === 'lastday' && !params.rescue ? `${reviewNext ? `<a class="btn primary lg rv-btn" href="${reviewNext}">كمّل الباقي (${restLeft.n} كلمة) ←</a>` : ''}<a class="btn lg rv-btn" href="#/add">خلاص، نتعلم شي جديد</a>` : `${reviewNext ? `<a class="btn primary lg rv-btn" href="${reviewNext}">انتقل إلى مجموعة أخرى ←</a>` : ''}`}
      <a class="btn lg rv-btn" href="#/">العودة للرئيسية</a></div>`;
  }

  // End of a round on a video's words: back to the video, 15 more, or the hard ones again.
  function sourceActions(missed = []) {
    const back = `<a class="btn primary" href="#/source/${esc(params.source)}">↩ رجوع للمقطع</a>`;
    // more words of the SAME clip, until it has none left; then the round can start again from the top
    const more = `<a class="btn" href="${href({ ...base, vids: undefined, n: Date.now() })}">${clipLeft > 0 ? `➕ ${Math.min(state.config?.limits?.practice_size || 15, clipLeft)} كلمة أخرى من المقطع` : '🔁 خلّصت كلمات المقطع — ابدأ من جديد'}</a>`;
    const hard = missed.length ? `<a class="btn" href="${href({ ...base, vids: missed.map((m) => m.vocabulary_id).join(','), n: Date.now() })}">${icon.repeat} راجع الصعب (${missed.length})</a>` : '';
    return back + more + hard;
  }

  // Skip the "ready" screen when the learner already chose (today's session / replay).
  if (params.session || params.replay || params.vids || params.n || (params.ids && mode !== 'quiz') || mode === 'games') {
    start();
  } else {
    stage.innerHTML = `
      <div class="card ready-card">
        <div><b style="font-size:18px">${words.length} ${words.length === 1 ? 'كلمة جاهزة' : 'كلمات جاهزة'}</b>
          <p class="small ink-2" style="margin-top:4px">${focus === 'smart' && !label ? 'اخترناها لك: أخطاء حديثة أولًا، ثم المستحقة، ثم الصعبة، ثم الجديدة.' : ''}</p>
          <div class="word-peek en">${words.slice(0, 10).map((w) => `<span>${esc(w.term)}</span>`).join('')}</div></div>
        <div class="stack" style="gap:8px;justify-items:end">
          <button class="btn primary lg" id="go">ابدأ ←</button>
          ${mode === 'quiz' ? `<select class="input sm-select" id="type" aria-label="نوع الأسئلة">
            <option value="mixed">أسئلة متنوعة (مستحسن)</option>${GAME_ORDER.map((k) => [k, TYPES[k]]).map(([k, t]) => `<option value="${k}" ${k === type ? 'selected' : ''}>${t.name}</option>`).join('')}</select>` : ''}
        </div>
      </div>`;
    stage.querySelector('#go').addEventListener('click', start);
    stage.querySelector('#type')?.addEventListener('change', (e) => {
      location.hash = href({ ...base, type: e.target.value === 'mixed' ? undefined : e.target.value });
    });
  }
  return () => cleanup?.();
}
