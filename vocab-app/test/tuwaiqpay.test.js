// 💳 TuwaiqPay: sign in → open a bill → the payment notice (webhook) switches the plan on. TuwaiqPay itself is faked here (no network).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDatabase, startApp } from './helpers.js';

const db = freshDatabase();
delete process.env.OPENROUTER_API_KEY;
Object.assign(process.env, { TUWAIQPAY_USERNAME: '+966500000000', TUWAIQPAY_PASSWORD: 'secret-pass', TUWAIQPAY_WEBHOOK_SECRET: 'hook-secret', SITE_URL: 'https://example.test' });
delete process.env.SESSION_SECRET;
delete process.env.SETUP_CODE;
process.env.NETLIFY = 'true'; // accounts are required, like the real site

let app; let cookie = '';
const realFetch = globalThis.fetch;
const sent = []; // what the site sent to TuwaiqPay
let n = 0;
const fake = async (url, opts) => {
  if (!String(url).includes('tuwaiqpay.com.sa')) return realFetch(url, opts);
  const body = JSON.parse(opts.body);
  sent.push({ url: String(url), body, auth: opts.headers.Authorization });
  const json = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  if (String(url).endsWith('/auth/authenticate')) return json(200, { data: { access_token: 'TOKEN', userStatus: 'ACTIVE' }, message: 'SUCCESS' });
  n += 1;
  return json(200, { data: { link: `https://pay.test/${n}`, transactionId: `tx${n}`, merchantTransactionId: `m${n}`, billId: 100 + n, expireDate: new Date(Date.now() + 3600e3).toISOString(), amount: body.amount } });
};
const call = async (method, url, body, extra = {}) => {
  const res = await realFetch(app.base + url, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...extra }, body: body ? JSON.stringify(body) : undefined });
  const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
  return { status: res.status, body: await res.json().catch(() => null) };
};
const notice = (n2, over = {}) => ({ transactionDetails: { transactionId: `tx${n2}`, merchantTransactionId: `m${n2}`, transactionStatus: 'PENDING_SETTLEMENT', paymentDate: '2026-12-30T10:00:00', paymentMethod: { code: 'MADA' }, bill: { id: 100 + n2, status: 'APPROVED', amount: 6, ...over } } }); // the real notice says APPROVED (the document says PAID: both count)
const hook = (body, secret = 'hook-secret') => call('POST', '/api/webhooks/tuwaiqpay', body, secret === null ? {} : { 'x-signature': secret });

before(async () => {
  globalThis.fetch = fake;
  app = await startApp({ seed: false });
  const r = await call('POST', '/api/auth/register', { username: 'owner@example.com', password: 'pw1234', name: 'المالك' });
  assert.ok(r.status < 300, JSON.stringify(r.body));
});
after(async () => { delete process.env.NETLIFY; globalThis.fetch = realFetch; await app?.close(); db.cleanup(); });

test('the page lists the two plans and says payment is ready', async () => {
  const r = await call('GET', '/api/subscription');
  assert.deepEqual(r.body.plans.map((p) => [p.id, p.price]), [['monthly', 6], ['yearly', 28]]);
  assert.equal(r.body.payments_ready, true);
  assert.equal(r.body.status.active, false);
});

test('checkout: the amount comes from the server, the phone is normalised, a link comes back', async () => {
  assert.equal((await call('POST', '/api/subscription/checkout', { plan: 'monthly' })).status, 400); // no phone
  assert.equal((await call('POST', '/api/subscription/checkout', { plan: 'gold', phone: '0501234567' })).status, 400);
  const r = await call('POST', '/api/subscription/checkout', { plan: 'monthly', phone: '٠٥٠١٢٣٤٥٦٧', amount: 0.01 });
  assert.equal(r.status, 200);
  assert.equal(r.body.link, 'https://pay.test/1');
  const bill = sent.find((x) => x.url.endsWith('/integration/bills'));
  assert.equal(bill.body.amount, 6); // not the 0.01 the browser tried
  assert.equal(bill.body.customerMobilePhone, '+966501234567');
  assert.equal(bill.body.redirectUrl, 'https://example.test/#/subscription');
  assert.equal(bill.auth, 'Bearer TOKEN');
  assert.equal(sent[0].body.userNameType, 'MOBILE');
});

