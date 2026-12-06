// A learner cannot claim the owner's email through the settings route, and no promo code exists by default.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDatabase, startApp } from './helpers.js';

const db = freshDatabase('lexitube-owner-');
process.env.NETLIFY = 'true';
delete process.env.SESSION_SECRET;
delete process.env.SETUP_CODE;
delete process.env.PROMO_CODE;

let app;
const post = async (url, body, cookie) => {
  const res = await fetch(app.base + url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json(), cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
};
before(async () => { app = await startApp({ seed: false }); });
after(async () => { await app?.close(); db.cleanup(); delete process.env.NETLIFY; });

test('a learner cannot take the owner email and never becomes admin', async () => {
  await post('/api/auth/register', { username: 'first1', password: 'pw0123' }); // first account = admin (no email)
  const learner = await post('/api/auth/register', { username: 'learner1', password: 'pw0123' });
  assert.equal(learner.body.user.role, 'user');
  const { OWNER_EMAIL } = await import('../server/services/auth.js');
  const r = await post('/api/auth/email', { email: OWNER_EMAIL }, learner.cookie);
  assert.equal(r.status, 403);
  const login = await post('/api/auth/login', { username: 'learner1', password: 'pw0123' });
  assert.equal(login.body.user.role, 'user');
});

test('no built-in promo code', async () => {
  const { listCodes } = await import('../server/data/promo.js');
  assert.deepEqual(await listCodes(), []);
});
