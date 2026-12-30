// POST /api/webhooks/tuwaiqpay — TuwaiqPay tells us a bill was paid. No login (it is TuwaiqPay calling): the secret header is the proof.
// Answer fast (200) and only after the payment was really applied; a 500 makes TuwaiqPay send the notice again.
import { Router } from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { applyNotice } from '../data/payments.js';
import { webhookHeader, webhookReady, webhookSecret } from '../services/tuwaiqpay.js';

const sha = (v) => createHash('sha256').update(String(v)).digest();
const router = Router();

router.post('/tuwaiqpay', async (req, res) => {
  if (!webhookReady()) { console.error('TuwaiqPay webhook: TUWAIQPAY_WEBHOOK_SECRET is not set — notice refused'); return res.status(503).json({ error: 'not configured' }); }
  const sent = req.headers[webhookHeader()];
  if (typeof sent !== 'string' || !timingSafeEqual(sha(sent), sha(webhookSecret()))) { console.error('TuwaiqPay webhook: wrong secret — refused'); return res.status(401).json({ error: 'unauthorized' }); }
  try {
    const r = await applyNotice(req.body);
    console.log(`TuwaiqPay webhook: ${r.ok ? 'ok' : 'ignored'} (${r.reason}) tx=${String(req.body?.transactionDetails?.transactionId || '').slice(0, 12)}`);
    return res.status(200).json({ ok: r.ok });
  } catch (err) {
    console.error(`TuwaiqPay webhook: failed to apply — ${err.message}`);
    return res.status(500).json({ error: 'retry' });
  }
});
export default router;
