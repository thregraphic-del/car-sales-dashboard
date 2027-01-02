// 💳 Paying for a subscription: the plans, the bill we open at TuwaiqPay, and what the payment notice (webhook) does.
// The notice — not the customer coming back to the site — is what proves a payment, so only it switches the subscription on.
// Rows live in app_settings (like the rest of the money data):
//   pay:tx:<transactionId>   the bill we opened: who, which plan, the amount, the link
//   pay:mtx:<merchantTx>     → the transactionId (the notice carries both)
//   pay:done:<transactionId> written once when the payment was applied (a plain INSERT: the second notice for the same payment is refused by the key)
//   pay:phone:<userId>       the mobile number the customer gave (so the next payment does not ask again)
import { all, get, run } from '../db/index.js';
import { httpError } from '../lib/errors.js';
import { getSettings } from './team.js';
import { startSubscription } from './watch.js';
import * as promo from './promo.js';
import * as referral from './referral.js';
import { addSale } from './finance.js';
import { createBill, normalizePhone, siteUrl } from '../services/tuwaiqpay.js';

const PLAN_DEFAULTS = { monthly: { name: 'الاشتراك الشهري', price: 6, period: 'شهري', days: 30 }, yearly: { name: 'الاشتراك السنوي', price: 28, period: 'سنوي', days: 365 } };
const PAID_STATES = new Set(['PENDING_SETTLEMENT', 'SETTLED']); // TuwaiqPay: a successful payment is PENDING_SETTLEMENT and later SETTLED
const PAID_BILL = new Set(['PAID', 'APPROVED']); // the document says PAID, the real notice says APPROVED (seen on the first live payment)
const money = (n) => Math.round(Number(n) * 100) / 100;
export const MIN_BILL = 5; // TuwaiqPay refuses a bill below 5 riyals (or above 20,000): «يجب أن يكون مبلغ الفاتورة بين 5 و20,000»

