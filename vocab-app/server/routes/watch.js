// /api/watch — today's minutes; /api/subscription — the plan, the trial and cancelling.
// The payment is not linked yet: nobody can start a paid plan from here until the payment provider is connected.
import { Router } from 'express';
import { wrap } from '../http.js';
import { httpError } from '../lib/errors.js';
import { getSettings } from '../data/team.js';
import * as watch from '../data/watch.js';
import * as promo from '../data/promo.js';

const router = Router();
router.get('/', wrap(async (req) => watch.watchStatus(req.userId)));
router.post('/', wrap(async (req) => watch.addWatch(req.userId, req.body?.seconds)));

export const subRouter = Router();
subRouter.get('/', wrap(async (req) => {
  const s = await getSettings();
  const first = s.pricing?.find((p) => p.name && Number(p.price) > 0);
  return {
    plan: { name: first?.name || 'الاشتراك الشهري', price: Number(first?.price) || 6, period: first?.period || 'شهري', trial_days: 5 },
    status: await watch.subscriptionOf(req.userId),
    watch: await watch.watchStatus(req.userId),
    payments_ready: false,
  };
}));
subRouter.post('/trial', wrap(async () => { throw httpError(503, 'الدفع ما انربط بعد، فما نقدر نفعّل التجربة الحين. جرّب لاحقاً.'); }));
// a discount code (the owner's list in the admin panel)
subRouter.post('/code', wrap(async (req) => ({ status: await promo.redeem(req.userId, req.body?.code) })));
subRouter.post('/cancel', wrap(async (req) => ({ status: await watch.cancelSubscription(req.userId) })));
export default router;
