// 💳 TuwaiqPay (طويق باي): the two calls the site needs — sign in, and create a bill (a payment link).
// Everything secret comes from the host's environment variables (never from the code or the browser):
//   TUWAIQPAY_USERNAME, TUWAIQPAY_PASSWORD   the merchant account (a mobile number like +9665… or an e-mail)
//   TUWAIQPAY_ENV                            «prod» (default) or «uat» for the test environment
//   TUWAIQPAY_WEBHOOK_SECRET                 the secret TuwaiqPay sends with every payment notice
//   TUWAIQPAY_WEBHOOK_HEADER                 the header that carries it (default x-signature)
//   SITE_URL                                 where the customer returns after paying (default https://thregoal.site)
import { httpError } from '../lib/errors.js';

const BASES = { prod: 'https://onboarding-prod.tuwaiqpay.com.sa', uat: 'https://onboarding-uat.tuwaiqpay.com.sa' };
const env = (k, d = '') => (process.env[k] ?? '').toString().trim() || d;
const TIMEOUT_MS = 15000;
const TOKEN_MS = 10 * 60 * 1000; // the token has a limited life (the docs give no number): renew after 10 minutes, or at once on a 401

export const configured = () => Boolean(env('TUWAIQPAY_USERNAME') && env('TUWAIQPAY_PASSWORD'));
export const webhookReady = () => Boolean(env('TUWAIQPAY_WEBHOOK_SECRET'));
export const webhookHeader = () => env('TUWAIQPAY_WEBHOOK_HEADER', 'x-signature').toLowerCase();
export const webhookSecret = () => env('TUWAIQPAY_WEBHOOK_SECRET');
export const siteUrl = () => env('SITE_URL', 'https://thregoal.site').replace(/\/+$/, '');
const base = () => BASES[env('TUWAIQPAY_ENV', 'prod').toLowerCase()] || BASES.prod;

let cached = null; // { token, at }

async function post(path, body, headers = {}) {
  let res;
  try {
    res = await fetch(base() + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Language': 'ar', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw Object.assign(new Error(`TuwaiqPay: no answer (${err.name})`), { stage: 'network' });
  }
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

async function login(force = false) {
  if (!force && cached && Date.now() - cached.at < TOKEN_MS) return cached.token;
  const username = env('TUWAIQPAY_USERNAME');
  const r = await post('/api/v1/auth/authenticate', { username, password: env('TUWAIQPAY_PASSWORD'), userNameType: username.includes('@') ? 'EMAIL' : 'MOBILE' });
  const token = r.json?.data?.access_token;
  if (r.status !== 200 || !token) throw Object.assign(new Error(`TuwaiqPay: sign-in refused (HTTP ${r.status})`), { stage: 'auth' });
  cached = { token, at: Date.now() };
  return token;
}

/** Create a payment link. Returns { link, transactionId, merchantTransactionId, billId, expireDate, amount }. */
export async function createBill({ amount, description, customerName, customerMobilePhone, redirectUrl }) {
  if (!configured()) throw httpError(503, 'الدفع ما انضبط بعد. جرّب لاحقًا.');
  const body = {
    amount,
    supportedPaymentMethods: ['VISA', 'MASTER', 'MADA', 'AMEX'],
    description: String(description).slice(0, 255),
    customerName: String(customerName).slice(0, 100),
    customerMobilePhone: String(customerMobilePhone).slice(0, 100),
    includeVat: false,
    continueWithMaxCharge: false,
    english: false,
    ...(redirectUrl && redirectUrl.startsWith('https://') && redirectUrl.length <= 2048 ? { redirectUrl } : {}),
  };
  try {
    let token = await login();
    let r = await post('/api/v1/integration/bills', body, { Authorization: `Bearer ${token}` });
    if (r.status === 401) { token = await login(true); r = await post('/api/v1/integration/bills', body, { Authorization: `Bearer ${token}` }); }
    const d = r.json?.data;
    if (r.status !== 200 || !d?.link || !d.transactionId) {
      console.error(`TuwaiqPay: bill refused (HTTP ${r.status}) ${String(r.json?.message || '').slice(0, 200)}`);
      throw Object.assign(new Error('bill refused'), { stage: 'bill' });
    }
    return { link: d.link, transactionId: String(d.transactionId), merchantTransactionId: String(d.merchantTransactionId || ''), billId: String(d.billId ?? ''), expireDate: d.expireDate || null, amount: Number(d.amount ?? amount) };
  } catch (err) {
    if (err.status) throw err;
    console.error(`TuwaiqPay: ${err.stage || 'error'} — ${err.message}`);
    throw httpError(502, 'تعذّر فتح صفحة الدفع الحين. جرّب بعد شوي، وإذا تكرر تواصل معنا.');
  }
}

/** A Saudi-friendly international number: 05xxxxxxxx / 5xxxxxxxx / 9665… / 00966… → +9665… ; '' when it cannot be one. */
export function normalizePhone(raw) {
  const digits = String(raw ?? '').replace(/[٠-٩]/g, (c) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c))).replace(/[^\d+]/g, '');
  if (!digits) return '';
  let p = digits;
  if (p.startsWith('00')) p = `+${p.slice(2)}`;
  else if (p.startsWith('+')) p = digits;
  else if (p.startsWith('966')) p = `+${p}`;
  else if (p.length === 10 && p.startsWith('0')) p = `+966${p.slice(1)}`;
  else if (p.length === 9 && p.startsWith('5')) p = `+966${p}`;
  else return '';
  return /^\+\d{9,15}$/.test(p) ? p : '';
}
