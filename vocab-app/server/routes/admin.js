// /api/admin — the owner's panel: numbers, customers, the team and payouts, prices and contact details.
// Only the administrator account (or the single local learner) can use it.
import { Router } from 'express';
import { get } from '../db/index.js';
import { wrap, idParam } from '../http.js';
import { httpError } from '../lib/errors.js';
import { plans, MIN_BILL } from '../data/payments.js';
import * as promo from '../data/promo.js';
import * as referral from '../data/referral.js';
import { isOwner } from '../lib/paid.js';
import { creditStatus } from '../data/credits.js';
import { getSettings, saveSettings, overview, listUsers, listTeam, addCredit, listPayouts, decidePayout } from '../data/team.js';
import * as curated from '../data/curated.js';
import * as suggested from '../data/suggested-fields.js';
import { listSettings, saveSetting, resetSetting, auditLog } from '../data/settings-registry.js';
import { usersWithStatus, userAction, searchWords, editWord, systemStatus } from '../data/admin-tools.js';
import * as metrics from '../data/admin-metrics.js';
import { listSales, addSale, deleteSale } from '../data/finance.js';
import { syncPaidSales } from '../data/payments.js';
import { listFeedback } from '../data/feedback.js';
import { createNotice, deleteNotice, listNotices, AUDIENCES } from '../data/notifications.js';

const router = Router();
router.use((req, _res, next) => (isOwner(req) ? next() : next(httpError(403, 'هذه اللوحة لصاحب الموقع فقط.'))));

router.get('/overview', wrap(async () => ({ ...(await overview()), credits: await creditStatus().catch(() => null) })));
router.get('/users', wrap(async (req) => {
  const guests = req.query.guests === '1';
  const guest_count = (await get("SELECT COUNT(*) AS n FROM users WHERE role = 'guest'"))?.n || 0;
  return { users: await usersWithStatus(await listUsers(guests ? 200 : 500, { guests })), guests, guest_count: Number(guest_count) };
}));
router.post('/users/:id', wrap(async (req) => userAction(idParam(req), req.body?.action, req.body || {}, req.user)));
// each member with their link stats (opened / signed up / paid / money / commission) and their rates (default or their own)
const teamWithStats = async () => { const all = await referral.allStats(); return Promise.all((await listTeam()).map(async (m) => ({ ...m, stats: all.get(m.id) || (await referral.statsFor(m.id)), rates: await referral.ratesOf(m.id) }))); };
router.get('/team/:id/detail', wrap(async (req) => referral.memberDetail(idParam(req))));
router.get('/team', wrap(async () => ({ members: await teamWithStats() })));
router.put('/team/:id/rates', wrap(async (req) => { await referral.setRates(idParam(req), req.body || {}); return { members: await teamWithStats(), detail: await referral.memberDetail(idParam(req)) }; }));
router.post('/team/:id/credit', wrap(async (req) => ({ ok: true, ...(await addCredit(idParam(req), req.body?.amount, req.body?.note)), members: await teamWithStats() })));
router.get('/payouts', wrap(async () => ({ payouts: await listPayouts() })));
// 🎬 shared videos: the queue waits here; publish with a category, reject, or take a published one down
// 📺 the channels suggested in «أضف»: she arranges them; «الافتراضي» brings the built-in list back
router.get('/suggested', wrap(async () => ({ fields: await suggested.getOverride() })));
router.put('/suggested', wrap(async (req) => { const fields = await suggested.saveOverride(req.body?.fields); const { audit } = await import('../data/settings-registry.js'); await audit(req.user, `رتّب القنوات المقترحة (${fields.length} مجال)`); return { ok: true, fields }; }));
router.delete('/suggested', wrap(async (req) => { await suggested.resetOverride(); const { audit } = await import('../data/settings-registry.js'); await audit(req.user, 'أرجع القنوات المقترحة للافتراضي'); return { ok: true }; }));
router.get('/curated', wrap(async () => ({ ...(await curated.adminView()), categories: curated.CATEGORIES })));
router.get('/promos', wrap(async () => ({ codes: await promo.listCodes(), plans: (await plans()).map((p) => ({ id: p.id, name: p.name, price: p.price })), min_bill: MIN_BILL }))); // the plans + the payment gateway's minimum let the panel warn about a cut that goes under it
router.put('/promos', wrap(async (req) => ({ codes: await promo.saveCodes(req.body?.codes) })));
router.get('/curated/all', wrap(async () => ({ clips: await curated.allClips(), categories: curated.CATEGORIES })));
router.post('/curated/add', wrap(async (req) => { const r = await curated.addDirect(req.body?.url, req.body?.category); const { audit } = await import('../data/settings-registry.js'); await audit(req.user, 'أضاف مقطعًا للمقاطع المقترحة', { url: String(req.body?.url || '').slice(0, 80) }); return r; }));
router.post('/curated/publish', wrap(async (req) => curated.publish(String(req.body?.id || ''), String(req.body?.category || ''))));
router.post('/curated/reject', wrap(async (req) => curated.reject(String(req.body?.id || ''))));
router.post('/curated/unpublish', wrap(async (req) => curated.unpublish(String(req.body?.id || ''))));
router.post('/payouts/:id', wrap(async (req) => ({ ok: true, payouts: await decidePayout(idParam(req), req.body?.action, req.body?.note) })));
router.get('/settings', wrap(async () => ({ settings: await getSettings() })));
router.put('/settings', wrap(async (req) => ({ ok: true, settings: await saveSettings(req.body || {}) })));

