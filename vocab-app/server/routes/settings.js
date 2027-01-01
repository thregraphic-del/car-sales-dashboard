// /api/version, /api/config, /api/me — app identity and the learner's settings.
import { Router } from 'express';
import { config } from '../config.js';
import { publicContact } from '../data/team.js';
import { wrap, str } from '../http.js';
import { aiStatus, checkModel } from '../services/ai.js';
import { ttsInfo } from '../services/tts.js';
import { ensureUser, updateUser, publicUser } from '../data/users.js';
import { dialect, get, run } from '../db/index.js';
import { paidFor, setPaid, isOwner } from '../lib/paid.js';
import { ov } from '../lib/overrides.js';
import { getOverride } from '../data/suggested-fields.js';

const router = Router();
const STARTED = new Date().toISOString();

router.get('/version', (_req, res) => res.json({ app: config.app.name, version: config.app.version, ui: 'v3', started_at: STARTED }));

/** The app settings + the learner (also sent inside /api/boot). */
export const buildConfig = async (req) => ({
  ...(await checkModel(), {}),
  app: { name: config.app.name, version: config.app.version, production: config.app.production, timezone: config.app.timezone },
  ai: aiStatus(),
  tts: ttsInfo(),
  user: publicUser(await ensureUser(req.userId)),
  tours: await toursSeen(req.userId),
  database: { engine: await dialect() },
  auth: { required: config.auth.required },
  features: { demo_reset: config.features.demoReset },
  paid: await paidFor(req),
  can_set_paid: isOwner(req),
  contact: await publicContact(),
  fields: await getOverride(), // the owner's arrangement of the suggested channels (null = the built-in list)
  limits: { daily_goal_min: config.limits.dailyGoalMin, daily_goal_max: config.limits.dailyGoalMax, import_chunk_rows: config.limits.importChunkRows, practice_size: config.limits.practiceDefault, translate_lanes: config.limits.translateLanes, share_ios_url: ov('share.ios_shortcut_url', '') },
});
router.get('/config', wrap(buildConfig));

/** 🔒 the owner switches the paid AI features (summary, recaps) on or off for herself. */
router.post('/paid', wrap(async (req) => ({ ok: true, paid: await setPaid(req, req.body) })));

router.patch('/me', wrap(async (req) => {
  const b = req.body || {};
  const patch = {};
  const { dailyGoalMin: lo, dailyGoalMax: hi } = config.limits;
  if (typeof b.name === 'string') patch.name = str(b.name.trim(), 60) || 'Learner';
  if (b.daily_goal !== undefined) patch.daily_goal = Math.max(lo, Math.min(hi, Math.round(Number(b.daily_goal)) || config.learning.defaultDailyGoal));
  if (b.speak_arabic !== undefined) patch.speak_arabic = b.speak_arabic ? 1 : 0;
  if (b.speech_rate !== undefined) patch.speech_rate = Math.max(0.5, Math.min(1.5, Number(b.speech_rate) || 1));
  return publicUser(await updateUser(req.userId, patch));
}));

// 👋 the page explanations a learner has already seen — kept on the account, so each shows once on any device
async function toursSeen(userId) {
  try { return JSON.parse((await get('SELECT value FROM app_settings WHERE key = ?', `tours:${userId}`))?.value || '[]'); } catch { return []; }
}
router.post('/me/tours', wrap(async (req) => {
  const k = String(req.body?.tour || '').replace(/[^a-z]/g, '').slice(0, 20);
  if (!k) return { tours: await toursSeen(req.userId) };
  const list = [...new Set([...(await toursSeen(req.userId)), k])].slice(0, 40);
  await run('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', `tours:${req.userId}`, JSON.stringify(list));
  return { tours: list };
}));

export default router;
