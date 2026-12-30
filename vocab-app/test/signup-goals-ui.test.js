// Sign-up screen, guest reminder and the time goal — checked on the source (the browser run is in scripts/ui-smoke.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');

test('sign-up: no privacy note, and the friend/team code hides behind a small «عندك كود؟» at the bottom', async () => {
  const s = await read('public/js/pages/login.js');
  assert.ok(!s.includes('لا يراها غيرك'), 'the note is gone');
  assert.match(s, /id="refToggle"[^>]*>[^<]*<span[^>]*>🎟<\/span> عندك كود؟/);
  assert.match(s, /id="refRow"/);
  // the code box is outside the form fields and last in the card
  assert.ok(s.indexOf('id="refToggle"') > s.indexOf('</form>'), 'after the form');
  assert.ok(s.indexOf('id="refToggle"') > s.indexOf('رجوع للموقع'), 'after the other links');
});

test('guests: the normal home page (no forced «أضف»), and the sign-in banner only after 2 minutes', async () => {
  const onb = await read('public/js/help/onboarding.js');
  assert.match(onb, /isDone\(\) \|\| state\.user\?\.guest/);
  const app = await read('public/js/app.js');
  assert.match(app, /120000 - \(Date\.now\(\) - t0\)/);
  assert.ok(!app.includes('guestReminder'), 'the early toast is gone (the banner replaces it)');
});

test('goals: the time-on-site goal is off until switched on in «أهدافك», with its own target', async () => {
  const t = await read('public/js/pages/today.js');
  assert.match(t, /id="goalWatchOn"/);
  assert.match(t, /data-gn="watch"/);
  const g = await read('public/js/habit/goal.js');
  // off by default: only the two basics unless the learner switched «watch» on
  assert.match(g, /\['pass', 'practice', \.\.\.ORDER\.filter\(\(t\) => ADVANCED_GOALS\.includes\(t\) && adv\.includes\(t\)\)\]/);
  assert.match(g, /get\('goal\.adv', 'null'\)/);
});

test('add page: a title + YouTube link (what the share/copy button gives) opens the video; a stuck background job never stays on screen', async () => {
  const add = await read('public/js/pages/add.js');
  assert.match(add, /const linkInside = /);
  assert.match(add, /input\.addEventListener\('paste', \(\) => setTimeout\(tidyPasted, 0\)\)/);
  assert.match(add, /go\.addEventListener\('click', \(\) => \{ tidyPasted\(\);/);
  const jobs = await read('public/js/core/bg-jobs.js');
  assert.match(jobs, /setTimeout\(\(\) => job\.done\(\), 4 \* 60 \* 1000\)/);
  assert.match(jobs, /clearTimeout\(guard\)/);
});

test('«كلماتي ← تدرّب»: the games get the real word ids (a comment once swallowed the .map(...).join(",") and the link carried «[object Object]»)', async () => {
  const w = await read('public/js/pages/words.js');
  assert.match(w, /const ids = \(usingDefault\(\) \? defaultSet\(\)\.list : practiceSet\(\)\)\.map\(\(w\) => w\.uv_id\)\.slice\(0, mode === 'story' \? 30 : 1000\)\.join\(','\);/);
  // no line of the app code ends a call chain inside a // comment
  for (const f of ['public/js/pages/words.js', 'public/js/pages/practice.js', 'public/js/pages/today.js', 'public/js/pages/add.js']) {
    const src = await read(f);
    assert.ok(!/\)\s\/\/ [^\n]*\)\.(map|join|slice|filter)\(/.test(src), `${f}: a call chain continues inside a comment`);
  }
});
