// /api/legal — the privacy policy and the terms, public (anyone can read them). The owner writes them in the admin panel.
import { Router } from 'express';
import { wrap } from '../http.js';
import { getSettings } from '../data/team.js';

const router = Router();
router.get('/', wrap(async () => (await getSettings()).legal));
// the explainer video (a Google Drive link set by the owner): public, the page only shows the button when it is set
router.get('/info', wrap(async () => ({ help_video: (await getSettings()).help_video || '' })));
export default router;
