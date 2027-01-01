// A video's channel goes to «المفضلة» by itself: once, newest first, and never back after she removed it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDatabase, startApp } from './helpers.js';

const db = freshDatabase('lexitube-favch-');
let app;
const call = async (method, url, body) => {
  const res = await fetch(app.base + url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  return res.json().catch(() => null);
};
before(async () => { app = await startApp({ seed: true }); });
after(async () => { await app?.close(); db.cleanup(); });

test('favoriteChannel: saved once, newest first, and a removed channel stays removed', async () => {
  const { favoriteChannel } = await import('../server/services/sources.js');
  const me = (await call('GET', '/api/me'))?.id ?? 1;
  await favoriteChannel(me, 'AAAAAAAAAAA', 'First Channel', 'FirstCh');
  await favoriteChannel(me, 'BBBBBBBBBBB', 'Second Channel', 'SecondCh');
  await favoriteChannel(me, 'CCCCCCCCCCC', 'first channel', 'firstch'); // the same channel again: no duplicate
  const mine = (await call('GET', '/api/channels')).channels.filter((c) => c.kind === 'custom');
  assert.deepEqual(mine.map((c) => c.name), ['Second Channel', 'First Channel'], 'newest first, no duplicate');
  await call('POST', '/api/channels', { action: 'remove', id: '@secondch' });
  await favoriteChannel(me, 'DDDDDDDDDDD', 'Second Channel', 'SecondCh');
  const after2 = (await call('GET', '/api/channels')).channels.filter((c) => c.kind === 'custom').map((c) => c.name);
  assert.ok(!after2.includes('Second Channel'), 'a channel she removed is not put back');
});
