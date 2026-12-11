// ✉️ Sign-up protection: a few new accounts per address a day, and a 6-digit code that must be right (five tries at most).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { freshDatabase, startApp } from './helpers.js';

const db = freshDatabase('lexitube-signup-');
delete process.env.SESSION_SECRET;
delete process.env.OPENROUTER_API_KEY;
process.env.NETLIFY = 'true'; // production mode: accounts and sign-in are on
process.env.SETUP_CODE = 'test-setup-code';
let app;
before(async () => { app = await startApp({ seed: false }); });
after(async () => { await app?.close(); db.cleanup(); });

test('one address opens at most 3 new accounts a day', async () => {
  const { signupAllowed, SIGNUPS_PER_ADDRESS_PER_DAY } = await import('../server/services/signup.js');
  for (let i = 0; i < SIGNUPS_PER_ADDRESS_PER_DAY; i += 1) await signupAllowed('203.0.113.7');
  await assert.rejects(() => signupAllowed('203.0.113.7'), (e) => e.status === 429);
  await signupAllowed('198.51.100.9'); // another address is not affected
});

test('the confirmation code: right one passes; five wrong tries cancel it', async () => {
  const { checkVerify } = await import('../server/services/signup.js');
  const { run } = await import('../server/db/index.js');
  const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
  await run("INSERT INTO app_settings (key, value) VALUES ('verify:42', ?)", JSON.stringify({ h: sha('42:123456'), exp: Date.now() + 60000, tries: 0 }));
  await assert.rejects(() => checkVerify(42, '000000'), (e) => e.status === 400);
  assert.equal(await checkVerify(42, '123456'), true);
  await assert.rejects(() => checkVerify(42, 'anything'), (e) => e.status === 400, 'nothing pending is never a pass');
  await run("INSERT INTO app_settings (key, value) VALUES ('verify:43', ?)", JSON.stringify({ h: sha('43:654321'), exp: Date.now() + 60000, tries: 0 }));
  for (let i = 0; i < 5; i += 1) await assert.rejects(() => checkVerify(43, '000000'));
  await assert.rejects(() => checkVerify(43, '654321'), (e) => e.status === 429, 'cancelled after five wrong tries');
});

test('sign-up with an email and a password only; the same email signs in', async () => {
  const post = (url, body) => fetch(app.base + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  await post('/api/auth/register', { code: 'test-setup-code', email: 'owner.only@example.com', password: '1234' }); // the first account is the owner (setup code)
  const r = await post('/api/auth/register', { email: 'only.email@example.com', password: '1234' });
  assert.equal(r.status, 200, await r.clone().text());
  const body = await r.json();
  assert.equal(body.user.username.startsWith('learner'), true, 'a login name is made for the account');
  const again = await post('/api/auth/login', { username: 'only.email@example.com', password: '1234' });
  assert.equal(again.status, 200);
});

test('the owner email gets the owner role when it signs in (other accounts do not)', async () => {
  const { get } = await import('../server/db/index.js');
  const post = (url, body) => fetch(app.base + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const r = await post('/api/auth/register', { email: 'thregraphic@gmail.com', password: '1234' });
  assert.equal(r.status, 200, await r.clone().text());
  const u = (await r.json()).user;
  assert.equal((await get('SELECT role FROM users WHERE id = ?', u.id)).role, 'admin');
  const other = await post('/api/auth/register', { email: 'someone.else@example.com', password: '1234' });
  const o = (await other.json()).user;
  assert.equal((await get('SELECT role FROM users WHERE id = ?', o.id)).role, 'user');
});

test('an account can be deleted by its owner (password and the word «حذف»), with everything in it', async () => {
  const { get } = await import('../server/db/index.js');
  const r = await fetch(app.base + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'gone.soon@example.com', password: '1234' }) });
  const u = (await r.json()).user;
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const bad = await fetch(app.base + '/api/auth/delete-account', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify({ password: '1234', confirm: 'لا' }) });
  assert.equal(bad.status, 400);
  const ok = await fetch(app.base + '/api/auth/delete-account', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify({ password: '1234', confirm: 'حذف' }) });
  assert.equal(ok.status, 200, await ok.clone().text());
  assert.equal(await get('SELECT id FROM users WHERE id = ?', u.id), undefined);
  assert.equal(await get('SELECT value FROM app_settings WHERE key = ?', 'email-user:gone.soon@example.com'), undefined, 'the email is free again');
});
