// OpenRouter integration, with OpenRouter's HTTP API simulated locally.
// Proves: dictionary first, the sentence is sent, results are cached, offline
// fallback works, and the key never reaches the browser.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDatabase, startApp } from './helpers.js';

const db = freshDatabase('lexitube-or-');
delete process.env.SESSION_SECRET;
process.env.OPENROUTER_API_KEY = 'sk-or-test-not-a-real-key';
process.env.OPENROUTER_MODEL = 'test/model';

const realFetch = globalThis.fetch;
const calls = [];
// the careful meaning check (a second, separate call that corrects meanings once) is not an "explain" call
const isCheck = (c) => String(c.body?.messages?.[0]?.content || '').includes('careful bilingual English–Arabic lexicographer');
const explainCalls = () => calls.filter((c) => !isCheck(c)).length;
let mode = 'ok'; // ok | down | schema400
globalThis.fetch = async (url, opts) => {
  if (!String(url).startsWith('https://openrouter.ai/api/v1')) return realFetch(url, opts);
  const body = JSON.parse(opts.body);
  calls.push({ url: String(url), headers: opts.headers, body });
  if (mode === 'down') throw new TypeError('fetch failed');
  if (mode === 'schema400' && body.response_format?.type === 'json_schema') {
    return new Response(JSON.stringify({ error: { message: 'json_schema not supported' } }), { status: 400 });
  }
  const user = body.messages.at(-1).content;
  let content;
  if (/Clicked word:/.test(user)) {
    const word = user.match(/Clicked word: (.*)/)[1];
    content = {
      term: word.toLowerCase(), item_type: 'word', part_of_speech: 'noun', level: 'B2', band: 'useful', pronunciation: '/x/',
      arabic: 'إيرادات (في هذه الجملة)', arabic_general: 'إيرادات', simple_english: 'money a company earns', sentence_arabic: 'ترجمة الجملة',
      context_note: 'هنا تعني المال الذي تجنيه الشركة', topic: 'finance', example: 'Revenue grew by 10%.', example_arabic: 'نمت الإيرادات 10٪.',
      easy_example: 'Our revenue is up.', easy_example_arabic: 'إيراداتنا ارتفعت.', similar: [],
    };
  } else if (/<transcript>/.test(user)) {
    // AI word selection for one chunk: choose "health" in the first line given.
    const first = Number(user.match(/\[(\d+)\]/)[1]);
    content = {
      items: /health/.test(user) ? [{
        term: 'health', item_type: 'word', part_of_speech: 'noun', level: 'B1', band: 'useful', usefulness: 70, pronunciation: '/helθ/',
        arabic: 'الصحة (هنا)', arabic_general: 'صحة', simple_english: 'the condition of your body', line: first, topic: 'health',
      }] : [],
    };
  } else {
    // Subtitle translation: one Arabic line per numbered input line.
    content = { lines: [...user.matchAll(/\[(\d+)\]/g)].map((m) => ({ i: Number(m[1]), ar: `ترجمة ${m[1]}` })) };
  }
  return new Response(JSON.stringify({ choices: [{ message: { content: `\`\`\`json\n${JSON.stringify(content)}\n\`\`\`` }, finish_reason: 'stop' }] }), { status: 200 });
};

let app;
let base;
const call = async (url) => (await (await realFetch(base + url)).json());
const post = async (url, body = {}) => {
  const res = await realFetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};

before(async () => {
  app = await startApp();
  ({ base } = app);
});
after(async () => {
  await app?.close();
  globalThis.fetch = realFetch;
  db.cleanup();
});
beforeEach(async () => {
  calls.length = 0;
  mode = 'ok';
  (await import('../server/services/ai.js'))._resetAi();
});

async function demoLine(re) {
  const v = await call('/api/sources/1');
  return v.lines.find((l) => re.test(l.text));
}

test('config exposes provider and model, never the key', async () => {
  const cfg = await call('/api/config');
  assert.equal(cfg.ai.provider, 'openrouter');
  assert.equal(cfg.ai.model, 'test/model');
  assert.equal(cfg.ai.configured, true);
  assert.ok(!JSON.stringify(cfg).includes('sk-or-test'), 'API key must not be sent to the browser');
});

test('dictionary first: a word the dictionary fully knows does not call OpenRouter', async () => {
  const line = await demoLine(/reluctant/);
  const r = await call(`/api/lookup?line_id=${line.id}&word=reluctant`);
  assert.equal(r.found, true);
  assert.equal(calls.length, 0);
});

