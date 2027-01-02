// A translation step whose AI answer is slow gets one more try with half of the lines, so a busy moment does not stop the translation.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDatabase } from './helpers.js';

const db = freshDatabase('lexitube-tr-retry-');
let dbi;
before(async () => { dbi = await import('../server/db/index.js'); await dbi.driver(); });
after(async () => { await dbi.close(); db.cleanup(); });

test('translateSource: a slow answer is retried with half of the batch', async () => {
  const realFetch = globalThis.fetch;
  process.env.OPENROUTER_API_KEY = 'test-key';
  const asked = [];
  globalThis.fetch = async (url, init) => {
    if (!String(url).includes('/chat/completions')) return realFetch(url, init);
    const body = JSON.parse(init.body);
    const user = String(body.messages.at(-1).content);
    if (/subtitle editor/.test(String(body.messages[0].content))) return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ fixes: [] }) } }], usage: { cost: 0 } }), { status: 200, headers: { 'content-type': 'application/json' } }); // the meaning review: nothing to fix
    const nums = [...user.matchAll(/^\[?(\d+)[\].:)]/gm)].map((m) => Number(m[1]));
    asked.push(nums.length);
    if (asked.length === 1) throw Object.assign(new Error('slow'), { name: 'TimeoutError' });
    const lines = nums.map((n) => ({ i: n, ar: `ترجمة ${n} للجملة هذي` }));
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ lines }) } }], usage: { cost: 0 } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const u = (await dbi.get('SELECT id FROM users LIMIT 1'))?.id || (await dbi.insert("INSERT INTO users (username, name, role) VALUES ('t1', 't1', 'admin')"));
    const { saveSource } = await import('../server/data/sources.js');
    const lines = Array.from({ length: 20 }, (_, i) => ({ idx: i, start: i * 3, text: `This is sentence number ${i} of the clip.` }));
    const id = await saveSource({ kind: 'youtube', youtube_id: 'TTTTTTTTTTT', title: 'T', extractor: 'dictionary' }, lines, [], u);
    const { translateSource } = await import('../server/services/sources.js');
    const r = await translateSource(id, u, 0);
    assert.equal(asked.length, 2, 'asked twice');
    assert.ok(asked[1] < asked[0] || asked[0] <= 6, `the second try is smaller (${asked})`);
    assert.ok(!r.ai_error, `no error shown: ${r.ai_error}`);
    assert.ok((r.lines || []).length >= 1, 'some lines were translated');
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.OPENROUTER_API_KEY;
  }
});

test('translateSource: a busy AI (rate limit) is a passing problem — it says how long to wait, and the clip is not marked failed', async () => {
  const realFetch = globalThis.fetch;
  process.env.OPENROUTER_API_KEY = 'test-key';
  globalThis.fetch = async (url, init) => {
    if (!String(url).includes('/chat/completions')) return realFetch(url, init);
    return new Response(JSON.stringify({ error: { message: 'rate limited' } }), { status: 429, headers: { 'content-type': 'application/json' } });
  };
  try {
    const u = (await dbi.get('SELECT id FROM users LIMIT 1')).id;
    const { saveSource } = await import('../server/data/sources.js');
    const lines = Array.from({ length: 20 }, (_, i) => ({ idx: i, start: i * 3, text: `Another sentence number ${i} of the clip.` }));
    const id = await saveSource({ kind: 'youtube', youtube_id: 'RRRRRRRRRRR', title: 'R', extractor: 'dictionary' }, lines, [], u);
    const { translateSource } = await import('../server/services/sources.js');
    const first = await translateSource(id, u, 0);
    assert.ok(first.ai_error, 'the error is reported');
    assert.ok(first.retry_after_s > 0, `the page is told how long to wait (${first.retry_after_s})`);
    assert.notEqual((await dbi.get('SELECT translation_status AS s FROM sources WHERE id = ?', id)).s, 'failed', 'not marked failed');
    // while AI is paused after that, the next ask answers at once with the remaining wait
    const second = await translateSource(id, u, 0);
    assert.ok(second.retry_after_s > 0 && second.retry_after_s <= 60);
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.OPENROUTER_API_KEY;
  }
});

test('suspiciousTranslations: an English word spelled in Arabic letters («راديكالي» for radical) is asked again', async () => {
  const { suspiciousTranslations } = await import('../server/services/extractor.js');
  const lines = [{ idx: 0, text: 'might sound radical, but' }, { idx: 1, text: 'might sound radical, but' }];
  const bad = suspiciousTranslations(lines, new Map([[0, 'قد يبدو راديكاليًا'], [1, 'قد يبدو جذريًا']]));
  assert.ok(bad.has(0), 'the transliterated line is flagged');
  assert.ok(!bad.has(1), 'the proper Arabic word is fine');
});

test('translation review: a line whose meaning is wrong in context is replaced (soft = pampered, not weak), a broken "fix" is ignored', async () => {
  const realFetch = globalThis.fetch;
  process.env.OPENROUTER_API_KEY = 'test-key';
  const ok = (content) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }], usage: { cost: 0 } }), { status: 200, headers: { 'content-type': 'application/json' } });
  globalThis.fetch = async (url, init) => {
    if (!String(url).includes('/chat/completions')) return realFetch(url, init);
    const body = JSON.parse(init.body);
    if (/subtitle editor/.test(String(body.messages[0].content))) return ok({ fixes: [{ i: 1, ar: 'كان دائمًا يقول: أنتم مدلَّلون.' }, { i: 0, ar: 'still English words here' }] });
    return ok({ lines: [{ i: 0, ar: 'جيل والدي' }, { i: 1, ar: 'كان دائمًا يقول: أنتم ضعفاء.' }] });
  };
  try {
    (await import('../server/services/ai.js'))._resetAi(); // the test before left AI paused (busy)
    const { translateWithAi } = await import('../server/services/extractor.js');
    const out = await translateWithAi([{ idx: 0, text: "My dad's generation" }, { idx: 1, text: "was always like, y'all are soft." }], 'T');
    assert.equal(out.get(1), 'كان دائمًا يقول: أنتم مدلَّلون.', 'the corrected meaning is used');
    assert.equal(out.get(0), 'جيل والدي', 'a fix that leaves English words is ignored');
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.OPENROUTER_API_KEY;
  }
});
