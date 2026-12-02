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
  assert.match(body, /sleep\(Math\.min\(30000/, 'with a growing pause');
});