test('tapping pay again reuses the open bill (no pile of bills)', async () => {
  const r = await call('POST', '/api/subscription/checkout', { plan: 'monthly', phone: '0501234567' });
  assert.equal(r.body.link, 'https://pay.test/1');
  assert.equal(n, 1);
});

test('the notice is refused without the right secret, and a redirect alone never pays', async () => {
  assert.equal((await hook(notice(1), null)).status, 401);
  assert.equal((await hook(notice(1), 'wrong')).status, 401);
  assert.equal((await call('GET', '/api/subscription')).body.status.active, false);
});

test('a notice for a different amount or bill, or a failed state, changes nothing', async () => {
  assert.equal((await hook(notice(1, { amount: 1 }))).body.ok, false);
  assert.equal((await hook(notice(1, { id: 999 }))).body.ok, false);
  const bad = notice(1); bad.transactionDetails.transactionStatus = 'FAILED';
  assert.equal((await hook(bad)).body.ok, false);
  assert.equal((await hook({ transactionDetails: { transactionId: 'nope', transactionStatus: 'SETTLED', bill: { id: 1, amount: 6 } } })).body.ok, false);
  assert.equal((await call('GET', '/api/subscription')).body.status.active, false);
});

test('a real notice switches the plan on for 30 days; the same notice again adds nothing', async () => {
  const r = await hook(notice(1));
  assert.deepEqual([r.status, r.body.ok], [200, true]);
  const s1 = (await call('GET', '/api/subscription')).body.status;
  assert.equal(s1.active, true);
  const days = Math.round((new Date(s1.until) - Date.now()) / 86400000);
  assert.ok(days >= 29 && days <= 30, `days ${days}`);
  await hook(notice(1)); await hook(notice(1));
  assert.equal((await call('GET', '/api/subscription')).body.status.until, s1.until);
});

test('paying again while subscribed adds the days after the current end', async () => {
  const before = (await call('GET', '/api/subscription')).body.status.until;
  const r = await call('POST', '/api/subscription/checkout', { plan: 'yearly' });
  assert.equal(r.status, 200);
  assert.equal(sent.filter((x) => x.url.endsWith('/integration/bills')).at(-1).body.amount, 28);
  await hook(notice(2, { amount: 28 }));
  const after2 = (await call('GET', '/api/subscription')).body.status.until;
  const added = Math.round((new Date(after2) - new Date(before)) / 86400000);
  assert.equal(added, 365);
});

test('someone not signed in cannot pay; the notice endpoint answers 503 when no secret is set', async () => {
  const saved = process.env.TUWAIQPAY_WEBHOOK_SECRET; delete process.env.TUWAIQPAY_WEBHOOK_SECRET;
  assert.equal((await hook(notice(1))).status, 503);
  process.env.TUWAIQPAY_WEBHOOK_SECRET = saved;
  cookie = '';
  assert.equal((await call('POST', '/api/subscription/checkout', { plan: 'monthly', phone: '0501234567' })).status, 401);
});

