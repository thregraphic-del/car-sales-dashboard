// The sign-up code: a visitor (not signed in) can confirm it, and it never signs anybody into an account without the right code.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import nodemailer from 'nodemailer';
import { freshDatabase, startApp } from './helpers.js';

const db = freshDatabase('lexitube-verify-');
delete process.env.SESSION_SECRET;
delete process.env.SETUP_CODE;
process.env.NETLIFY = 'true';
process.env.GMAIL_USER = 'sender@example.test';
process.env.GMAIL_APP_PASSWORD = 'test-app-password';
const sent = [];
nodemailer.createTransport = () => ({ sendMail: async (m) => { sent.push(m); } }); // no real mail leaves the test
const lastCode = () => /\d{6}/.exec(sent.at(-1).text)[0];

let app;
const post = async (url, body, cookie) => {
  const res = await fetch(app.base + url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json(), cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
};
before(async () => { app = await startApp({ seed: false }); });
after(async () => {
  await app?.close();
  db.cleanup();
  for (const k of ['NETLIFY', 'GMAIL_USER', 'GMAIL_APP_PASSWORD']) delete process.env[k];
});

test('a visitor confirms the code and is signed in; no code opens a confirmed account', async () => {
  const reg = await post('/api/auth/register', { email: 'a@example.test', password: 'pw0123' });
  assert.equal(reg.body.verify, true);
  const code = lastCode();
  const ok = await post('/api/auth/verify', { email: 'a@example.test', code });
  assert.equal(ok.status, 200, ok.body.error);
  assert.ok(ok.cookie);
  const guest = await post('/api/auth/guest', {});
  for (const cookie of [undefined, guest.cookie]) {
    const again = await post('/api/auth/verify', { email: 'a@example.test', code: '000000' }, cookie);
    assert.equal(again.status, 400);
    assert.equal(again.cookie, '');
  }
});

test('five wrong tries leave the account unconfirmed; a reset by email confirms it', async () => {
  await post('/api/auth/register', { email: 'b@example.test', password: 'pw0123' });
  const code = lastCode();
  const wrong = code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i += 1) await post('/api/auth/verify', { email: 'b@example.test', code: wrong });
  assert.equal((await post('/api/auth/verify', { email: 'b@example.test', code })).status, 429);
  assert.equal((await post('/api/auth/login', { username: 'b@example.test', password: 'pw0123' })).status, 403);
  await post('/api/auth/forgot', { login: 'b@example.test' });
  const reset = await post('/api/auth/reset', { login: 'b@example.test', code: lastCode(), password: 'new123' });
  assert.equal(reset.status, 200, reset.body.error);
  assert.equal((await post('/api/auth/login', { username: 'b@example.test', password: 'new123' })).status, 200);
});
