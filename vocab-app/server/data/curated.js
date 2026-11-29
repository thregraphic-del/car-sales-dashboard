// 🎬 Curated videos: the owner's list, shown to everyone in «مصادر التعلم». A video someone shares waits in a queue
// until the owner publishes it with a category. Stored as one small JSON setting (no extra cost per request).
import { get, run } from '../db/index.js';
import { parseYoutubeId, oembed } from '../lib/youtube.js';
import { httpError } from '../lib/errors.js';

export const CATEGORIES = ['مغامرات', 'أعمال', 'سفر', 'طعام', 'رياضة', 'تقنية', 'أخبار', 'حياة يومية', 'تعليم', 'علوم'];
const KEY = 'curated';
const SHARES_PER_DAY = 5;
const clean = (s, n = 120) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

async function load() {
  try { const v = JSON.parse((await get('SELECT value FROM app_settings WHERE key = ?', KEY))?.value || '{}'); return { videos: v.videos || [], queue: v.queue || [] }; } catch { return { videos: [], queue: [] }; }
}
async function save(state) {
  await run('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', KEY, JSON.stringify(state));
}

export async function publishedList() {
  const { videos } = await load();
  return { categories: CATEGORIES, videos: videos.map(({ id, title, channel, category }) => ({ id, title, channel, category })) };
}

/** A learner shares a video: it waits in the owner's queue (a few a day per learner). */
export async function share(userId, url, category) {
  const id = parseYoutubeId(String(url || ''));
  if (!id) throw httpError(400, 'الرابط غير صحيح. الصقي رابط فيديو يوتيوب.');
  if (!CATEGORIES.includes(category)) throw httpError(400, 'اختاري التصنيف.');
  const day = new Date().toISOString().slice(0, 10);
  const rk = `share:${userId}:${day}`;
  const used = Number((await get('SELECT value FROM app_settings WHERE key = ?', rk))?.value) || 0;
  if (used >= SHARES_PER_DAY) throw httpError(429, 'شاركتي فيديوهات كثير اليوم. جرّبي بكرة.');
  await run('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', rk, String(used + 1));
  const meta = await oembed(id).catch(() => null);
  const title = clean(meta?.title) || id;
  const state = await load();
  if (state.queue.some((q) => q.id === id) || state.videos.some((v) => v.id === id)) return { ok: true, duplicate: true };
  state.queue.push({ id, title, channel: clean(meta?.author_name, 60), category, at: new Date().toISOString() });
  await save(state);
  return { ok: true };
}

export async function adminView() { return load(); }

export async function publish(id, category) {
  if (!CATEGORIES.includes(category)) throw httpError(400, 'اختاري التصنيف.');
  const state = await load();
  const item = state.queue.find((q) => q.id === id);
  if (!item) throw httpError(404, 'الفيديو ما عاد في القائمة.');
  state.queue = state.queue.filter((q) => q.id !== id);
  state.videos = [{ ...item, category, published_at: new Date().toISOString() }, ...state.videos.filter((v) => v.id !== id)];
  await save(state);
  return state;
}

export async function reject(id) {
  const state = await load();
  state.queue = state.queue.filter((q) => q.id !== id);
  await save(state);
  return state;
}

export async function unpublish(id) {
  const state = await load();
  state.videos = state.videos.filter((v) => v.id !== id);
  await save(state);
  return state;
}