test('discount codes: a percent code cuts the price (server side) and counts only once the payment went through; a days code gives free days', async () => {
  const promo = await import('../server/data/promo.js');
  assert.ok((await call('POST', '/api/auth/login', { username: 'owner@example.com', password: 'pw1234' })).status < 300); // the test before this one left the browser signed out
  await promo.saveCodes([
    { code: 'OFF50', kind: 'percent', percent: 50, per_account: 1, limit: 0, active: true },
    { code: 'FREE7', kind: 'days', days: 7, per_account: 1, limit: 0, active: true },
  ]);
  assert.equal((await promo.listCodes()).find((c) => c.code === 'OFF50').percent, 50);
  await assert.rejects(() => promo.saveCodes([{ code: 'BAD', kind: 'percent', percent: 100 }])); // 100% is not a cut

  const red = await call('POST', '/api/subscription/code', { code: 'OFF50' });
  assert.equal(red.status, 200);
  assert.deepEqual(red.body, { kind: 'percent', promo: { code: 'OFF50', percent: 50 } });
  const page = await call('GET', '/api/subscription');
  assert.equal(page.body.promo.percent, 50);
  assert.deepEqual(page.body.plans.map((p) => [p.price, p.pay_price]), [[6, 5], [28, 14]]); // the monthly cut stops at TuwaiqPay's 5-riyal minimum bill

  const before = sent.filter((x) => x.url.endsWith('/integration/bills')).length;
  const co = await call('POST', '/api/subscription/checkout', { plan: 'yearly', phone: '0501234567' });
  assert.equal(co.status, 200);
  const bill = sent.filter((x) => x.url.endsWith('/integration/bills'))[before];
  assert.equal(bill.body.amount, 14); // half of 28, decided by the server
  const id = Number(co.body.link.split('/').pop());
  // not used yet: the payment has not happened
  assert.equal((await promo.listCodes()).find((c) => c.code === 'OFF50').used, 0);
  // the notice for the discounted amount is accepted (and a full-price one is not)
  assert.equal((await hook(notice(id, { amount: 28 }))).body.ok, false);
  assert.equal((await hook(notice(id, { amount: 14 }))).body.ok, true);
  assert.equal((await promo.listCodes()).find((c) => c.code === 'OFF50').used, 1);
  assert.equal((await call('GET', '/api/subscription')).body.promo, null); // the waiting cut is cleared
  // once per account: it cannot be kept again
  assert.equal((await call('POST', '/api/subscription/code', { code: 'OFF50' })).status, 409);

  const free = await call('POST', '/api/subscription/code', { code: 'FREE7' });
  assert.equal(free.body.kind, 'days');
  assert.equal(free.body.status.active, true);
});

test('policies: {monthly_price} / {yearly_price} follow the owner\'s prices', async () => {
  const sec = async () => (await realFetch(app.base + '/api/legal').then((r) => r.json())).sections.find((x) => x.key === 'pricing').text;
  let t = await sec();
  assert.match(t, /٦ ريال سعودي شهريًا/); assert.match(t, /٢٨ ريال سعودي سنويًا/); assert.ok(!t.includes('{monthly_price}'));
  const put = await call('PUT', '/api/admin/settings', { pricing: [{ name: 'الاشتراك الشهري', period: 'شهري', price: 9 }, { name: 'الاشتراك السنوي', period: 'سنوي', price: 49.5 }] });
  assert.ok(put.status < 300, JSON.stringify(put.body));
  t = await sec();
  assert.match(t, /٩ ريال سعودي شهريًا/); assert.match(t, /٤٩٫٥ ريال سعودي سنويًا/);
});

test('owner panel: the customers list shows real accounts with their email, even when hundreds of visitors came after them; visitors are opened separately', async () => {
  const { run } = await import('../server/db/index.js');
  for (let i = 0; i < 260; i += 1) await run("INSERT INTO users (name, username, role, password_hash) VALUES (?, ?, 'guest', '')", 'ضيف', `guest${i}x`);
  assert.ok((await call('POST', '/api/auth/login', { username: 'owner@example.com', password: 'pw1234' })).status < 300);
  const r = await call('GET', '/api/admin/users');
  assert.equal(r.status, 200);
  assert.ok(r.body.users.length >= 1 && r.body.users.every((u) => u.role !== 'guest'));
  assert.ok(r.body.users.some((u) => u.email === 'owner@example.com'));
  assert.ok(r.body.guest_count >= 260);
  const g = await call('GET', '/api/admin/users?guests=1');
  assert.ok(g.body.users.length > 0 && g.body.users.every((u) => u.role === 'guest'));
});
