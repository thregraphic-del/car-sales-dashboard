// 📺 The channels suggested in «أضف» (by field), as the owner arranges them. Nothing is stored until she saves: then her list
// (fields in her order, channels in her order) replaces the built-in one for everybody; «الافتراضي» deletes it and the built-in list is back.
// A field is { k, n, c: [[name, handle, level, note?]] } — the same shape the page ships with (public/js/add/channel-fields.js).
import { get, run } from '../db/index.js';
import { httpError } from '../lib/errors.js';

const KEY = 'suggest:fields';
const txt = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** The owner's list, or null when she has not changed anything (the page then uses the built-in list). */
export async function getOverride() {
  try { const v = JSON.parse((await get('SELECT value FROM app_settings WHERE key = ?', KEY))?.value || 'null'); return Array.isArray(v) && v.length ? v : null; } catch { return null; }
}

export function clean(fields) {
  if (!Array.isArray(fields)) throw httpError(400, 'القائمة غير صحيحة.');
  if (fields.length > 40) throw httpError(400, 'الحد الأعلى ٤٠ مجالًا.');
  const seen = new Set();
  const out = fields.map((f, i) => {
    const n = txt(f?.n, 40);
    if (!n) throw httpError(400, `اكتبي اسم المجال رقم ${i + 1}.`);
    let k = txt(f?.k, 30).replace(/[^\w-]/g, '') || `f${Date.now().toString(36)}${i}`;
    while (seen.has(k)) k = `${k}x`;
    seen.add(k);
    const handles = new Set();
    const c = (Array.isArray(f?.c) ? f.c : []).slice(0, 120).map((x) => [txt(x?.[0], 60), txt(x?.[1], 60).replace(/^@/, '').replace(/[^\w.-]/g, ''), [1, 2, 3].includes(Number(x?.[2])) ? Number(x[2]) : 2, txt(x?.[3], 90)])
      .filter(([name, handle]) => name && handle && !handles.has(handle.toLowerCase()) && handles.add(handle.toLowerCase()))
      .map(([name, handle, level, note]) => (note ? [name, handle, level, note] : [name, handle, level]));
    return { k, n, c };
  });
  return out;
}

export async function saveOverride(fields) {
  const list = clean(fields);
  await run('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', KEY, JSON.stringify(list));
  return list;
}
export const resetOverride = () => run('DELETE FROM app_settings WHERE key = ?', KEY);
