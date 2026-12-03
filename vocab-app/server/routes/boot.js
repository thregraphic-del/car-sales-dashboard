// /api/boot — everything the app needs to OPEN in one request: the sign-in state, the settings, the groups
// and (on the home page) today's numbers. Opening the site used to send four requests at once, and on the
// hosting each one started its own cold function and database connection; now it is one.
import { Router } from 'express';
import { wrap } from '../http.js';
import * as auth from '../services/auth.js';
import { publicUser } from '../data/users.js';
import { listGroups } from '../data/learning.js';
import { buildConfig } from './settings.js';
import { buildToday } from './learning.js';
import { unreadFor } from '../data/notifications.js';

const router = Router();

router.get('/boot', wrap(async (req) => {
  const out = { auth: { ...await auth.status(req.user), user: publicUser(req.user) } };
  if (!out.auth.logged_in) return out; // not signed in: only the state the login page needs
  const [cfg, groups, today, notices] = await Promise.all([
    buildConfig(req),
    listGroups(req.userId),
    req.query.today === '1' ? buildToday(req.userId) : null,
    unreadFor(req.user || { id: req.userId, role: 'user' }).catch(() => []), // the owner's messages this learner has not seen
  ]);
  return { ...out, config: cfg, groups, today, notices };
}));

export default router;
