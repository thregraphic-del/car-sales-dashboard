// 📣 The owner's messages to the learners. Sent from the control panel; each learner sees every message once, when the site opens
// (the unread ones ride along with /api/boot — no extra request). «Seen» is one number per learner: the last message id.
import { all, get, insert, run } from '../db/index.js';
import { httpError } from '../lib/errors.js';

const seenKey = (uid) => `notif-seen:${uid}`;
export const AUDIENCES = { all: 'الكل', users: 'المسجّلون بحساب', guests: 'الزوّار (بدون حساب)' };
const clean = (s, max) => String(s ?? '').replace(/\s+\n/g, '\n').trim().slice(0, max);
const safeLink = (l) => { const v = String(l || '').trim(); return /^(https:\/\/|#\/|\/)/.test(v) ? v.slice(0, 300) : ''; };

export async function createNotice({ title, body, link, audience = 'all', days = 14 }) {
  const t = clean(title, 80);
  const b = clean(body, 600);
  if (!t || !b) throw httpError(400, 'اكتب عنوان الرسالة ونصها.');
  if (!AUDIENCES[audience]) throw httpError(400, 'اختاري لمن تُرسل.');
  const d = Math.max(1, Math.min(365, Math.round(Number(days)) || 14));
  const now = new Date();
  const id = await insert(
    'INSERT INTO notifications (title, body, link, audience, created_at, expires_at) VALUES (?,?,?,?,?,?)',
    t, b, safeLink(link) || null, audience, now.toISOString(), new Date(now.getTime() + d * 86400000).toISOString(),
  );
  return id;
}

/** 🔔 A message for ONE person (shown once when the site opens, like the owner's messages): the audience is «user:<id>». Never throws: a failed notice must not break the payment or sign-up that caused it. */
export async function notifyUser(userId, title, body, link = '', days = 30) {
  try {
    if (!userId) return;
    const now = new Date();
    await insert('INSERT INTO notifications (title, body, link, audience, created_at, expires_at) VALUES (?,?,?,?,?,?)',
      clean(title, 80), clean(body, 600), safeLink(link) || null, `user:${Number(userId)}`, now.toISOString(), new Date(now.getTime() + days * 86400000).toISOString());
  } catch (err) { console.error('notice failed:', err.message); }
}

/** …and the same for the owner (every admin account). */
export async function notifyOwners(title, body, link = '/admin.html') {
  try { for (const u of await all("SELECT id FROM users WHERE role = 'admin'")) await notifyUser(u.id, title, body, link); } catch (err) { console.error('owner notice failed:', err.message); }
}

export async function deleteNotice(id) {
  await run('DELETE FROM notifications WHERE id = ?', id);
}

/** For the panel: every message with how many learners have seen it. */
export async function listNotices() {
  const rows = await all("SELECT * FROM notifications WHERE audience NOT LIKE 'user:%' ORDER BY id DESC LIMIT 100"); // (personal notices are not part of the owner's broadcast list)
  const seen = (await all("SELECT value FROM app_settings WHERE key LIKE 'notif-seen:%'")).map((r) => Number(r.value) || 0);
  const now = new Date().toISOString();
  return rows.map((n) => ({ ...n, id: Number(n.id), seen: seen.filter((s) => s >= Number(n.id)).length, active: !n.expires_at || n.expires_at > now }));
}

/** The messages this learner has not seen yet (newest last), for their audience. */
export async function unreadFor(user) {
  if (!user?.id) return [];
  const last = Number((await get('SELECT value FROM app_settings WHERE key = ?', seenKey(user.id)))?.value) || 0;
  const guest = user.role === 'guest';
  const rows = await all(
    "SELECT id, title, body, link, created_at FROM notifications WHERE id > ? AND (expires_at IS NULL OR expires_at > ?) AND audience IN (?, 'all', ?) AND created_at >= ? ORDER BY id LIMIT 10",
    last, new Date().toISOString(), guest ? 'guests' : 'users', `user:${user.id}`, String(user.created_at || ''), // a learner who joined later does not get old messages
  );
  return rows.map((n) => ({ ...n, id: Number(n.id) }));
}

export async function markSeen(userId, upto) {
  const id = Math.max(0, Math.round(Number(upto)) || 0);
  if (!id) return;
  const last = Number((await get('SELECT value FROM app_settings WHERE key = ?', seenKey(userId)))?.value) || 0;
  if (id > last) await run('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', seenKey(userId), String(id));
}
