// 🤝 Marketing by commission: how each person came (link / code), the ledger of payments, the wallet (hold → paid / rejected), the notices.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDatabase, startApp } from './helpers.js';

const db = freshDatabase();
delete process.env.OPENROUTER_API_KEY; delete process.env.SESSION_SECRET; delete process.env.SETUP_CODE;
process.env.NETLIFY = 'true';
let app; let cookie = '';
let team; let referral; let notices; let users;
const call = async (method, url, body) => {
  const res = await fetch(app.base + url, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
  return { status: res.status, body: await res.json().catch(() => null) };
};
before(async () => {
  app = await startApp({ seed: false });
  team = await import('../server/data/team.js'); referral = await import('../server/data/referral.js'); notices = await import('../server/data/notifications.js'); users = await import('../server/data/users.js');
  assert.ok((await call('POST', '/api/auth/register', { username: 'owner@example.com', password: 'pw1234', name: 'المالك' })).status < 300); // the first account is the owner
});
after(async () => { delete process.env.NETLIFY; await app?.close(); db.cleanup(); });

test('link vs code sign-ups, payments, the commission of each payment, and the notices', async () => {
  const mk = (n) => users.createAccount({ username: n, passwordHash: 'x', name: n });
  const marketer = await mk('marketer'); const a = await mk('a'); const b = await mk('b'); const c = await mk('c');
  const m = await team.join(marketer.id, { name: 'Ahmed', email: 'ahmed@example.com', phone: '' });
  assert.equal(await team.noteReferral(a.id, m.code, 'link'), true);
  assert.equal(await team.noteReferral(b.id, m.code.toLowerCase(), 'code'), true);
  assert.equal(await team.noteReferral(marketer.id, m.code, 'code'), false, 'your own code does not count');
  await team.noteReferral(a.id, m.code, 'code'); // a second try never changes how a came
  let st = await referral.statsFor(m.id);
  assert.deepEqual([st.signups, st.signups_link, st.signups_code], [2, 1, 1]);
  // the member and the owner were told
  const mine = await notices.unreadFor({ id: marketer.id, role: 'user', created_at: '2000-01-01' });
  assert.ok(mine.some((n) => /رابط/.test(n.title)) && mine.some((n) => /كودك/.test(n.title)), 'one notice for the link, one for the code');
  const owner = (await users.findByUsername('owner@example.com'));
  assert.ok((await notices.unreadFor({ id: owner.id, role: 'admin', created_at: '2000-01-01' })).some((n) => /تسجيل جديد/.test(n.title)));

  // payments: 20% of what was PAID (after the discount)
  await run_sql('email', a.id, 'a@example.com'); await run_sql('email', b.id, 'b@example.com');
  await referral.onPaid(a.id, 'tx-a', 'monthly', 6, { listPrice: 6 });
  await referral.onPaid(b.id, 'tx-b', 'yearly', 23.8, { listPrice: 28 }); // 15% welcome discount
  st = await referral.statsFor(m.id);
  assert.deepEqual([st.payers, st.monthly, st.yearly, st.revenue_cents, st.commission_cents], [2, 1, 1, 2980, 596]); // (6 + 23.80) × 20%
  const d = await referral.memberDetail(m.id);
  assert.equal(d.clients.length, 2);
  const ca = d.clients.find((x) => x.email === 'a@example.com'); const cb = d.clients.find((x) => x.email === 'b@example.com');
  assert.deepEqual([ca.source, ca.paid, ca.plan], ['link', true, 'monthly']);
  assert.deepEqual([cb.source, cb.paid, cb.plan, cb.commission_cents], ['code', true, 'yearly', 476]);
  const pb = d.payments.find((x) => x.email === 'b@example.com');
  assert.deepEqual([pb.list_cents, pb.discount_cents, pb.amount_cents, pb.source, pb.commission_cents], [2800, 420, 2380, 'code', 476]);
  assert.equal(d.wallet.earned, 596);
  assert.ok((await notices.unreadFor({ id: marketer.id, role: 'user', created_at: '2000-01-01' })).some((n) => /عمولة/.test(n.title)));
  // the owner's detail page answers over HTTP too
  assert.equal((await call('GET', `/api/admin/team/${m.id}/detail`)).body.clients.length, 2);

  // wallet: minimum 50, hold on request, paid = gone for good, rejected = back
  await team.addCredit(m.id, 100, 'test');
  const me = await team.memberOfUser(marketer.id);
  const bank = { holder: 'Ahmed Ali', bank: 'Al Rajhi', iban: 'SA0380000000608010167519' };
  await assert.rejects(() => team.requestPayout(me, { amount: 49, ...bank }), /أقل مبلغ/);
  await assert.rejects(() => team.requestPayout(me, { amount: 60, ...bank, iban: 'SA12' }), /الآيبان/);
  await assert.rejects(() => team.requestPayout(me, { amount: 999, ...bank }), /أكبر من رصيدك/);
  let sum = await team.requestPayout(me, { amount: 60, ...bank });
  assert.equal(sum.pending, 6000); assert.equal(sum.available, 4596, 'the amount is held at once'); // 10,596 earned − 6,000 held
  await assert.rejects(() => team.requestPayout(me, { amount: 100, ...bank }), /أقل مبلغ/); // what is left (45.96) is under the minimum: the same money cannot be asked for twice
  const list = await team.listPayouts();
  assert.equal(list[0].bank.iban, bank.iban); assert.equal(list[0].status, 'pending');
  await team.decidePayout(list[0].id, 'reject', 'رقم الآيبان ما يطابق');
  sum = await team.summary(me);
  assert.equal(sum.pending, 0); assert.equal(sum.available, 10596, 'rejected: the held amount is back');
  sum = await team.requestPayout(me, { amount: 50, ...bank });
  await team.decidePayout((await team.listPayouts())[0].id, 'paid', '');
  sum = await team.summary(me);
  assert.deepEqual([sum.paid, sum.pending, sum.available], [5000, 0, 5596], 'paid: gone for good');
  const after = await notices.unreadFor({ id: marketer.id, role: 'user', created_at: '2000-01-01' });
  assert.ok(after.some((n) => /تم تحويل/.test(n.title)) && after.some((n) => /تعذّر/.test(n.title)));
});

test('the owner can switch a member\'s link and code off (no new sign-ups, no welcome discount)', async () => {
  const mk = (n) => users.createAccount({ username: n, passwordHash: 'x', name: n });
  const mm = await mk('m2'); const x = await mk('x'); const y = await mk('y');
  const m = await team.join(mm.id, { name: 'Sara', email: '', phone: '' });
  assert.equal(await team.noteReferral(x.id, m.code, 'link'), true);
  assert.ok(await referral.discountFor(x.id), 'the welcome discount is there while the code is on');
  await referral.setRates(m.id, { active: false });
  assert.equal(await team.noteReferral(y.id, m.code, 'link'), false);
  assert.equal(await referral.discountFor(x.id), null);
  await referral.setRates(m.id, { discount: 10 }); // saving other rates keeps it off
  assert.equal((await referral.ratesOf(m.id)).active, false);
  await referral.setRates(m.id, { active: true });
  assert.equal(await team.noteReferral(y.id, m.code, 'link'), true);
});

async function run_sql(kind, uid, v) {
  const { run } = await import('../server/db/index.js');
  await run('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', `${kind}:${uid}`, v);
}
