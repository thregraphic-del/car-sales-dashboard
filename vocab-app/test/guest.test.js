// 👤 Guests: try the site without an account, a small free trial, then sign up keeping everything.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDatabase, startApp } from './helpers.js';

const db = freshDatabase('lexitube-guest-');
process.env.NETLIFY = 'true';
delete process.env.SESSION_SECRET;
delete process.env.SETUP_CODE;
delete process.env.REGISTRATION_CODE;
delete process.env.REGISTRATION;

let app;
const call = async (method, url, body, cookie) => {
  const res = await fetch(app.base + url, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const set = res.headers.get('set-cookie');
  return { status: res.status, body: await res.json().catch(() => null), cookie: set ? set.split(';')[0] : null };
};
before(async () => { app = await startApp({ seed: false }); });
after(async () => { await app?.close(); db.cleanup(); delete process.env.NETLIFY; });

test('guests: allowed only after the administrator exists; trial limits; sign-up keeps the data', async () => {
  assert.equal((await call('GET', '/api/auth/status')).body.guest_allowed, false, 'no guests before the first (admin) account');
  assert.equal((await call('POST', '/api/auth/guest')).status, 403);
  await call('POST', '/api/auth/register', { username: 'owner1', password: 'pw0123' });
  assert.equal((await call('GET', '/api/auth/status')).body.guest_allowed, true);

  const g = await call('POST', '/api/auth/guest');
  assert.equal(g.status, 200);
  assert.equal(g.body.user.guest, true);
  const ck = g.cookie;
  assert.ok(ck);
  const st = (await call('GET', '/api/auth/status', null, ck)).body;
  assert.equal(st.logged_in, true);
  assert.equal(st.guest, true);

  // two texts are fine, the third asks to sign up (kindly, with a code the page understands)
  const text = 'Learning a new language takes patience and practice. Every day you remember a little more. Consistency matters more than talent.';
  assert.equal((await call('POST', '/api/sources/text', { text }, ck)).status, 200);
  const s2 = await call('POST', '/api/sources/text', { text: `${text} Second.` }, ck);
  assert.equal(s2.status, 200);
  const s3 = await call('POST', '/api/sources/text', { text: `${text} Third.` }, ck);
  assert.equal(s3.status, 403);
  assert.equal(s3.body.code, 'guest_limit');

  // words: up to 10, the 11th asks to sign up
  const terms = ['patience', 'practice', 'remember', 'consistency', 'talent', 'improve', 'habit', 'focus', 'effort', 'progress', 'achieve'];
  for (const [i, term] of terms.entries()) {
    const r = await call('POST', '/api/import/save', { items: [{ term, arabic: 'كلمة' }] }, ck);
    if (i < 10) assert.equal(r.status, 200, term);
    else { assert.equal(r.status, 403); assert.equal(r.body.code, 'guest_limit'); }
  }
  const before = (await call('GET', '/api/words', null, ck)).body.length;
  assert.equal(before, 10);

  // sign up as the guest: same learner, everything kept; the guest session is replaced
  const up = await call('POST', '/api/auth/register', { username: 'was_guest', password: 'ano123' }, ck);
  assert.equal(up.status, 200);
  assert.equal(up.body.user.id, g.body.user.id);
  assert.equal(up.body.user.guest, false);
  const ck2 = up.cookie;
  assert.equal((await call('GET', '/api/words', null, ck2)).body.length, before);
  assert.equal((await call('GET', '/api/auth/status', null, ck)).body.logged_in, false, 'the old guest cookie no longer works');
  // no more trial limits
  assert.equal((await call('POST', '/api/sources/text', { text: `${text} Fourth.` }, ck2)).status, 200);
});

test('boot: signed out → only the sign-in state; a guest → the app data too', async () => {
  const out = await call('GET', '/api/boot?today=1');
  assert.equal(out.status, 200);
  assert.equal(out.body.auth.logged_in, false);
  assert.equal(out.body.config, undefined, 'nothing private before signing in');
  const g = await call('POST', '/api/auth/guest');
  const inn = await call('GET', '/api/boot?today=1', null, g.cookie);
  assert.equal(inn.body.auth.logged_in, true);
  assert.equal(inn.body.config.user.guest, true);
  assert.ok(Array.isArray(inn.body.groups) && inn.body.today);
});

test('control panel: maintenance mode stops everybody but the owner; a blocked account is refused', async () => {
  const owner = await call('POST', '/api/auth/login', { username: 'owner1', password: 'pw0123' });
  assert.equal(owner.status, 200);
  const g = await call('POST', '/api/auth/guest');
  assert.equal((await call('GET', '/api/words', null, g.cookie)).status, 200);
  await call('PUT', '/api/admin/config', { key: 'site.maintenance', value: true }, owner.cookie);
  const stopped = await call('GET', '/api/words', null, g.cookie);
  assert.equal(stopped.status, 503);
  assert.equal(stopped.body.code, 'maintenance');
  assert.equal((await call('GET', '/api/words', null, owner.cookie)).status, 200, 'the owner still works');
  assert.equal((await call('GET', '/api/boot', null, g.cookie)).status, 200, 'the boot still answers');
  await call('DELETE', '/api/admin/config/site.maintenance', null, owner.cookie);
  assert.equal((await call('GET', '/api/words', null, g.cookie)).status, 200);
  // block the guest
  const uid = (await call('GET', '/api/auth/status', null, g.cookie)).body.user.id;
  await call('POST', `/api/admin/users/${uid}`, { action: 'block' }, owner.cookie);
  assert.equal((await call('GET', '/api/words', null, g.cookie)).body.code, 'blocked');
  await call('POST', `/api/admin/users/${uid}`, { action: 'unblock' }, owner.cookie);
  assert.equal((await call('GET', '/api/words', null, g.cookie)).status, 200);
});
