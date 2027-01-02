// Discount codes: the owner sets them in the admin panel. Two kinds:
//   days    → free days of subscription, switched on when the learner enters the code
//   percent → a price cut: the code is kept for the learner («promo-pending:USER») and the next payment is cheaper; it counts as used only once that payment succeeded
// Stored in app_settings: the list under «promo-codes», and one row per use («promo-use:CODE:USER:N»).
import { all, get, run } from '../db/index.js';
import { startSubscription } from './watch.js';
import { httpError } from '../lib/errors.js';

const KEY = 'promo-codes';
const CODE_RE = /^[A-Za-z0-9-]{1,20}$/;
const sameCode = (a, b) => String(a).toUpperCase() === String(b).toUpperCase();

async function savedList() {
  const row = await get('SELECT value FROM app_settings WHERE key = ?', KEY);
  try { return JSON.parse(row?.value || '[]'); } catch { return []; }
}

/** The codes with how many times each was used. Until the owner adds one, only PROMO_CODE (if set in the host) works — there is no built-in default. */
export async function listCodes() {
  let list = await savedList();
  if (!list.length && process.env.PROMO_CODE) list = [{ code: process.env.PROMO_CODE, days: 30, limit: 0, per_account: 1, active: true }];
  const uses = await all("SELECT key FROM app_settings WHERE key LIKE 'promo-use:%'");
  const count = new Map();
  for (const { key } of uses) {
    const code = key.split(':')[1];
    count.set(code, (count.get(code) || 0) + 1);
  }
  return list.map((c) => ({ ...c, used: count.get(c.code) || 0 }));
}

/** Save the whole list (the owner's edit). Invalid rows are refused. */
export async function saveCodes(rows) {
  const clean = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    const code = String(r?.code || '').trim();
    if (!CODE_RE.test(code)) throw httpError(400, 'الكود لازم يكون أحرف إنجليزية أو أرقام (حتى ٢٠ حرف).');
    if (clean.some((c) => sameCode(c.code, code))) throw httpError(400, `الكود «${code}» مكرر.`);
    const kind = r.kind === 'percent' ? 'percent' : 'days';
    // percent: 1–99 (a price cut); days: 0 = no end (غير منتهي), up to a year otherwise
    const percent = kind === 'percent' ? Math.round(Number(r.percent)) : 0;
    if (kind === 'percent' && !(percent >= 1 && percent <= 99)) throw httpError(400, 'نسبة الخصم لازم تكون بين ١ و٩٩.');
    const days = kind === 'percent' ? 0 : Math.round(Number(r.days));
    if (!(days >= 0 && days <= 365)) throw httpError(400, 'عدد الأيام لازم يكون بين ٠ و٣٦٥ (٠ = غير منتهي).');
    const limit = Math.round(Number(r.limit) || 0);
    if (limit < 0) throw httpError(400, 'الحد ما يكون سالب.');
    // per_account: how many times one account may use it (0 = as many times as you like)
    const perAccount = Math.round(Number(r.per_account ?? 1));
    if (perAccount < 0) throw httpError(400, 'عدد مرات الحساب ما يكون سالب.');
    clean.push({ code, kind, days, percent, limit, per_account: perAccount, active: r.active !== false });
  }
  await run('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', KEY, JSON.stringify(clean));
  return listCodes();
}

const pendingKey = (uid) => `promo-pending:${uid}`;
const usesOf = async (code, uid) => (await get('SELECT COUNT(*) AS n FROM app_settings WHERE key LIKE ?', `promo-use:${code}:${uid}:%`))?.n || 0;

/** The code is good for this learner right now? (active, not used up, not used by this account too often). Returns the code row. */
async function check(uid, typed) {
  // letters don't matter: «one», «One» and «ONE» are the same code (a phone keyboard capitalises the first letter); the stored spelling is the one counted
  const norm = (v) => String(v || '').trim().toUpperCase();
  const found = (await listCodes()).find((c) => norm(c.code) === norm(typed));
  if (!found || !found.active) throw httpError(400, 'الكود غير صحيح.');
  const code = found.code;
  if (found.limit > 0 && found.used >= found.limit) throw httpError(409, 'انتهى هذا الكود.');
  const mine = await usesOf(code, uid);
  if (found.per_account > 0 && mine >= found.per_account) {
    throw httpError(409, found.per_account === 1 ? 'استخدمت هذا الكود قبل.' : `استخدمت هذا الكود ${found.per_account} مرات، وما يتكرر أكثر.`);
  }
  return { found, mine };
}
const markUsed = async (code, uid) => run('INSERT INTO app_settings (key, value) VALUES (?, ?)', `promo-use:${code}:${uid}:${(await usesOf(code, uid)) + 1}`, new Date().toISOString());

/** A learner uses a code. Days code → the free days start now. Percent code → kept for the next payment (see priceCut). */
export async function redeem(uid, typed) {
  const { found } = await check(uid, typed);
  if (found.kind === 'percent') {
    await run('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', pendingKey(uid), JSON.stringify({ code: found.code, percent: found.percent }));
    return { kind: 'percent', promo: { code: found.code, percent: found.percent } };
  }
  await markUsed(found.code, uid);
  // «غير منتهي» = a hundred years
  return { kind: 'days', status: await startSubscription(uid, { days: found.days === 0 ? 36500 : found.days }) };
}

/** The price cut waiting for this learner ({ code, percent }) — only if the code is still good; otherwise null. */
export async function priceCut(uid) {
  let p = null;
  try { p = JSON.parse((await get('SELECT value FROM app_settings WHERE key = ?', pendingKey(uid)))?.value || 'null'); } catch { p = null; }
  if (!p?.code) return null;
  try { const { found } = await check(uid, p.code); return found.kind === 'percent' ? { code: found.code, percent: found.percent } : null; } catch { return null; }
}
export const dropCut = (uid) => run('DELETE FROM app_settings WHERE key = ?', pendingKey(uid)).catch(() => {});
/** The payment that used the code went through: count the use and clear the waiting cut. */
export async function useCut(uid, code) {
  await markUsed(code, uid).catch(() => {});
  await dropCut(uid);
}
