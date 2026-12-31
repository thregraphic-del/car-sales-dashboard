// /api/legal — the five public pages (prices, terms, privacy, refund, contact), readable by anyone. The owner edits each one in the
// admin panel; a page she left empty shows its default text (server/data/legal-defaults.js).
import { Router } from 'express';
import { wrap } from '../http.js';
import { getSettings } from '../data/team.js';
import { LEGAL_KEYS, LEGAL_TITLES } from '../data/legal-defaults.js';
import { plans } from '../data/payments.js';

const ar = (n) => String(n).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d]).replace('.', '٫');
/** Put the current plan prices into {monthly_price} / {yearly_price} (and their days), so policy text and price page never disagree. */
export const fillPrices = (text, list) => {
  const by = Object.fromEntries(list.map((p) => [p.id, p]));
  return String(text ?? '')
    .replaceAll('{monthly_price}', ar(by.monthly?.price ?? '')).replaceAll('{yearly_price}', ar(by.yearly?.price ?? ''));
};

const router = Router();
router.get('/', wrap(async () => {
  const [{ legal }, list] = await Promise.all([getSettings(), plans()]);
  return { sections: LEGAL_KEYS.map((key) => ({ key, title: LEGAL_TITLES[key], text: fillPrices(legal[key], list) })) };
}));
// the explainer video (a Google Drive link set by the owner): public, the page only shows the button when it is set
router.get('/info', wrap(async () => ({ help_video: (await getSettings()).help_video || '' })));
export default router;
