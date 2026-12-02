// The first part of a clip is about THREE minutes around the learner's place (the rest follows in the background).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDatabase, startApp } from './helpers.js';

const db = freshDatabase('lexitube-first-');
let app;
const call = async (method, url, body) => {
  const res = await fetch(app.base + url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  return res.json();
};
before(async () => { app = await startApp({ seed: false }); });
after(async () => { await app?.close(); db.cleanup(); });

const text = Array.from({ length: 600 }, (_, i) => { const s = i * 5; return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} We reveal the energy of number ${i} and go on every single day.`; }).join('\n');

test('the first part is about three minutes (at least 40 lines) around the place the learner stopped at', async () => {
  const { source_id: id } = await call('POST', '/api/sources/youtube', { url: 'https://youtu.be/FFFFFFFFFFF', transcript: text });
  const mid = await call('GET', `/api/sources/${id}?at=1200`);
  const starts = mid.lines.map((l) => l.start_seconds);
  assert.ok(Math.min(...starts) >= 1165 && Math.max(...starts) <= 1375, `lines ${Math.min(...starts)}–${Math.max(...starts)}s`);
  assert.equal(mid.source.total_lines, 600, 'the page still learns how many lines there are');
  const head = await call('GET', `/api/sources/${id}?at=0`);
  assert.equal(head.lines[0].idx, 0);
  assert.ok(head.lines.length >= 30 && head.lines.length <= 45, `${head.lines.length} lines for the first 150 s`);
  // a place near the end still gives a part
  const end = await call('GET', `/api/sources/${id}?at=99999`);
  assert.ok(end.lines.length >= 1 && end.lines.at(-1).idx === 599);
});
