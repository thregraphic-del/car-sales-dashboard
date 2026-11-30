// /api/watch — today's minutes; /api/subscription — the plan, the trial and cancelling.
// The payment is not linked yet: nobody can start a paid plan from here until the payment provider is connected.
import { Router } from 'express';
import { wrap } from '../http.js';
import { httpError } from '../lib/errors.js';
import { getSettings } from '../data/team.js';
import * as watch from '../data/watch.js';
import { get, run } from '../db/index.js';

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
// a discount code: one month free, once per account (the code is the PROMO_CODE setting, «000» by default)
subRouter.post('/code', wrap(async (req) => {
  const code = String(req.body?.code || '').trim();
  if (!code) throw httpError(400, 'اكتبي الكود.');
  if (code !== (process.env.PROMO_CODE || '000')) throw httpError(400, 'الكود غير صحيح.');
  const used = await get('SELECT value FROM app_settings WHERE key = ?', `promo:${req.userId}`);
  if (used?.value) throw httpError(409, 'استخدمتِ هذا الكود قبل.');
  await run('INSERT INTO app_settings (key, value) VALUES (?, ?)', `promo:${req.userId}`, code);
  return { status: await watch.startSubscription(req.userId, { days: 30 }) };
}));
subRouter.post('/cancel', wrap(async (req) => ({ status: await watch.cancelSubscription(req.userId) })));
export default router;
