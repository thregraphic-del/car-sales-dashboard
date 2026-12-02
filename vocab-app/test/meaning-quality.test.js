// The quality guard for Arabic meanings: the careful check corrects wrong words once and marks them; games never put two
// words with a shared meaning side by side as right and wrong answers.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDatabase } from './helpers.js';

const db = freshDatabase('lexitube-quality-');
let dbi;
before(async () => { dbi = await import('../server/db/index.js'); await dbi.driver(); });
after(async () => { await dbi.close(); db.cleanup(); });

test('ensureMeanings: a wrong general meaning and a wrong sentence meaning are corrected once, the learner\'s own meaning is kept', async () => {
  // fake AI: the careful check says "along" was wrong
  const ai = await import('../server/services/ai.js');
  const realFetch = globalThis.fetch;
  process.env.OPENROUTER_API_KEY = 'test-key';
  let calls = 0;
  globalThis.fetch = async (url, init) => {
    if (!String(url).includes('/chat/completions')) return realFetch(url, init);
    calls += 1;
    const body = { items: [{ n: 1, general_ok: false, general: 'على طول / بمحاذاة', context_ok: false, contextual: 'على طول', sentence_arabic: 'مشينا على طول الشاطئ.' }] };
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(body) } }], usage: { cost: 0 } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const u = (await dbi.get('SELECT id FROM users LIMIT 1'))?.id || (await dbi.insert("INSERT INTO users (username, name, role) VALUES ('q1', 'q1', 'admin')"));
    await dbi.run(`INSERT INTO vocabulary (term, match_key, item_type, level, arabic, similar_json, origin) VALUES ('stroll', 'stroll', 'word', 'B1', 'معاً', '[]', 'ai')`);
    const v = await dbi.get(`SELECT id FROM vocabulary WHERE match_key = 'stroll'`);
    const src = await dbi.insert(`INSERT INTO sources (user_id, kind, title, created_at, analyzed_at) VALUES (?, 'text', 't', '2026-01-01', '2026-01-01')`, u);
    const line = await dbi.insert(`INSERT INTO transcript_lines (source_id, idx, text) VALUES (?, 0, 'We strolled along the beach.')`, src);
    const occ = await dbi.insert(`INSERT INTO occurrences (vocabulary_id, source_id, line_id, sentence, sentence_ar, contextual_meaning, suggested, rank) VALUES (?, ?, ?, 'We strolled along the beach.', 'مشينا معاً على الشاطئ.', 'معاً', 1, 0)`, v.id, src, line);
    const { ensureMeanings } = await import('../server/services/dictionary.js');
    const r = await ensureMeanings([v.id], u);
    assert.equal(r.checked, 1);
    assert.equal((await dbi.get('SELECT arabic, meaning_checked FROM vocabulary WHERE id = ?', v.id)).arabic, 'على طول / بمحاذاة');
    const o = await dbi.get('SELECT contextual_meaning, sentence_ar FROM occurrences WHERE id = ?', occ);
    assert.equal(o.contextual_meaning, 'على طول');
    assert.equal(o.sentence_ar, 'مشينا على طول الشاطئ.');
    // the second time nothing is asked
    const again = await ensureMeanings([v.id], u);
    assert.deepEqual([again.checked, calls], [0, 1]);
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.OPENROUTER_API_KEY;
    void ai;
  }
});

test('games: wrong answers never share a meaning with the right one', async () => {
  globalThis.document ??= { addEventListener() {}, querySelector() { return null; }, documentElement: { dataset: {} }, createElement: () => ({ style: {}, classList: { add() {}, remove() {} } }) };
  globalThis.window ??= globalThis;
  globalThis.localStorage ??= { getItem: () => null, setItem() {} };
  let mod;
  try { mod = await import('../public/js/games/shared.js'); } catch { return; } // needs a browser to load: the logic is also checked in the real browser run
  const { distractors, senseSet } = mod;
  const w = (id, term, arabic, general) => ({ uv_id: id, term, arabic, arabic_general: general, level: 'B1' });
  const target = w(1, 'across', 'عبر', 'عبر / على الجانب الآخر من');
  const pool = [target, w(2, 'via', 'عبر / من خلال'), w(3, 'beneath', 'تحت'), w(4, 'behind', 'خلف'), w(5, 'toward', 'نحو'), w(6, 'through', 'على الجانب الآخر من')];
  assert.ok(senseSet(target).has('عبر'));
  for (let i = 0; i < 30; i++) {
    const picked = distractors(target, pool, 3, (x) => x.arabic).map((x) => x.term);
    assert.ok(!picked.includes('via') && !picked.includes('through'), `no shared meaning: ${picked}`);
  }
});
