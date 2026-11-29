// /api/legal — the privacy policy and the terms, public (anyone can read them). The owner writes them in the admin panel.
import { Router } from 'express';
import { wrap } from '../http.js';
import { getSettings } from '../data/team.js';

const router = Router();
router.get('/', wrap(async () => (await getSettings()).legal));
export default router;
