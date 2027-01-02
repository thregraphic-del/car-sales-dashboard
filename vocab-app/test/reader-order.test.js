// The reader's background loaders read `alive` the moment they start. If `alive` is declared after them
// the read throws (a swallowed ReferenceError) and the rest of the transcript never loads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('reader: «alive» is declared before the background loaders that read it', async () => {
  const src = await readFile(new URL('../public/js/pages/reader.js', import.meta.url), 'utf8');
  const alive = src.indexOf('  let alive = true;');
  assert.ok(alive > 0, 'alive is declared');
  for (const name of ['const loadRest = async', 'const finishWords = async']) {
    const at = src.indexOf(name);
    assert.ok(at > 0, `${name} exists`);
    assert.ok(alive < at, `alive must come before ${name}`);
  }
  assert.equal(src.split('  let alive = true;').length - 1, 1, 'declared once');
});

test('reader: the keep-in-ideas bar never cancels touchstart/pointerdown (iOS then drops the tap)', async () => {
  const src = await readFile(new URL('../public/js/pages/reader.js', import.meta.url), 'utf8');
  assert.ok(!/selBar\.addEventListener\([^)]*(touchstart|pointerdown)[^)]*preventDefault/.test(src), 'no preventDefault on touchstart/pointerdown of selBar');
  assert.ok(!/\['mousedown', 'pointerdown', 'touchstart'\]/.test(src), 'the old loop that cancelled all three is gone');
});

test('reader: a translation step where «the AI did not answer» is asked again, never treated as the end of the translation', async () => {
  const src = await readFile(new URL('../public/js/pages/reader.js', import.meta.url), 'utf8');
  const at = src.indexOf('const translateOnce = async');
  assert.ok(at > 0);
  const body = src.slice(at, at + 900);
  assert.match(body, /r\.complete && r\.ai_error/, 'an AI error inside a «complete» answer is retried');
  assert.match(body, /Math\.min\(30000, 2500/, 'with a growing pause');
  assert.match(body, /retry_after_s/, 'and waits as long as the server says AI will be busy');
  // it also starts again whenever the learner reaches lines that are still missing, so it never stays stuck
  assert.match(src, /resumeTranslationNear\(lineId\)/, 'resumes near the playhead');
});

test('reader on a tablet: whole lines while they fit one row per side, short phrase rows (English opposite its own Arabic, same row) when they do not, and a steady glide', async () => {
  const src = await readFile(new URL('../public/js/pages/reader.js', import.meta.url), 'utf8');
  assert.match(src, /const TABLET = \(\) => .*pointer: coarse/);
  assert.match(src, /const WHOLE_LINES = \(\) => TABLET\(\) && !CHUNK_TABLET/, 'whole lines, unless they were measured too long');
  assert.match(src, /CHUNK_TABLET = true/, 'too long even at the smallest size: phrase rows');
  const css = await readFile(new URL('../public/css/app.css', import.meta.url), 'utf8');
  assert.match(css, /\.line\.current \.w-now \{ -webkit-text-stroke/, 'the spoken word is marked without changing its width (nothing re-wraps)');
  assert.doesNotMatch(css, /\.line\.current \.w-now \{[^}]*font-weight/, 'no bold on the spoken word: bold is wider and re-wrapped the line');
  assert.match(src, /const rows = WHOLE_LINES\(\) \? null/, 'no phrase rows on a tablet');
  assert.match(src, /WHOLE_LINES\(\)\) return; \/\/ \(tablets show whole lines/, 'no phrase alignment is prepared there');
  assert.match(src, /const glideLine = /);
  assert.match(src, /if \(scroll && WHOLE_LINES\(\)\) glideLine\(el, force\)/, 'every line change glides');
  assert.match(src, /style\.scrollBehavior = 'auto'/, 'the box\'s own smooth scrolling does not fight the steps');
});
