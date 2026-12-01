// A new video opens at once: the first minute's words now, the rest in steps (wordsStep).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDatabase, startApp } from './helpers.js';

const db = freshDatabase('lexitube-fast-');
let app;
async function call(method, url, body) {
  const res = await fetch(app.base + url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, body: json };
}

before(async () => { app = await startApp({ seed: false }); });
after(async () => { await app?.close(); db.cleanup(); });

const LINES = Array.from({ length: 40 }, (_, i) => {
  const s = i * 10; // ten seconds apart: the first minute is about six lines
  const m = Math.floor(s / 60);
  const sec = String(s % 60).padStart(2, '0');
  return `${m}:${sec} Honestly I was reluctant to quit and we take so much for granted every single day number ${i}.`;
}).join('\n');

test('a new video is saved with the first minute’s words; the rest is pending and then completes', async () => {
  const r = await call('POST', '/api/sources/youtube', { url: 'https://youtu.be/BBBBBBBBBBB', transcript: LINES });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const id = r.body.source_id;
  const first = (await call('GET', `/api/sources/${id}`)).body;
  assert.equal(first.source.words_pending, true);
  assert.equal(first.lines.length, 40, 'all lines are kept');
  let done = false;
  for (let i = 0; i < 5 && !done; i += 1) {
    const s = await call('POST', `/api/sources/${id}/words-step`, {});
    assert.equal(s.status, 200);
    done = s.body.done;
  }
  assert.ok(done, 'the rest of the words finish in a few steps');
  const later = (await call('GET', `/api/sources/${id}`)).body;
  assert.equal(later.source.words_pending, false);
});
