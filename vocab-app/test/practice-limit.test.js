// The free plan trains 10 different words a day, then «كمّل بكرة / كمّل الحين»; a subscriber and the owner are not limited.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDatabase, startApp } from './helpers.js';

const db = freshDatabase('lexitube-practice-limit-');
process.env.NETLIFY = 'true';
delete process.env.SESSION_SECRET; delete process.env.SETUP_CODE; delete process.env.REGISTRATION_CODE; delete process.env.REGISTRATION;
let app; let dbi;
const call = async (method, url, body, cookie) => {
  const res = await fetch(app.base + url, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const set = res.headers.get('set-cookie');
  return { status: res.status, body: await res.json().catch(() => null), cookie: set ? set.split(';')[0] : null };
};
before(async () => { app = await startApp({ seed: false }); dbi = await import('../server/db/index.js'); });
after(async () => { await app?.close(); db.cleanup(); delete process.env.NETLIFY; });

test('practice: 10 different words a day on the free plan, then the limit card; a subscription lifts it', async () => {
  await call('POST', '/api/auth/register', { username: 'owner1', password: 'pw0123' });
  const u = await call('POST', '/api/auth/register', { username: 'learner@b.com', password: 'pw0123' });
  const ck = u.cookie;
  const uid = (await call('GET', '/api/auth/status', null, ck)).body.user?.id ?? (await dbi.get("SELECT id FROM users WHERE username = 'learner@b.com'")).id;
  // twelve saved words for this learner
  const ids = [];
  for (let i = 0; i < 12; i += 1) {
    await dbi.run("INSERT INTO vocabulary (term, match_key, item_type, level, arabic, similar_json, origin) VALUES (?, ?, 'word', 'A2', 'ك', '[]', 'ai')", `word${i}`, `word${i}`);
    const vid = (await dbi.get('SELECT id FROM vocabulary WHERE term = ?', `word${i}`)).id;
    ids.push(await dbi.insert("INSERT INTO user_vocabulary (user_id, vocabulary_id, state, saved_at) VALUES (?, ?, 'saved', ?)", uid, vid, new Date().toISOString()));
  }
  const uv = ids.filter(Boolean);
  assert.equal(uv.length, 12, 'twelve words were created');
  for (let i = 0; i < 10; i += 1) assert.equal((await call('POST', '/api/review', { uv_id: uv[i], grade: 'good', source: 'flashcard' }, ck)).status, 200, `word ${i + 1} is allowed`);
  assert.equal((await call('POST', '/api/review', { uv_id: uv[0], grade: 'good', source: 'flashcard' }, ck)).status, 200, 'a word already trained today can be answered again');
  const over = await call('POST', '/api/review', { uv_id: uv[10], grade: 'good', source: 'flashcard' }, ck);
  assert.equal(over.status, 403);
  assert.equal(over.body.code, 'practice_limit');
  const set = await call('GET', '/api/practice', null, ck);
  assert.equal(set.status, 403);
  assert.equal(set.body.code, 'practice_limit');
  // a subscription lifts the limit
  await dbi.run("INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", `sub:${uid}`, JSON.stringify({ until: new Date(Date.now() + 86400000).toISOString() }));
  assert.equal((await call('POST', '/api/review', { uv_id: uv[10], grade: 'good', source: 'flashcard' }, ck)).status, 200);
});
