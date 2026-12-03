// /api/notices — the owner's messages for this learner (they also ride along with /api/boot).
import { Router } from 'express';
import { wrap } from '../http.js';
import { unreadFor, markSeen } from '../data/notifications.js';

const router = Router();
router.get('/', wrap(async (req) => ({ notices: await unreadFor(req.user || { id: req.userId, role: 'user' }) })));
router.post('/seen', wrap(async (req) => { if (req.userId) await markSeen(req.userId, req.body?.upto); return { ok: true }; }));

export default router;
