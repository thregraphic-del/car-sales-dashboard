import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toXlsx } from '../server/lib/xlsx.js';
import { XLSX_COLUMNS } from '../server/data/export.js';
import { parseWordsXlsx } from '../server/lib/xlsx-read.js';

test('reads back our own words export (title row, Word column, examples)', () => {
  const rows = [
    { Word: 'run', Arabic: 'يركض', 'CEFR Level': 'A1', 'Part of Speech': 'verb', Example: 'I run daily.', 'Example Arabic': 'أركض يوميا', Topic: 'sport' },
    { Word: 'cat', Arabic: 'قطة', 'CEFR Level': '', 'Part of Speech': 'noun', Example: '', 'Example Arabic': '' },
  ];
  const buf = toXlsx(rows, XLSX_COLUMNS, 'كلماتي', { countLabel: 'عدد الكلمات', rowNumbers: true });
  const items = parseWordsXlsx(buf);
  assert.equal(items.length, 2);
  assert.equal(items[0].term, 'run');
  assert.equal(items[0].arabic, 'يركض');
  assert.equal(items[0].level, 'A1');
  assert.deepEqual(items[0].examples, [{ sentence: 'I run daily.', arabic: 'أركض يوميا' }]);
  assert.deepEqual(items[1].examples, []);
});

test('rejects a non-zip file and a sheet without a Word column', () => {
  assert.throws(() => parseWordsXlsx(Buffer.from('hello')));
  const buf = toXlsx([{ Arabic: 'x' }], [{ key: 'Arabic', title: 'العربي' }], 'x');
  assert.deepEqual(parseWordsXlsx(buf), []);
});
