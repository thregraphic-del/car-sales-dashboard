// The control panel's hands: customers (subscription days, block), the dictionary editor, and the system status.
import { all, get, run } from '../db/index.js';
import { httpError } from '../lib/errors.js';
import { config } from '../config.js';
import { dialect } from '../db/index.js';
import { aiStatus } from '../services/ai.js';
import { subscriptionOf, startSubscription, cancelSubscription } from './watch.js';
import { audit, refreshOverrides } from './settings-registry.js';
import { matchKey } from '../../public/js/shared/text.js';

const blockedKey = (uid) => `blocked:${uid}`;

/** The sign-in name of every account = its email: the saved email when there is one, else the username when it already is an email. */
export async function emailMap() {
  const m = new Map();
  for (const r of await all("SELECT key, value FROM app_settings WHERE key LIKE 'email:%'")) m.set(Number(r.key.slice(6)), String(r.value || '').trim().toLowerCase());
  return m;
}
export const emailFor = (map, u) => map.get(u.id) || (String(u.username || '').includes('@') ? String(u.username).toLowerCase() : '');
const toInt = (v) => Number(v) || 0;

/** The customers with their subscription and whether the account is blocked. */
export async function usersWithStatus(users) {
  const blocked = new Set((await all("SELECT key FROM app_settings WHERE key LIKE 'blocked:%'")).map((r) => Number(r.key.slice(8))));
  const emails = await emailMap();
  return Promise.all(users.map(async (u) => {
    const sub = await subscriptionOf(u.id).catch(() => ({ active: false }));
    return { ...u, email: emailFor(emails, u), subscribed: sub.active, until: sub.until || null, blocked: blocked.has(u.id) };
  }));
}

export async function userAction(id, action, { days } = {}, actor) {
  const u = await get('SELECT id, name, username, role FROM users WHERE id = ?', id);
  if (!u) throw httpError(404, 'ما لقينا هذا العميل.');
  const who = u.name || u.username || `#${u.id}`;
  if (action === 'grant') {
    const d = Math.max(1, Math.min(3650, Math.round(Number(days)) || 30));
    await startSubscription(id, { trial: false, days: d });
    await audit(actor, `منح ${who} اشتراك ${d} يوم`, { user: id });
  } else if (action === 'cancel') {
    await cancelSubscription(id);
    await audit(actor, `ألغى اشتراك ${who}`, { user: id });
  } else if (action === 'block' || action === 'unblock') {
    if (u.role === 'admin') throw httpError(400, 'ما يصير توقيف حساب المالك.');
    if (action === 'block') await run('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', blockedKey(id), '1');
    else await run('DELETE FROM app_settings WHERE key = ?', blockedKey(id));
    await audit(actor, `${action === 'block' ? 'أوقف' : 'فعّل'} حساب ${who}`, { user: id });
    await refreshOverrides(true); // this server sees it at once; the others within 20 seconds
  } else throw httpError(400, 'إجراء غير معروف.');
  return { ok: true };
}

/** Search the shared dictionary by word (prefix first) — 30 rows. */
export async function searchWords(q) {
  const term = String(q || '').trim().toLowerCase().slice(0, 60);
  if (!term) {
    return all(`SELECT id, term, part_of_speech, level, arabic, meaning_checked, origin FROM vocabulary ORDER BY id DESC LIMIT 30`);
  }
  const rows = await all(
    `SELECT id, term, part_of_speech, level, arabic, meaning_checked, origin FROM vocabulary
      WHERE lower(term) LIKE ? OR match_key LIKE ? OR arabic LIKE ? ORDER BY (CASE WHEN lower(term) = ? THEN 0 WHEN lower(term) LIKE ? THEN 1 ELSE 2 END), length(term) LIMIT 30`,
    `%${term}%`, `%${matchKey(term)}%`, `%${term}%`, term, `${term}%`,
  );
  return rows.map((r) => ({ ...r, id: toInt(r.id), meaning_checked: toInt(r.meaning_checked) }));
}

/** The owner corrects a word's meaning by hand: it is marked as checked, so the automatic check never changes it again. */
export async function editWord(id, { arabic, part_of_speech: pos, level }, actor) {
  const v = await get('SELECT id, term, arabic FROM vocabulary WHERE id = ?', id);
  if (!v) throw httpError(404, 'ما لقينا الكلمة.');
  const ar = String(arabic ?? '').trim().slice(0, 200);
  if (!ar) throw httpError(400, 'اكتب المعنى بالعربي.');
  const lv = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].includes(level) ? level : null;
  await run('UPDATE vocabulary SET arabic = ?, meaning_checked = 1, part_of_speech = COALESCE(?, part_of_speech), level = COALESCE(?, level) WHERE id = ?', ar, String(pos || '').trim().slice(0, 30) || null, lv, id);
  await run('UPDATE examples SET arabic = NULL WHERE vocabulary_id = ? AND user_id IS NULL AND ? <> ?', id, ar, v.arabic || ''); // shared examples were written with the old meaning
  await audit(actor, `عدّل معنى «${v.term}»`, { vocabulary: id, from: v.arabic, to: ar });
  return { ok: true };
}

/** One look at the whole system. */
export async function systemStatus() {
  const one = async (sql, ...p) => toInt((await get(sql, ...p)).c);
  const ai = aiStatus();
  return {
    app: { name: config.app.name, version: config.app.version, production: config.app.production },
    database: { engine: await dialect() },
    ai: { configured: ai.configured, available: ai.available, model: ai.model, last_error: ai.last_error, paused_by_owner: config.ai.paused },
    meanings: {
      total: await one('SELECT COUNT(*) AS c FROM vocabulary'),
      checked: await one('SELECT COUNT(*) AS c FROM vocabulary WHERE meaning_checked = 1'),
    },
    counts: {
      users: await one("SELECT COUNT(*) AS c FROM users WHERE role <> 'guest'"),
      sources: await one('SELECT COUNT(*) AS c FROM sources'),
      notices: await one('SELECT COUNT(*) AS c FROM notifications'),
    },
    deploy: process.env.LEXI_DEPLOY_ID || null,
  };
}
