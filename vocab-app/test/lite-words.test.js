// ⚡ The light word list must give the SAME numbers as the full one for the home page, the stats, the plan and the groups.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDatabase, startApp } from './helpers.js';

const db = freshDatabase('lexitube-lite-');
delete process.env.SESSION_SECRET;
delete process.env.OPENROUTER_API_KEY;
let app;
before(async () => { app = await startApp({ seed: true }); });
after(async () => { await app?.close(); db.cleanup(); });

const FIELDS = ['uv_id', 'term', 'level', 'status', 'due', 'difficult', 'saved_at', 'group_ids', 'review_count', 'mastery', 'difficulty', 'next_review_at', 'last_wrong_at', 'interval_days'];

test('the light list and the full list agree on everything the home page, the stats and the groups use', async () => {
  await fetch(app.base + '/api/words'); // the local learner is created on the first request
  const { listWords, listWordsLite } = await import('../server/data/words.js');
  const { stats } = await import('../server/data/learning.js');
  const full = await listWords(1);
  const lite = await listWordsLite(1);
  assert.equal(lite.length, full.length, 'same number of words');
  const pick = (w) => Object.fromEntries(FIELDS.map((k) => [k, w[k]]));
  assert.deepEqual(lite.map(pick), full.map(pick));
  const a = await stats(1, full); const b = await stats(1, lite);
  assert.deepEqual({ ...a, attention: null }, { ...b, attention: null });
  assert.deepEqual(a.attention.map((w) => w.uv_id), b.attention.map((w) => w.uv_id));
});
