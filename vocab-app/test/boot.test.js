// Opening the site is ONE request: /api/boot carries what /api/auth/status, /api/config, /api/groups and /api/today do.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDatabase, startApp } from './helpers.js';

const db = freshDatabase('lexitube-boot-');
let app;
const get = async (url) => (await fetch(app.base + url)).json();

before(async () => { app = await startApp({ seed: true }); });
after(async () => { await app?.close(); db.cleanup(); });

test('boot: carries the same answers as the separate requests', async () => {
  const boot = await get('/api/boot?today=1');
  assert.equal(boot.auth.logged_in, true);
  assert.deepEqual(boot.auth.required, (await get('/api/auth/status')).required);
  assert.equal(boot.config.user.id, (await get('/api/config')).user.id);
  assert.deepEqual(boot.groups, await get('/api/groups'));
  assert.deepEqual(Object.keys(boot.today).sort(), Object.keys(await get('/api/today')).sort());
});

test('boot: today only when asked for (other pages do not pay for it)', async () => {
  const boot = await get('/api/boot');
  assert.equal(boot.today, null);
  assert.ok(boot.config && Array.isArray(boot.groups));
});
