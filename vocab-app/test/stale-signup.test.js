// A sign-up that was never confirmed must not block the address forever.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDatabase, startApp } from './helpers.js';

const db = freshDatabase('lexitube-stale-');
let app;
before(async () => { app = await startApp({ seed: false }); });
after(async () => { await app?.close(); db.cleanup(); });

test('an expired unconfirmed sign-up frees its email; a valid or confirmed one keeps it', async () => {
  const { run, get } = await import('../server/db/index.js');
  const { createGuest } = await import('../server/data/users.js');
  const { releaseStalePending } = await import('../server/services/signup.js');
  const put = (k, v) => run('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', k, v);

  const stale = (await createGuest()).id;
  await put('email-user:old@example.com', String(stale));
  await put(`email:${stale}`, 'old@example.com');
  await put(`verify:${stale}`, JSON.stringify({ h: 'x', exp: Date.now() - 1000, tries: 0 }));
  assert.equal(await releaseStalePending('old@example.com'), true);
  assert.equal(await get('SELECT value FROM app_settings WHERE key = ?', 'email-user:old@example.com'), undefined);
  assert.equal(await get('SELECT id FROM users WHERE id = ?', stale), undefined);

  const live = (await createGuest()).id;
  await put('email-user:live@example.com', String(live));
  await put(`verify:${live}`, JSON.stringify({ h: 'x', exp: Date.now() + 600000, tries: 0 }));
  assert.equal(await releaseStalePending('live@example.com'), false, 'the code is still valid');

  const real = (await createGuest()).id;
  await put('email-user:real@example.com', String(real)); // no verify key: a confirmed account
  assert.equal(await releaseStalePending('real@example.com'), false);
});