test('unknown word: OpenRouter gets the actual sentence; result is cached and stored', async () => {
  const line = await demoLine(/meetings/);
  const r = await call(`/api/lookup?line_id=${line.id}&word=meetings`);
  assert.equal(calls.length, 1);
  const sent = calls[0];
  assert.equal(sent.url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(sent.headers.Authorization, 'Bearer sk-or-test-not-a-real-key');
  assert.equal(sent.body.model, 'test/model');
  assert.match(sent.body.messages.at(-1).content, new RegExp(`Sentence: ${line.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  assert.equal(r.found, true);
  assert.equal(r.arabic, 'إيرادات (في هذه الجملة)', 'meaning in context');
  assert.equal(r.context_note, 'هنا تعني المال الذي تجنيه الشركة');
  assert.equal(r.level, 'B2');
  assert.equal(r.part_of_speech, 'noun');
  assert.equal(r.simple_english, 'money a company earns');
  assert.ok(r.examples.some((e) => e.sentence === 'Revenue grew by 10%.'));
  assert.equal(r.context_arabic, 'ترجمة الجملة');

  const again = await call(`/api/lookup?line_id=${line.id}&word=meetings`);
  assert.equal(explainCalls(), 1, 'second click: no new explain call');
  assert.equal(again.arabic, r.arabic);
});

test('"explain in this sentence" calls AI once for a dictionary word, then never again', async () => {
  const line = await demoLine(/prioritize/);
  const first = await call(`/api/lookup?line_id=${line.id}&word=prioritize`);
  assert.equal(calls.length, 0);
  assert.equal(first.can_explain, false, 'demo occurrence already has a contextual meaning');
  const other = await demoLine(/three most important tasks/);
  const r1 = await call(`/api/lookup?line_id=${other.id}&word=important`);
  assert.equal(calls.length, 1, 'basic words without a dictionary entry go to AI');
  const r2 = await call(`/api/lookup?line_id=${other.id}&vocabulary_id=${r1.vocabulary_id}&context=1`);
  assert.equal(explainCalls(), 1, 'already explained in this sentence → cached');
  assert.equal(r2.contextual, true);
});

test('OpenRouter down: lookup still works offline with a friendly message', async () => {
  mode = 'down';
  const line = await demoLine(/Write your three/);
  const r = await call(`/api/lookup?line_id=${line.id}&word=paper`);
  assert.equal(r.found, false);
  assert.equal(r.ai_error, 'شرح الذكاء الاصطناعي غير متاح — نستخدم القاموس المحلي.');
  const known = await call(`/api/lookup?line_id=${line.id}&word=reluctant`);
  assert.equal(known.found, true, 'dictionary keeps working');
  const cfg = await call('/api/config');
  assert.equal(cfg.ai.available, false, 'paused after a network failure');
});

test('models without JSON-schema support fall back to JSON mode', async () => {
  mode = 'schema400';
  const line = await demoLine(/first simple rule/);
  const r = await call(`/api/lookup?line_id=${line.id}&word=rule`);
  assert.equal(r.found, true);
  assert.deepEqual(calls.map((c) => c.body.response_format?.type), ['json_schema', 'json_object']);
});

const TRANSCRIPT = '0:01 I was reluctant to take my health for granted.\n0:09 We had to figure it out before the deadline came.';

test('video analysis is instant and offline-first; AI then refines it in chunks', async () => {
  const a = await post('/api/sources/youtube', { url: 'https://youtu.be/CCCCCCCCCCC', transcript: TRANSCRIPT });
  assert.equal(a.status, 200);
  assert.equal(calls.length, 0, 'analysis itself never waits for AI');
  const id = a.body.source_id;
  let v = await call(`/api/sources/${id}`);
  assert.equal(v.source.extractor, 'dictionary');
  assert.ok(v.items.length > 0);
  assert.ok(!v.items.some((i) => i.term === 'health'));

  const r = await post(`/api/sources/${id}/refine`);
  assert.equal(r.body.done, true);
  assert.equal(r.body.added, 1);
  assert.equal(calls.length, 1);
  v = await call(`/api/sources/${id}`);
  assert.equal(v.source.extractor, 'ai');
  const health = v.items.find((i) => i.term === 'health');
  assert.equal(health.arabic, 'الصحة (هنا)', 'meaning in this sentence');
  assert.equal(v.items[0].term, 'health', 'AI choices come first');
  const again = await post(`/api/sources/${id}/refine`);
  assert.equal(again.body.done, true);
  assert.equal(calls.length, 1, 'finished sources are not sent again');
});

test('OpenRouter down during refinement: the source keeps its dictionary words', async () => {
  const a = await post('/api/sources/youtube', { url: 'https://youtu.be/DDDDDDDDDDD', transcript: '0:01 Staying healthy is a priority for me.\n0:07 Prioritize sleep, and the rest gets easier.' });
  mode = 'down';
  const r = await post(`/api/sources/${a.body.source_id}/refine`);
  assert.equal(r.body.done, true);
  assert.equal(r.body.ai_error, 'شرح الذكاء الاصطناعي غير متاح — نستخدم القاموس المحلي.');
  const v = await call(`/api/sources/${a.body.source_id}`);
  assert.equal(v.source.extractor, 'dictionary');
  assert.ok(v.items.length > 0);
});

test('Arabic subtitles are translated chunk by chunk and stored once', async () => {
  const a = await post('/api/sources/youtube', { url: 'https://youtu.be/EEEEEEEEEEE', transcript: TRANSCRIPT });
  const id = a.body.source_id;
  const t = await post(`/api/sources/${id}/translation`);
  assert.equal(t.body.complete, true);
  assert.equal(t.body.done, 2);
  assert.equal(t.body.total, 2);
  const v = await call(`/api/sources/${id}`);
  assert.deepEqual(v.lines.map((l) => l.text_ar), ['ترجمة 0', 'ترجمة 1']);
  const n = calls.length;
  await post(`/api/sources/${id}/translation`);
  assert.equal(calls.length, n, 'already translated → no new call');
  assert.equal((await call(`/api/sources/${id}/translation`)).status, 'done');
});

test('imported words without details are completed by AI in small batches', async () => {
  const p = await post('/api/import/preview', { text: 'zorbify\nreluctant' });
  assert.equal(calls.length, 0, 'preview is instant');
  assert.ok(p.body.needs_ai >= 1);
  const e = await post('/api/import/enrich', { items: p.body.items });
  assert.equal(e.status, 200);
  assert.equal(e.body.items.length, 2);
});
