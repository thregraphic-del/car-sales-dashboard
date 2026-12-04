// The frontend has no build step, so a wrong import path only shows in the browser. This walks every file under public/js and checks that
// each relative import (static or dynamic) points at a file that exists — it would have caught a bad move at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = new URL('../public/js', import.meta.url).pathname;
const files = [];
(function walk(d) { for (const n of fs.readdirSync(d)) { const p = path.join(d, n); if (fs.statSync(p).isDirectory()) walk(p); else if (n.endsWith('.js')) files.push(p); } })(ROOT);
const IMPORT = /(?:from\s*|import\s*\(\s*|import\s+)(['"`])(\.{1,2}\/[^'"`?]+?\.js)(?:\?[^'"`]*)?\1/g;

test('every relative import in public/js points at an existing file', () => {
  const missing = [];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(IMPORT)) if (!fs.existsSync(path.resolve(path.dirname(f), m[2]))) missing.push(`${path.relative(ROOT, f)} → ${m[2]}`);
  }
  assert.deepEqual(missing, []);
});

test('the index page preloads only files that exist', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const missing = [...html.matchAll(/(?:href|src)="\/js\/([^"?]+)/g)].map((m) => m[1]).filter((p) => !fs.existsSync(path.join(ROOT, p)));
  assert.deepEqual(missing, []);
});
