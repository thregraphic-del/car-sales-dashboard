// 🤝 Marketing by link / code. A team member (server/data/team.js) has a code and a link (/register?ref=CODE). Here:
//   • visits    — someone opened the link (counted once per browser: «ref:visits:<member>»)
//   • sign-ups  — the person registered or signed in with the link/code (the existing «referrals» table)
//   • payers    — the person paid for a subscription; the payment notice calls onPaid(): the member earns a commission, automatically
//   • discount  — a referred person gets a price cut on the FIRST payment (default 15%, the owner changes it for everyone or per member)
// Settings: team settings ref_discount / commission (default for everybody) and «ref:cfg:<member>» = { discount?, commission? } to override one member.
import { all, get, run, insert } from '../db/index.js';
import { httpError } from '../lib/errors.js';
import { getSettings, noteReferral } from './team.js';

const nowIso = () => new Date().toISOString();
const asCode = (v) => String(v ?? '').trim().toUpperCase().slice(0, 20);
const readJson = async (key, fb = null) => { try { return JSON.parse((await get('SELECT value FROM app_settings WHERE key = ?', key))?.value || 'null') ?? fb; } catch { return fb; } };
const writeJson = (key, value) => run('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));
const memberByCode = (code) => (code ? get('SELECT id, user_id, name, code FROM team_members WHERE code = ?', code) : null);
const firstKey = (uid) => `pay:first:${uid}`; // written when this person's first payment went through (the discount is for the first payment only)

/** This browser opened a member's link: one more visit for them. */
export async function recordVisit(code) {
  const m = await memberByCode(asCode(code));
  if (!m) return { ok: false };
  const key = `ref:visits:${m.id}`;
  const n = Number(await readJson(key, 0)) || 0;
  await writeJson(key, n + 1);
  return { ok: true };
}

/** Per-member rates: what the owner set for them, else the default for everybody. */
export async function ratesOf(memberId) {
  const [st, cfg] = await Promise.all([getSettings(), readJson(`ref:cfg:${memberId}`, {})]);
  const discount = Number.isFinite(cfg?.discount) ? cfg.discount : st.ref_discount;
  const commission = cfg?.commission && ['percent', 'fixed'].includes(cfg.commission.mode) ? cfg.commission : st.commission;
  return { discount, commission, custom_discount: Number.isFinite(cfg?.discount), custom_commission: Boolean(cfg?.commission) };
}

/** The owner's per-member rates. discount: 0–90 (%) or null = default. commission: { mode, value } or null = default. */
export async function setRates(memberId, { discount, commission } = {}) {
  if (!(await get('SELECT id FROM team_members WHERE id = ?', memberId))) throw httpError(404, 'ما لقينا العضو.');
  const cfg = {};
  if (discount !== null && discount !== undefined && discount !== '') {
    const d = Math.round(Number(discount));
    if (!(d >= 0 && d <= 90)) throw httpError(400, 'نسبة الخصم بين ٠ و٩٠.');
    cfg.discount = d;
  }
  if (commission && commission.value !== null && commission.value !== undefined && commission.value !== '') {
    const mode = commission.mode === 'fixed' ? 'fixed' : 'percent';
    const value = Number(commission.value);
    if (!(value >= 0 && value <= (mode === 'percent' ? 100 : 100000))) throw httpError(400, 'قيمة العمولة غير صحيحة.');
    cfg.commission = { mode, value };
  }
  await writeJson(`ref:cfg:${memberId}`, cfg);
  return ratesOf(memberId);
}

const referrerOf = async (uid) => get('SELECT m.id, m.code, m.user_id FROM referrals r JOIN team_members m ON m.id = r.member_id WHERE r.referred_user_id = ?', uid);
const hasPaid = async (uid) => Boolean(await get('SELECT 1 AS x FROM app_settings WHERE key = ?', firstKey(uid)));

/** Someone signed in (or is signed in) after opening a link/code: count them for that member — once, and only if they never paid. */
export async function claim(uid, code) {
  if (await hasPaid(uid)) return { ok: false, reason: 'paid' };
  return { ok: await noteReferral(uid, asCode(code)) };
}

/** The price cut a referred person gets on their first payment: { code, percent } or null. */
export async function discountFor(uid) {
  if (!uid || (await hasPaid(uid))) return null;
  const ref = await referrerOf(uid);
  if (!ref) return null;
  const { discount } = await ratesOf(ref.id);
  return discount > 0 ? { code: ref.code, percent: discount, via: 'ref' } : null;
}

/** The learner typed a member's code in «عندك كود خصم؟» (not one of the owner's discount codes). */
export async function useMemberCode(uid, typed) {
  const code = asCode(typed);
  const m = await memberByCode(code);
  if (!m) return null;
  if (m.user_id === uid) throw httpError(400, 'ما تقدر تستخدم كودك أنت.');
  if (await hasPaid(uid)) throw httpError(409, 'كود الفريق للدفعة الأولى فقط.');
  await noteReferral(uid, code); // counted for the member (once; an older referrer stays)
  const cut = await discountFor(uid);
  if (!cut) return { kind: 'percent', promo: { code: m.code, percent: 0 } };
  return { kind: 'percent', promo: { code: cut.code, percent: cut.percent } };
}

/** A payment went through: the person's referrer earns the commission (once per payment), and the first-payment discount is used up. */
export async function onPaid(uid, txId, plan, paidAmount) {
  const wasFirst = !(await hasPaid(uid));
  if (wasFirst) await run('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING', firstKey(uid), nowIso());
  const ref = await referrerOf(uid);
  if (!ref) return null;
  const { commission } = await ratesOf(ref.id);
  const cents = Math.round((commission.mode === 'percent' ? (Number(paidAmount) * commission.value) / 100 : Number(commission.value)) * 100);
  if (!(cents > 0)) return null;
  await insert('INSERT INTO team_credits (member_id, amount_cents, note, created_at) VALUES (?,?,?,?)', ref.id, cents, `عمولة اشتراك ${plan === 'yearly' ? 'سنوي' : 'شهري'} (حساب #${uid})`, nowIso());
  await writeJson(`ref:pay:${txId}`, { member: ref.id, uid, plan, amount: Number(paidAmount), cents, at: nowIso() });
  return { member: ref.id, cents };
}

/** For the owner's table and the member's card: how many opened the link, signed up, paid, the money paid in and the commission earned from payments. */
export async function statsFor(memberId) {
  const visits = Number(await readJson(`ref:visits:${memberId}`, 0)) || 0;
  const signups = Number((await get('SELECT COUNT(*) AS c FROM referrals WHERE member_id = ?', memberId))?.c) || 0;
  let payers = new Set(); let revenue = 0; let commission = 0; let payments = 0;
  for (const r of await all("SELECT value FROM app_settings WHERE key LIKE 'ref:pay:%'")) {
    let v; try { v = JSON.parse(r.value); } catch { continue; }
    if (v?.member !== memberId) continue;
    payers.add(v.uid); revenue += v.amount; commission += v.cents; payments += 1;
  }
  return { visits, signups, payers: payers.size, payments, revenue_cents: Math.round(revenue * 100), commission_cents: commission };
}