// 📊 the real numbers: the home screen, the page behind each button, one customer, the money, the opinions
router.get('/dashboard', wrap(async () => ({ ...(await metrics.overview()), finance: await metrics.finance() })));
router.get('/metric/:name', wrap(async (req) => metrics.metric(String(req.params.name))));
router.get('/users/:id/detail', wrap(async (req) => metrics.userDetail(idParam(req))));
router.get('/finance', wrap(async (req) => {
  await syncPaidSales(); // a paid bill that is not in the ledger yet goes in first
  const all = await listSales();
  const period = await metrics.financeRange(String(req.query.range || 'month'));
  return { sales: all.filter((s) => !period.from || String(s.date).slice(0, 10) >= period.from), finance: await metrics.finance(), period };
}));
router.post('/finance/sales', wrap(async (req) => { await addSale(req.body || {}); const { audit } = await import('../data/settings-registry.js'); await audit(req.user, `سجّل بيعة ${Number(req.body?.amount) || 0} ريال`); return { sales: await listSales(), finance: await metrics.finance() }; }));
router.delete('/finance/sales/:id', wrap(async (req) => { await deleteSale(idParam(req)); return { sales: await listSales(), finance: await metrics.finance() }; }));
router.get('/feedback', wrap(async (req) => ({ items: await listFeedback(req.userId, { admin: true }) })));
// ⚙️ the settings list (drawn from one registry), 📜 the audit log
router.get('/config', wrap(async () => ({ groups: await listSettings() })));
router.put('/config', wrap(async (req) => ({ value: await saveSetting(String(req.body?.key || ''), req.body?.value, req.user), groups: await listSettings() })));
router.delete('/config/:key', wrap(async (req) => ({ value: await resetSetting(String(req.params.key), req.user), groups: await listSettings() })));
router.get('/audit', wrap(async () => ({ log: await auditLog(150) })));
// 📣 messages to everybody
router.get('/notices', wrap(async () => ({ notices: await listNotices(), audiences: AUDIENCES })));
router.post('/notices', wrap(async (req) => {
  const id = await createNotice(req.body || {});
  const { audit } = await import('../data/settings-registry.js');
  await audit(req.user, `أرسل رسالة: ${String(req.body?.title || '').slice(0, 40)}`, { notice: id });
  return { id, notices: await listNotices() };
}));
router.delete('/notices/:id', wrap(async (req) => { await deleteNotice(idParam(req)); return { notices: await listNotices() }; }));
// 📚 the dictionary editor
router.get('/words', wrap(async (req) => ({ words: await searchWords(req.query.q) })));
router.put('/words/:id', wrap(async (req) => editWord(idParam(req), req.body || {}, req.user)));
// 🖥️ the system
router.get('/system', wrap(async () => ({ ...(await systemStatus()), credits: await creditStatus().catch(() => null) })));

export default router;
