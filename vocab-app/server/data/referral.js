// 🤝 Marketing by link / code. A team member (server/data/team.js) has a code and a link (/register?ref=CODE). Here:
//   • visits    — someone opened the link (counted once per browser: «ref:visits:<member>»)
//   • sign-ups  — the person registered or signed in with the link/code (the existing «referrals» table)
//   • payers    — the person paid for a subscription; the payment notice calls onPaid(): the member earns a commission, automatically
//   • discount  — a referred person gets a price cut on the FIRST payment (default 15%, the owner changes it for everyone or per member)
// Settings: team settings ref_discount / commission (default for everybody) and «ref:cfg:<member>» = { discount?, commission? } to override one member.
import { all, get, run, insert } from '../db/index.js';
import { httpError } from '../lib/errors.js';
import { getSettings, noteReferral, money as walletOf, lastBank } from './team.js';
import { notifyUser, notifyOwners } from './notifications.js';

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
  return { discount, commission, active: cfg?.active !== false, custom_discount: Number.isFinite(cfg?.discount), custom_commission: Boolean(cfg?.commission) };
}

/** The owner's per-member rates. discount: 0–90 (%) or null = default. commission: { mode, value } or null = default. */
export async function setRates(memberId, { discount, commission, active } = {}) {
  if (!(await get('SELECT id FROM team_members WHERE id = ?', memberId))) throw httpError(404, 'ما لقينا العضو.');
  const old = await readJson(`ref:cfg:${memberId}`, {});
  const cfg = {};
  if (active === false || (active === undefined && old?.active === false)) cfg.active = false; // the owner switched this member's link/code off: no new sign-ups and no welcome discount through it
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
export async function claim(uid, code, source = 'link') {
  if (await hasPaid(uid)) return { ok: false, reason: 'paid' };
  return { ok: await noteReferral(uid, asCode(code), source) };
}

/** The price cut a referred person gets on their first payment: { code, percent } or null. */
export async function discountFor(uid) {
  if (!uid || (await hasPaid(uid))) return null;
  const ref = await referrerOf(uid);
  if (!ref) return null;
  const { discount, active } = await ratesOf(ref.id);
  return active && discount > 0 ? { code: ref.code, percent: discount, via: 'ref' } : null;
}

/** The learner typed a member's code in «عندك كود خصم؟» (not one of the owner's discount codes). */
export async function useMemberCode(uid, typed) {
  const code = asCode(typed);
  const m = await memberByCode(code);
  if (!m) return null;
  if (m.user_id === uid) throw httpError(400, 'ما تقدر تستخدم كودك أنت.');
  if (await hasPaid(uid)) throw httpError(409, 'كود الفريق للدفعة الأولى فقط.');
  await noteReferral(uid, code, 'code'); // counted for the member (once; an older referrer stays) — typed by hand, so the source is «code»
  const cut = await discountFor(uid);
  if (!cut) return { kind: 'percent', promo: { code: m.code, percent: 0 } };
  return { kind: 'percent', promo: { code: cut.code, percent: cut.percent } };
}

const riyalsTxt = (cents) => (cents / 100).toLocaleString('en', { maximumFractionDigits: 2 });
const planName = (p) => (p === 'yearly' ? 'سنوي' : 'شهري');

/** A payment went through: the person's referrer earns the commission (once per payment), and the first-payment discount is used up.
 *  The ledger row «ref:pay:<tx>» keeps everything the owner's team page shows: plan, list price, paid amount, source (link/code), the rate used and the commission. */
export async function onPaid(uid, txId, plan, paidAmount, { listPrice } = {}) {
  const wasFirst = !(await hasPaid(uid));
  if (wasFirst) await run('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING', firstKey(uid), nowIso());
  const ref = await referrerOf(uid);
  if (!ref) return null;
  const { commission } = await ratesOf(ref.id);
  const cents = Math.round((commission.mode === 'percent' ? (Number(paidAmount) * commission.value) / 100 : Number(commission.value)) * 100);
  const src = (await get('SELECT value FROM app_settings WHERE key = ?', `ref:src:${uid}`))?.value || '';
  await writeJson(`ref:pay:${txId}`, { member: ref.id, uid, plan, amount: Number(paidAmount), list: Number(listPrice) || null, rate: commission, src, cents: cents > 0 ? cents : 0, at: nowIso() });
  if (!(cents > 0)) return null;
  await insert('INSERT INTO team_credits (member_id, amount_cents, note, created_at) VALUES (?,?,?,?)', ref.id, cents, `عمولة اشتراك ${planName(plan)} (حسبناها تلقائيًا)`, nowIso());
  const who = (await get('SELECT value FROM app_settings WHERE key = ?', `email:${uid}`))?.value || `#${uid}`;
  const mem = await get('SELECT user_id, name FROM team_members WHERE id = ?', ref.id);
  await notifyUser(mem?.user_id, 'مبروك! عمولة جديدة 🎉', `حصلت على عمولة ${riyalsTxt(cents)} ريال من اشتراك ${planName(plan)} جديد.`, '#/settings');
  await notifyOwners('دفعة جديدة من مسوّق', `${who} دفع ${riyalsTxt(Math.round(Number(paidAmount) * 100))} ريال (${planName(plan)}) ${src === 'code' ? 'بكود' : 'برابط'} ${mem?.name || ''} · العمولة ${riyalsTxt(cents)} ريال.`, '/admin.html');
  return { member: ref.id, cents };
}

const blankStats = () => ({ visits: 0, signups: 0, signups_link: 0, signups_code: 0, payers: 0, payments: 0, monthly: 0, yearly: 0, revenue_cents: 0, commission_cents: 0 });

/** One pass over the ledger: every member's numbers — opened the link, signed up (by link / by code), paid, monthly / yearly, the money paid in and the commission earned. */
export async function allStats() {
  const out = new Map();
  const of = (id) => { if (!out.has(id)) out.set(id, { ...blankStats(), _payers: new Set() }); return out.get(id); };
  for (const r of await all("SELECT key, value FROM app_settings WHERE key LIKE 'ref:visits:%'")) of(Number(r.key.split(':')[2])).visits = Number(r.value) || 0;
  const src = new Map((await all("SELECT key, value FROM app_settings WHERE key LIKE 'ref:src:%'")).map((r) => [Number(r.key.split(':')[2]), r.value]));
  for (const r of await all('SELECT member_id, referred_user_id FROM referrals')) {
    const x = of(Number(r.member_id));
    x.signups += 1;
    if (src.get(Number(r.referred_user_id)) === 'code') x.signups_code += 1; else x.signups_link += 1; // an older sign-up with no note counts as a link
  }
  for (const r of await all("SELECT value FROM app_settings WHERE key LIKE 'ref:pay:%'")) {
    let v; try { v = JSON.parse(r.value); } catch { continue; }
    if (!v?.member) continue;
    const x = of(Number(v.member));
    x._payers.add(v.uid); x.payments += 1;
    if (v.plan === 'yearly') x.yearly += 1; else x.monthly += 1;
    x.revenue_cents += Math.round(Number(v.amount) * 100); x.commission_cents += Number(v.cents) || 0;
  }
  for (const x of out.values()) { x.payers = x._payers.size; delete x._payers; }
  return out;
}

/** The numbers of one member (for their own card and the owner's row). */
export async function statsFor(memberId) {
  return (await allStats()).get(Number(memberId)) || blankStats();
}

/** ⬇️ Everything about one member for the owner's «الفريق» page: who came (and how), who paid (plan, amounts, the commission of each payment), the wallet and the transfers. */
export async function memberDetail(memberId) {
  const m = await get('SELECT * FROM team_members WHERE id = ?', memberId);
  if (!m) throw httpError(404, 'ما لقينا العضو.');
  const [rates, stats, wallet] = await Promise.all([ratesOf(m.id), statsFor(m.id), walletOf(m.id)]);
  const setting = async (pattern) => new Map((await all('SELECT key, value FROM app_settings WHERE key LIKE ?', pattern)).map((r) => [Number(r.key.split(':').pop()), r.value]));
  const [srcs, emails, accPhones, payPhones] = await Promise.all([setting('ref:src:%'), setting('email:%'), setting('phone:%'), setting('pay:phone:%')]);
  const refs = await all('SELECT r.referred_user_id AS uid, r.created_at AS at, u.name AS name FROM referrals r JOIN users u ON u.id = r.referred_user_id WHERE r.member_id = ? ORDER BY r.id DESC', m.id);
  const ledger = [];
  for (const r of await all("SELECT key, value FROM app_settings WHERE key LIKE 'ref:pay:%'")) {
    let v; try { v = JSON.parse(r.value); } catch { continue; }
    if (Number(v?.member) === Number(m.id)) ledger.push(v);
  }
  ledger.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const contact = (uid) => ({ email: emails.get(uid) || '', phone: payPhones.get(uid) ? String(JSON.parse(payPhones.get(uid)) || '') : (accPhones.get(uid) || '') });
  const lastPay = new Map();
  for (const v of ledger) if (!lastPay.has(v.uid)) lastPay.set(v.uid, v);
  const clients = refs.map((r) => {
    const uid = Number(r.uid); const p = lastPay.get(uid);
    return { uid, name: r.name, ...contact(uid), at: r.at, source: srcs.get(uid) || '', paid: Boolean(p), plan: p?.plan || '', amount_cents: p ? Math.round(p.amount * 100) : 0, commission_cents: ledger.filter((v) => v.uid === uid).reduce((n, v) => n + (Number(v.cents) || 0), 0) };
  });
  const payments = ledger.map((v) => ({ at: v.at, uid: v.uid, ...contact(Number(v.uid)), plan: v.plan, list_cents: v.list ? Math.round(v.list * 100) : null, amount_cents: Math.round(v.amount * 100), discount_cents: v.list ? Math.max(0, Math.round((v.list - v.amount) * 100)) : null, source: v.src || srcs.get(Number(v.uid)) || '', rate: v.rate || null, commission_cents: Number(v.cents) || 0 }));
  const payouts = (await all('SELECT id, amount_cents, status, note, created_at, decided_at FROM payout_requests WHERE member_id = ? ORDER BY id DESC LIMIT 30', m.id)).map((p) => ({ ...p, amount_cents: Number(p.amount_cents) }));
  return { member: { id: m.id, name: m.name, email: m.email, phone: m.phone, code: m.code, joined: m.created_at }, rates, stats, wallet, clients, payments, payouts, bank: await lastBank(m.id) };
}
