// ⏱ Daily watch minutes and the subscription state. The browser reports the seconds it played (once per pause, not on a timer);
// the server keeps one number per learner per day and refuses new clips when the day's limit is reached.
import { get, run } from '../db/index.js';

export const LIMIT_FREE_SEC = 10 * 60; // new learners and accounts without a subscription
export const LIMIT_SUB_SEC = 200 * 60; // subscribers
const MAX_REPORT_SEC = 3 * 3600; // one report can add at most 3 hours (guards against a wrong number)

/** The learner's day in Saudi time (the limit starts again at midnight there). */
export const dayOf = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(d);

const watchKey = (uid, day) => `watch:${uid}:${day}`;
const subKey = (uid) => `sub:${uid}`;

async function readJson(key, fallback) {
  try { return JSON.parse((await get('SELECT value FROM app_settings WHERE key = ?', key))?.value || 'null') ?? fallback; } catch { return fallback; }
}
async function writeJson(key, value) {
  await run('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));
}

export async function subscriptionOf(uid) {
  const s = await readJson(subKey(uid), null);
  const active = Boolean(s?.until && new Date(s.until).getTime() > Date.now());
  return { active, until: active ? s.until : null, since: active ? (s.since || null) : null, trial: Boolean(s?.trial) };
}

/** 🎯 The free plan trains 10 different words a day; a subscriber has no such limit. */
export const PRACTICE_FREE_WORDS = 10;
/** Different words trained today (Saudi day), and how many the free plan still allows. */
export async function practiceStatus(uid, now = new Date()) {
  const sub = await subscriptionOf(uid);
  const since = new Date(`${dayOf(now)}T00:00:00+03:00`).toISOString();
  const row = await get('SELECT COUNT(DISTINCT user_vocabulary_id) AS n FROM review_logs WHERE user_id = ? AND created_at >= ?', uid, since);
  const used = Number(row?.n) || 0;
  return { subscribed: sub.active, limit: sub.active ? null : PRACTICE_FREE_WORDS, used, left: sub.active ? Infinity : Math.max(0, PRACTICE_FREE_WORDS - used), since };
}
/** May this word be trained now? (A word already trained today can always be answered again.) */
export async function canTrainWord(uid, uvId) {
  const s = await practiceStatus(uid);
  if (s.left > 0) return true;
  const again = await get('SELECT 1 AS x FROM review_logs WHERE user_id = ? AND user_vocabulary_id = ? AND created_at >= ? LIMIT 1', uid, uvId, s.since);
  return Boolean(again);
}

export async function watchStatus(uid, now = new Date()) {
  const sub = await subscriptionOf(uid);
  const used = Number((await readJson(watchKey(uid, dayOf(now)), { sec: 0 })).sec) || 0;
  const limit = sub.active ? LIMIT_SUB_SEC : LIMIT_FREE_SEC;
  return { day: dayOf(now), used_sec: used, limit_sec: limit, remaining_sec: Math.max(0, limit - used), subscribed: sub.active, until: sub.until, trial: sub.trial };
}

export async function addWatch(uid, seconds, now = new Date()) {
  const add = Math.max(0, Math.min(MAX_REPORT_SEC, Math.round(Number(seconds) || 0)));
  const key = watchKey(uid, dayOf(now));
  const cur = await readJson(key, { sec: 0 });
  cur.sec = (Number(cur.sec) || 0) + add;
  await writeJson(key, cur);
  return watchStatus(uid, now);
}

/** A new clip may open only while today's limit is not reached (a clip opened earlier keeps going). */
export async function canOpenClip(uid) {
  const s = await watchStatus(uid);
  return s.remaining_sec > 0;
}

/** Switch the subscription on for `days`. With extend, a learner who still has days left (and pays again) gets the new days added after them. */
export async function startSubscription(uid, { trial = false, days = 30, extend = false } = {}) {
  const now = await subscriptionOf(uid);
  const from = extend && now.active ? new Date(now.until).getTime() : Date.now();
  const since = extend && now.active && now.since ? now.since : new Date().toISOString(); // «مشترك من»: kept when extending
  await writeJson(subKey(uid), { until: new Date(from + days * 86400000).toISOString(), since, trial });
  return subscriptionOf(uid);
}

export async function cancelSubscription(uid) {
  await writeJson(subKey(uid), { until: null, trial: false, cancelled_at: new Date().toISOString() });
  return subscriptionOf(uid);
}
