// /api/watch — today's minutes; /api/subscription — the plan, the trial and cancelling.
// Paying goes through TuwaiqPay: POST /checkout opens a bill and returns its link; the payment notice (routes/payments.js) switches the plan on.
import { Router } from 'express';
import { wrap } from '../http.js';
import { httpError } from '../lib/errors.js';
import { getSettings } from '../data/team.js';
import * as watch from '../data/watch.js';
import * as promo from '../data/promo.js';
import * as referral from '../data/referral.js';
import * as pay from '../data/payments.js';
import { configured as payConfigured } from '../services/tuwaiqpay.js';

const router = Router();
router.get('/', wrap(async (req) => watch.watchStatus(req.userId)));
router.post('/', wrap(async (req) => watch.addWatch(req.userId, req.body?.seconds)));

export const subRouter = Router();
subRouter.get('/', wrap(async (req) => {
  const { plans, promo: cut } = await pay.plansFor(req.userId);
  return {
    plan: { ...plans[0], trial_days: 5 }, // kept for older screens
    plans,
    promo: cut, // a price-cut code waiting for the next payment ({ code, percent }) or null
    status: await watch.subscriptionOf(req.userId),
    watch: await watch.watchStatus(req.userId),
    payments_ready: payConfigured(),
    phone: await pay.savedPhone(req.userId),
    guest: req.user?.role === 'guest',
  };
}));
// pay: opens the bill at TuwaiqPay and returns the link to go to (the amount comes from the server's plans, never from the browser)
subRouter.post('/checkout', wrap(async (req) => pay.startCheckout(req.user, { plan: String(req.body?.plan || ''), phone: req.body?.phone })));
subRouter.post('/trial', wrap(async () => { throw httpError(503, 'التجربة المجانية مو متاحة الحين.'); }));
// a discount code (the owner's list in the admin panel)
// the owner's codes first; a team member's code (marketing) works here too: it counts for that member and cuts the first payment
subRouter.post('/code', wrap(async (req) => {
  try { return await promo.redeem(req.userId, req.body?.code); } catch (err) {
    if (err.status !== 400) throw err; // «الكود غير صحيح» → maybe a member's code
    const m = await referral.useMemberCode(req.userId, req.body?.code);
    if (!m) throw err;
    return m;
  }
})); // days code → { kind:'days', status }, percent code → { kind:'percent', promo }
subRouter.delete('/code', wrap(async (req) => { await promo.dropCut(req.userId); return { ok: true }; }));
subRouter.post('/cancel', wrap(async (req) => ({ status: await watch.cancelSubscription(req.userId) })));
export default router;
