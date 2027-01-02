// /api/today, /api/stats, /api/practice, /api/review — the daily learning loop.
import { subscriptionOf, practiceStatus, canTrainWord } from '../data/watch.js';
import { isOwner } from '../lib/paid.js';
import { Router } from 'express';
import { config } from '../config.js';
import { wrap, num, idList, oneOf } from '../http.js';
import { httpError } from '../lib/errors.js';
import { GRADES } from '../lib/srs.js';
import * as learning from '../data/learning.js';
import { listWordsLite } from '../data/words.js';
import { all } from '../db/index.js';

const router = Router();

/** The home page's numbers (also sent inside /api/boot). */
export async function buildToday(userId) {
  const words = await listWordsLite(userId); // the light list (no examples, no answer history): the home page shows only numbers
  const [plan, stats] = [await learning.getTodayPlan(userId, words), await learning.stats(userId, words)];
  const { viewsToday } = await import('../data/goal.js');
  // the home page needs only these three fields of each word (the last-day review, the rescue) — not the whole word
  const brief = words.map((w) => ({ uv_id: w.uv_id, level: w.level, saved_at: w.saved_at }));
  return { plan, stats, watch_goal: await viewsToday(userId), brief };
}
router.get('/today', wrap((req) => buildToday(req.userId)));
router.post('/streak/rescue', wrap(async (req) => learning.rescueStreak(req.userId, { doubled: req.body?.doubled === true })));
router.post('/today/extend', wrap(async (req) => learning.extendTodayPlan(req.userId, Math.max(1, Math.min(20, num(req.body?.count) || 5)))));
router.get('/stats', wrap(async (req) => ({ ...(await learning.stats(req.userId)), pro: (await subscriptionOf(req.userId)).active })));

// 📅 Every day since the start: answers (right/wrong), words saved, words seen — from the saved logs.
router.get('/calendar', wrap(async (req) => {
  const u = req.userId;
  // answers to yesterday's words (source «lastday») are not today's practice: they are left out of the day's counts
  const rev = await all("SELECT substr(created_at, 1, 10) AS d, COUNT(*) AS n, SUM(correct) AS ok FROM review_logs WHERE user_id = ? AND source <> 'lastday' GROUP BY substr(created_at, 1, 10)", u);
  const sav = await all("SELECT substr(saved_at, 1, 10) AS d, COUNT(*) AS n FROM user_vocabulary WHERE user_id = ? AND saved_at IS NOT NULL AND state = 'saved' GROUP BY substr(saved_at, 1, 10)", u);
  const seen = await all('SELECT day AS d, COUNT(*) AS n FROM word_views WHERE user_id = ? GROUP BY day', u);
  const days = {};
  const put = (d, k, v) => { if (!d) return; (days[d] ||= { answers: 0, right: 0, saved: 0, seen: 0 })[k] = Number(v || 0); };
  for (const r of rev) { put(r.d, 'answers', r.n); put(r.d, 'right', r.ok); }
  for (const r of sav) put(r.d, 'saved', r.n);
  for (const r of seen) put(r.d, 'seen', r.n);
  const user = await all('SELECT daily_goal FROM users WHERE id = ?', u);
  return { days, goal: Number(user[0]?.daily_goal || 10) };
}));

const PRACTICE_OVER = 'خلصت تدريب اليوم (١٠ كلمات للحساب المجاني). ارجع بكرة أو اشترك.';
router.get('/practice', wrap(async (req) => {
  // the free plan: 10 different words a day, then the «كمّل بكرة / كمّل الحين» card
  let cap = Infinity;
  if (!isOwner(req)) {
    const st = await practiceStatus(req.userId);
    if (st.left <= 0) throw Object.assign(httpError(403, PRACTICE_OVER), { code: 'practice_limit' });
    cap = st.left;
  }
  const set = await learning.practiceSet(req.userId, {
  ids: req.query.ids ? idList(req.query.ids, 1000) : undefined,
  exact: req.query.exact === '1',
  group_id: num(req.query.group_id),
  source_id: num(req.query.source_id),
  vids: req.query.vids ? idList(req.query.vids, 1000) : undefined,
  seen: req.query.seen ? idList(req.query.seen, 2000) : undefined,
  focus: oneOf(req.query.focus, ['smart', 'difficult', 'due', 'new'], 'smart'),
  size: Math.max(1, Math.min(cap, config.limits.practiceMax, num(req.query.size) || (num(req.query.source_id) ? config.limits.practiceDefault : 10))), // never more words than the free plan has left today
  });
  return set;
}));

const REVIEW_SOURCE = /^(flashcard|today|listening|quiz|lastday|game:[a-z0-9-]{1,40})$/;
router.post('/review', wrap(async (req) => {
  const { uv_id: uvId, grade, source } = req.body || {};
  if (!GRADES.includes(grade)) throw httpError(400, 'grade must be hard, good or easy');
  const id = num(uvId);
  if (!id) throw httpError(400, 'ما فيه كلمة.');
  if (!isOwner(req) && !(await canTrainWord(req.userId, id))) throw Object.assign(httpError(403, PRACTICE_OVER), { code: 'practice_limit' });
  return learning.recordReview(req.userId, id, grade, typeof source === 'string' && REVIEW_SOURCE.test(source) ? source : 'flashcard');
}));

export default router;
