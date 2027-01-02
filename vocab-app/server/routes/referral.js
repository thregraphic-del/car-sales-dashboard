// /api/ref — marketing by link/code: the visit (public, once per browser) and the claim (a signed-in person came through a link/code).
import { Router } from 'express';
import { wrap } from '../http.js';
import { isGuest } from '../lib/guest.js';
import * as referral from '../data/referral.js';

const router = Router();
router.post('/visit', wrap(async (req) => referral.recordVisit(req.body?.code)));
router.post('/claim', wrap(async (req) => (isGuest(req.user) ? { ok: false } : referral.claim(req.userId, req.body?.code, req.body?.source === 'code' ? 'code' : 'link'))));
export default router;
