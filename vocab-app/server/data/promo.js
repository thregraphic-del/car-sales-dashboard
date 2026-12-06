// Discount codes: the owner sets them in the admin panel. Each code gives some days of subscription.
// Stored in app_settings: the list under «promo-codes», and one row per redemption («promo-use:CODE:USER»).
import { all, get, run } from '../db/index.js';
import { startSubscription } from './watch.js';
import { httpError } from '../lib/errors.js';

const KEY = 'promo-codes';
const CODE_RE = /^[A-Za-z0-9-]{1,20}$/;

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
    if (clean.some((c) => c.code === code)) throw httpError(400, `الكود «${code}» مكرر.`);
    // days: 0 = no end (غير منتهي); up to a year otherwise
    const days = Math.round(Number(r.days));
    if (!(days >= 0 && days <= 365)) throw httpError(400, 'عدد الأيام لازم يكون بين ٠ و٣٦٥ (٠ = غير منتهي).');
    const limit = Math.round(Number(r.limit) || 0);
    if (limit < 0) throw httpError(400, 'الحد ما يكون سالب.');
    // per_account: how many times one account may use it (0 = as many times as you like)
    const perAccount = Math.round(Number(r.per_account ?? 1));
    if (perAccount < 0) throw httpError(400, 'عدد مرات الحساب ما يكون سالب.');
    clean.push({ code, days, limit, per_account: perAccount, active: r.active !== false });
  }
  await run('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', KEY, JSON.stringify(clean));
  return listCodes();
}

/** A learner uses a code: once per account, and only while it is active and not used up. */
export async function redeem(uid, typed) {
  const code = String(typed || '').trim();
  const list = await listCodes();
  const found = list.find((c) => c.code === code);
  if (!found || !found.active) throw httpError(400, 'الكود غير صحيح.');
  if (found.limit > 0 && found.used >= found.limit) throw httpError(409, 'انتهى هذا الكود.');
  const mine = (await get('SELECT COUNT(*) AS n FROM app_settings WHERE key LIKE ?', `promo-use:${code}:${uid}:%`))?.n || 0;
  if (found.per_account > 0 && mine >= found.per_account) {
    throw httpError(409, found.per_account === 1 ? 'استخدمتِ هذا الكود قبل.' : `استخدمتِ هذا الكود ${found.per_account} مرات، وما يتكرر أكثر.`);
  }
  await run('INSERT INTO app_settings (key, value) VALUES (?, ?)', `promo-use:${code}:${uid}:${mine + 1}`, new Date().toISOString());
  // «غير منتهي» = a hundred years
  return startSubscription(uid, { days: found.days === 0 ? 36500 : found.days });
}
