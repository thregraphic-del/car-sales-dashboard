// /api/import — the "Add" box: preview, optional AI completion, save.
import { Router } from 'express';
import { config } from '../config.js';
import { wrap, idList } from '../http.js';
import { httpError } from '../lib/errors.js';
import * as importer from '../services/import-words.js';
import { analyzeText } from '../services/sources.js';
import { sourceView } from '../data/sources.js';
import { guardGuest } from '../lib/guest.js';
import { parseWordsXlsx, XLSX_MAX_BYTES } from '../lib/xlsx-read.js';

const router = Router();

router.post('/preview', wrap(async (req) => {
  const text = String(req.body?.text || '');
  if (!text.trim()) throw httpError(400, 'الصق كلمات أو نصًا أولًا.');
  if (text.length > config.limits.importTextChars) throw httpError(413, 'النص طويل جدًا. قسّمه إلى أجزاء أصغر.');
  return importer.preview(text, req.userId, { defer: req.body?.defer === true });
}));

// Keeps a pasted text in «نصوصي» (after its words were shown). Same rules as a text pasted at once.
router.post('/text', wrap(async (req) => {
  const text = String(req.body?.text || '');
  if (!text.trim()) throw httpError(400, 'الصق نصًا أولًا.');
  if (text.length > config.limits.importTextChars) throw httpError(413, 'النص طويل جدًا. قسّمه إلى أجزاء أصغر.');
  const { source_id } = await analyzeText(text, req.userId);
  const view = await sourceView(source_id, req.userId);
  return { source: { id: source_id, title: view.source.title, items: view.items.length } };
}));

router.post('/enrich', wrap(async (req) => {
  const items = req.body?.items;
  if (!Array.isArray(items)) throw httpError(400, 'items must be an array');
  return importer.enrich(items.slice(0, importer.ENRICH_BATCH));
}));

// An Excel words file → items; nothing is saved here (the page saves them in batches).
router.post('/xlsx', wrap(async (req) => {
  const data = String(req.body?.file || '');
  const b64 = data.includes(',') ? data.slice(data.indexOf(',') + 1) : data;
  const buf = Buffer.from(b64, 'base64');
  if (!buf.length) throw httpError(400, 'الملف فاضي.');
  if (buf.length > XLSX_MAX_BYTES) throw httpError(413, 'الملف كبير. الحد ٦٠٠ كيلوبايت.');
  let items;
  try { items = parseWordsXlsx(buf); } catch { throw httpError(400, 'ما قدرنا نقرأ ملف Excel. احفظيه كـ xlsx من Excel وجرّبي مرة ثانية.'); }
  if (!items.length) throw httpError(400, 'ما لقينا عمود الكلمات (Word أو English) في أول الجدول.');
  return { items };
}));

router.post('/save', wrap(async (req) => {
  const items = req.body?.items;
  if (!Array.isArray(items)) throw httpError(400, 'items must be an array');
  if (items.length > config.limits.importItems) throw httpError(413, `احفظ ${config.limits.importItems} كلمة في كل مرة على الأكثر.`);
  await guardGuest(req.user, 'words', items.length);
  return { results: await importer.save(items, { groupIds: idList(req.body?.group_ids, 50) }, req.userId) };
}));

export default router;
