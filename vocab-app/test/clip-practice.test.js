// «تدرّب» at the end of a clip: only words OF the clip — the ones saved from it first, then its other new words — 15 at a time, no repeats.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDatabase, startApp } from './helpers.js';

const db = freshDatabase('lexitube-clip-');
let app;
const call = async (method, url, body) => {
  const res = await fetch(app.base + url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  return res.json();
};
before(async () => { app = await startApp({ seed: true }); });
after(async () => { await app?.close(); db.cleanup(); });

test('clip practice: saved-here words first, only clip words, no repeats, then it starts again', async () => {
  const list = await call('GET', '/api/sources');
  let src; let view;
  for (const s of list) { const v = await call('GET', `/api/sources/${s.id}`); if (v.items.filter((i) => i.arabic).length >= 6) { src = s; view = v; break; } }
  assert.ok(src, 'a seeded clip with at least 6 words');
  const clipIds = new Set([...view.items.map((i) => i.vocabulary_id), ...view.marks.map((m) => m.vocabulary_id)]); // its words + the saved words it mentions
  // save the LAST word of the clip: it must still come first (saved from this clip)
  const pick = view.items.filter((i) => i.arabic && !i.user_state).at(-1);
  await call('POST', '/api/words', { vocabulary_id: pick.vocabulary_id, occurrence_id: pick.occurrence_id });
  const fresh = await call('GET', `/api/sources/${src.id}`);
  const savedHere = fresh.items.filter((i) => i.saved_here).length;
  assert.ok(savedHere >= 1 && savedHere < clipIds.size, 'some words are saved from the clip, some are not');
  const first = await call('GET', `/api/practice?source_id=${src.id}&size=${savedHere}`);
  assert.equal(first.words.length, savedHere);
  assert.ok(first.words.every((w) => w.saved_here), 'the words saved from the clip come first');
  assert.ok(first.words.some((w) => w.vocabulary_id === pick.vocabulary_id));
  assert.ok(first.words.every((w) => clipIds.has(w.vocabulary_id)), 'nothing from outside the clip');
  assert.ok(first.distractors.every((w) => clipIds.has(w.vocabulary_id)), 'wrong answers come from the clip too');
  // the next round: never a word that was practised already
  const seen = first.words.map((w) => w.vocabulary_id).join(',');
  const second = await call('GET', `/api/practice?source_id=${src.id}&size=3&seen=${seen}`);
  assert.ok(second.words.every((w) => !first.words.some((f) => f.vocabulary_id === w.vocabulary_id)), 'no repeats');
  // everything practised → it starts again (never an empty round)
  const all = [...clipIds].filter((id) => view.items.find((i) => i.vocabulary_id === id && i.arabic)).join(',');
  const again = await call('GET', `/api/practice?source_id=${src.id}&size=3&seen=${all}`);
  assert.equal(again.words.length, 3);
});

test('clip practice: a word saved EARLIER that is mentioned in the clip is part of it (known before)', async () => {
  const mine = (await call('GET', '/api/words')).find((w) => /^[a-z]{5,}$/.test(w.term));
  assert.ok(mine, 'a saved word');
  const text = Array.from({ length: 12 }, (_, i) => `0:${String(i * 4).padStart(2, '0')} Today we talk about ${mine.term} and also about the number ${i}.`).join('\n');
  const { source_id: id } = await call('POST', '/api/sources/youtube', { url: 'https://youtu.be/KKKKKKKKKKK', transcript: text });
  const p = await call('GET', `/api/practice?source_id=${id}&size=15`);
  assert.ok(p.words.some((w) => w.vocabulary_id === mine.vocabulary_id), 'the word known from before comes up because the clip mentions it');
  assert.ok(p.words.find((w) => w.vocabulary_id === mine.vocabulary_id).arabic, 'with its meaning');
});