const readJson = async (key, fallback = null) => { try { return JSON.parse((await get('SELECT value FROM app_settings WHERE key = ?', key))?.value || 'null') ?? fallback; } catch { return fallback; } };
const writeJson = (key, value) => run('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));

/** A paid bill goes into the sales ledger (once: the transaction id is the key). `tx` is the stored bill row. */
async function recordSale(key, tx, paidAt, method) {
  const u = await get('SELECT name, username FROM users WHERE id = ?', tx.uid);
  const email = (await get('SELECT value FROM app_settings WHERE key = ?', `email:${tx.uid}`))?.value || (String(u?.username || '').includes('@') ? u.username : '');
  await addSale({ amount: tx.amount, plan: tx.plan === 'yearly' ? 'سنوي' : 'شهري', who: email || u?.name || `#${tx.uid}`, date: String(paidAt || '').slice(0, 10), note: tx.promo ? `كود ${tx.promo}` : tx.ref ? `رابط مسوّق ${tx.ref}` : '', tx: key, uid: tx.uid, method, auto: true });
}

/** Every bill that was paid but is not in the ledger yet goes in (a safety net: the notice does this by itself when it arrives). */
export async function syncPaidSales() {
  const rows = await all("SELECT key, value FROM app_settings WHERE key LIKE 'pay:tx:%'");
  for (const r of rows) {
    let tx; try { tx = JSON.parse(r.value); } catch { continue; }
    if (tx?.status === 'paid') await recordSale(r.key.slice(7), tx, tx.paid_at, tx.method).catch((e) => console.error('sale sync failed:', e.message));
  }
}

/** The two plans; the owner's prices (settings → pricing, matched by «شهري» / «سنوي») win over the defaults. */
export async function plans() {
  const owner = (await getSettings()).pricing || [];
  const pick = (re) => owner.find((p) => p.name && Number(p.price) > 0 && re.test(`${p.period} ${p.name}`));
  return ['monthly', 'yearly'].map((id) => {
    const o = pick(id === 'monthly' ? /شهر/ : /سنو|سنة/);
    const d = PLAN_DEFAULTS[id];
    return { id, name: o?.name || d.name, price: money(o?.price || d.price), period: o?.period || d.period, days: d.days };
  });
}

export const savedPhone = async (uid) => (await readJson(`pay:phone:${uid}`, '')) || '';

/** The plans with this learner's price: a waiting percent code lowers it, but never below TuwaiqPay's 5-riyal minimum bill. */
export async function plansFor(uid) {
  const cut = (await promo.priceCut(uid)) || (await referral.discountFor(uid)); // the learner's own discount code first, else the first-payment cut of a member's link
  const list = (await plans()).map((p) => ({ ...p, pay_price: cut ? Math.min(p.price, Math.max(MIN_BILL, money(p.price * (100 - cut.percent) / 100))) : p.price }));
  return { plans: list, promo: cut };
}

/** Open a bill for this learner and plan; returns the payment link. A bill opened a moment ago for the same plan is reused (no pile of bills from repeated taps). */
export async function startCheckout(user, { plan, phone }) {
  if (!user || user.role === 'guest') throw httpError(403, 'سجّل حساب أولًا ثم اشترك.');
  const all = await plansFor(user.id);
  const p = all.plans.find((x) => x.id === plan);
  if (!p) throw httpError(400, 'اختر الاشتراك الشهري أو السنوي.');
  const price = p.pay_price; // the server's price, with the learner's code if any
  const mobile = normalizePhone(phone) || (await savedPhone(user.id));
  if (!mobile) throw httpError(400, 'اكتب رقم جوالك (مثل 0501234567) عشان نفتح لك صفحة الدفع.');

  const last = await readJson(`pay:last:${user.id}`);
  if (last && last.plan === p.id && last.amount === price && last.mobile === mobile && last.expire && new Date(last.expire).getTime() > Date.now() + 60000 && Date.now() - last.at < 10 * 60000) {
    const tx = await readJson(`pay:tx:${last.transactionId}`);
    if (tx?.status === 'pending') return { link: tx.link, reused: true };
  }

  const bill = await createBill({
    amount: price,
    description: `3Goal — ${p.name}`,
    customerName: user.name || user.username || 'Customer',
    customerMobilePhone: mobile,
    redirectUrl: `${siteUrl()}/#/subscription`,
  });
  const row = { uid: user.id, plan: p.id, days: p.days, amount: price, promo: all.promo && all.promo.via !== 'ref' ? all.promo.code : '', ref: all.promo?.via === 'ref' ? all.promo.code : '', billId: bill.billId, merchantTransactionId: bill.merchantTransactionId, link: bill.link, expire: bill.expireDate, status: 'pending', created: new Date().toISOString() };
  await writeJson(`pay:tx:${bill.transactionId}`, row);
  if (bill.merchantTransactionId) await writeJson(`pay:mtx:${bill.merchantTransactionId}`, bill.transactionId);
  await writeJson(`pay:phone:${user.id}`, mobile);
  await writeJson(`pay:last:${user.id}`, { plan: p.id, amount: price, mobile, transactionId: bill.transactionId, expire: bill.expireDate, at: Date.now() });
  return { link: bill.link };
}

/**
 * A payment notice from TuwaiqPay (already checked for the secret). Returns { ok, reason }; throws only when switching the
 * subscription on failed, so the caller answers 500 and TuwaiqPay sends the notice again.
 */
export async function applyNotice(body) {
  const t = body?.transactionDetails;
  const txId = String(t?.transactionId || '');
  if (!txId) return { ok: false, reason: 'no transactionId' };
  const status = String(t?.transactionStatus || '').toUpperCase();
  if (!PAID_STATES.has(status)) return { ok: false, reason: `status ${status || '?'}` };
  if (t?.bill?.status && !PAID_BILL.has(String(t.bill.status).toUpperCase())) return { ok: false, reason: `bill ${t.bill.status}` };

  let key = txId;
  let tx = await readJson(`pay:tx:${key}`);
  if (!tx && t?.merchantTransactionId) { // the notice carries both ids: find our row by either
    key = (await readJson(`pay:mtx:${t.merchantTransactionId}`)) || '';
    tx = key ? await readJson(`pay:tx:${key}`) : null;
  }
  if (!tx) return { ok: false, reason: 'unknown bill' };
  // what was paid must be what we asked for
  if (tx.billId && String(t?.bill?.id ?? '') !== String(tx.billId)) return { ok: false, reason: 'billId mismatch' };
  if (money(t?.bill?.amount) !== money(tx.amount)) return { ok: false, reason: 'amount mismatch' };

  // claim it once: a plain INSERT, so a repeated notice for the same payment is refused by the key
  try { await run('INSERT INTO app_settings (key, value) VALUES (?, ?)', `pay:done:${key}`, new Date().toISOString()); } catch { return { ok: true, reason: 'already applied' }; }
  try {
    await startSubscription(tx.uid, { days: tx.days, extend: true });
  } catch (err) {
    await run('DELETE FROM app_settings WHERE key = ?', `pay:done:${key}`).catch(() => {});
    throw err;
  }
  if (tx.promo) await promo.useCut(tx.uid, tx.promo); // the code counts as used only when the payment went through
  const listPrice = (await plans().catch(() => [])).find((p) => p.id === tx.plan)?.price; // the price before any discount (for the team page)
  await referral.onPaid(tx.uid, key, tx.plan, t?.bill?.amount ?? tx.amount, { listPrice }).catch((e) => console.error('referral commission failed:', e.message)); // the member who brought this learner earns their commission
  const paidAt = t?.paymentDate || new Date().toISOString();
  await writeJson(`pay:tx:${key}`, { ...tx, status: 'paid', paid_at: paidAt, method: t?.paymentMethod?.code || '' });
  await recordSale(key, tx, paidAt, t?.paymentMethod?.code || '').catch((e) => console.error('sale record failed:', e.message)); // the owner's «المبيعات» page fills itself
  return { ok: true, reason: 'applied' };
}
