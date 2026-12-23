// /api/legal — the five public pages (prices, terms, privacy, refund, contact), readable by anyone. The owner edits each one in the
// admin panel; a page she left empty shows its default text (server/data/legal-defaults.js).
import { Router } from 'express';
import { wrap } from '../http.js';
import { getSettings } from '../data/team.js';
import { LEGAL_KEYS, LEGAL_TITLES } from '../data/legal-defaults.js';

const router = Router();
router.get('/', wrap(async () => {
  const legal = (await getSettings()).legal;
  return { sections: LEGAL_KEYS.map((key) => ({ key, title: LEGAL_TITLES[key], text: legal[key] })) };
}));
// the explainer video (a Google Drive link set by the owner): public, the page only shows the button when it is set
router.get('/info', wrap(async () => ({ help_video: (await getSettings()).help_video || '' })));
export default router;
