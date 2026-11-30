// Reads a words spreadsheet (.xlsx) without extra libraries: the file is a zip
// with XML inside. Only the first sheet is read; the header row is found by its
// English column («Word», «English» or «term»), so title rows above it are fine.
import { inflateRawSync } from 'node:zlib';

export const XLSX_MAX_BYTES = 3 * 1024 * 1024;
export const XLSX_MAX_ROWS = 20000;

function zipEntries(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a zip');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map();
  for (let n = 0; n < count; n += 1) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory');
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28);
    const xlen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const loc = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    p += 46 + nlen + xlen + clen;
    const start = loc + 30 + buf.readUInt16LE(loc + 26) + buf.readUInt16LE(loc + 28);
    const raw = buf.subarray(start, start + csize);
    out.set(name, method === 8 ? inflateRawSync(raw) : raw);
  }
  return out;
}

const decode = (s) => s
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&amp;/g, '&');

const sharedStrings = (xml) => (xml ? [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)]
  .map((m) => [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => decode(t[1])).join('')) : []);

const colIndex = (letters) => [...letters].reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0) - 1;

/** Rows of the first sheet as arrays of text (empty cells are ''). */
export function sheetRows(buf) {
  const files = zipEntries(buf);
  const sheetName = [...files.keys()].filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort()[0];
  if (!sheetName) throw new Error('no sheet');
  const shared = sharedStrings(files.get('xl/sharedStrings.xml')?.toString('utf8'));
  const xml = files.get(sheetName).toString('utf8');
  const rows = [];
  for (const row of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells = [];
    for (const c of row[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const idx = colIndex(c[1]);
      const type = /t="(\w+)"/.exec(c[2])?.[1];
      const body = c[3] || '';
      let value = '';
      if (type === 'inlineStr') value = decode([...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(''));
      else if (type === 's') value = shared[Number(/<v>(\d+)<\/v>/.exec(body)?.[1])] ?? '';
      else value = decode(/<v>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? '');
      cells[idx] = value;
    }
    rows.push(Array.from(cells, (v) => v ?? ''));
  }
  return rows;
}

const FIELD_OF = {
  word: 'term', english: 'term', term: 'term',
  arabic: 'arabic', 'العربي': 'arabic', 'العربية': 'arabic',
  'cefr level': 'level', level: 'level',
  'part of speech': 'part_of_speech',
  'simple english': 'simple_english',
  topic: 'topic',
  example: 'sentence', 'example arabic': 'arabic_example', 'ترجمة المثال': 'arabic_example',
};

/** Word items (same shape as the words JSON export) from an .xlsx buffer. */
export function parseWordsXlsx(buf) {
  const rows = sheetRows(buf).slice(0, XLSX_MAX_ROWS + 50);
  const headerAt = rows.findIndex((r) => r.some((v) => ['word', 'english', 'term'].includes(String(v).trim().toLowerCase())));
  if (headerAt < 0) return [];
  const cols = {};
  rows[headerAt].forEach((h, i) => {
    const f = FIELD_OF[String(h).trim().toLowerCase()];
    if (f && cols[f] === undefined) cols[f] = i;
  });
  const get = (r, f) => (cols[f] === undefined ? '' : String(r[cols[f]] ?? '').trim());
  const items = [];
  for (const r of rows.slice(headerAt + 1)) {
    const term = get(r, 'term');
    if (!term) continue;
    const sentence = get(r, 'sentence');
    items.push({
      term,
      arabic: get(r, 'arabic') || null,
      level: get(r, 'level') || null,
      part_of_speech: get(r, 'part_of_speech') || null,
      simple_english: get(r, 'simple_english') || null,
      topic: get(r, 'topic') || null,
      item_type: 'word',
      examples: sentence ? [{ sentence, arabic: get(r, 'arabic_example') || null }] : [],
    });
    if (items.length >= XLSX_MAX_ROWS) break;
  }
  return items;
}
