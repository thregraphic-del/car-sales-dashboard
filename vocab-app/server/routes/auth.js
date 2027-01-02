// /api/auth — accounts for the website: register, login, logout, password.
import crypto from 'node:crypto';
import { Router } from 'express';
import { config } from '../config.js';
import { noteReferral } from '../data/team.js';
import { wrap } from '../http.js';
import * as auth from '../services/auth.js';
import { publicUser, getUser } from '../data/users.js';
import { httpError } from '../lib/errors.js';
import { get } from '../db/index.js';
import { signupAllowed, verifyRequired, startVerify, isPendingVerify, checkVerify, releaseStalePending } from '../services/signup.js';
import { setEmail, emailOf, setPhone, phoneOf, sendResetCode, resetWithCode } from '../services/recovery.js';

const router = Router();

function setCookie(res, value, maxAgeSeconds) {
  const parts = [`${config.auth.cookieName}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSeconds}`];
  if (config.app.production) parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}
const startSession = async (res, user) => setCookie(res, await auth.createSessionToken(user), config.auth.sessionDays * 86400);

router.get('/status', wrap(async (req) => ({ ...await auth.status(req.user), user: publicUser(req.user) })));

router.post('/guest', wrap(async (req, res) => {
  if (req.user) return { ok: true, user: publicUser(req.user) };
  const user = await auth.startGuest(req.ip);
  await startSession(res, user);
  return { ok: true, user: publicUser(user) };
}));

router.post('/setup', wrap(async (req, res) => {
  const user = await auth.setup(req.body || {}, req.ip);
  await startSession(res, user);
  return { ok: true, user: publicUser(user) };
}));

router.post('/register', wrap(async (req, res) => {
  // An email that already has an account: if the password written is that account's password, the
  // learner is signed in to it (e.g. the same account on a second phone). Otherwise nothing is created.
  const existingEmail = String(req.body?.email || '').trim().toLowerCase();
  await releaseStalePending(existingEmail); // an address held by an old unconfirmed sign-up is free again
  const owner = existingEmail ? await get('SELECT value FROM app_settings WHERE key = ?', `email-user:${existingEmail}`) : null;
  if (owner?.value) {
    const holder = await get('SELECT username FROM users WHERE id = ?', Number(owner.value));
    let user;
    try {
      user = await auth.login({ username: holder?.username, password: req.body?.password }, req.ip);
    } catch (err) {
      if (err.status === 429) throw err; // too many tries: say so
      throw httpError(409, 'هذا الإيميل مسجّل. إذا هو حسابك اكتب كلمة مروره وبندخلك عليه، وإذا ما تذكرينها استخدمي «نسيت كلمة المرور».');
    }
    if (await isPendingVerify(user.id)) throw httpError(403, 'أكّدي إيميلك أولاً: الكود اللي وصلك على الإيميل.');
    if (req.user?.role === 'guest') await auth.moveGuestWords(req.user.id, user.id); // the guest's words come along
    await startSession(res, user);
    return { ok: true, user: publicUser(user), signed_in: true };
  }
  // when the server can send mail: an email is required, a few new accounts per address a day, and the email must be confirmed
  if (verifyRequired()) {
    if (!String(req.body?.email || '').trim()) throw httpError(400, 'اكتب الإيميل، نرسل لك كود التأكيد عليه.');
    await signupAllowed(req.ip);
  }
  // sign-up is email + password only: the login name is made here (the email is the way in)
  const body = { ...(req.body || {}) };
  if (!String(body.username || '').trim()) body.username = `learner${crypto.randomBytes(5).toString('hex')}`;
  if (!String(body.name || '').trim()) body.name = String(body.email || '').split('@')[0].slice(0, 60) || 'متعلم';
  const user = await auth.register(body, req.ip, req.user);
  if (req.body?.email) await setEmail(user.id, req.body.email).catch(() => {});
  if (verifyRequired()) {
    await startVerify(user.id, String(req.body.email).trim()); // no session until the code is entered
    return { ok: true, verify: true, email: String(req.body.email).trim() };
  }
  if (req.body?.phone) await setPhone(user.id, req.body.phone).catch(() => {});
  if (req.body?.ref) await noteReferral(user.id, req.body.ref, req.body?.ref_source === 'code' ? 'code' : 'link').catch(() => {}); // signed up with a team member's code
  await startSession(res, user);
  return { ok: true, user: publicUser(user) };
}));

router.post('/login', wrap(async (req, res) => {
  const user = await auth.login(req.body || {}, req.ip);
  if (await isPendingVerify(user.id)) throw httpError(403, 'أكّدي إيميلك أولاً: الكود اللي وصلك على الإيميل.');
  await startSession(res, user);
  return { ok: true, user: publicUser(user) };
}));

// ✉️ the code from the sign-up email: confirms the account and starts the session
// 🗑️ the learner deletes their own account, its words and everything in it (password needed; no undo)
router.post('/delete-account', wrap(async (req, res) => {
  if (!req.user) throw httpError(401, 'سجّل الدخول أولًا.');
  if (String(req.body?.confirm || '') !== 'حذف') throw httpError(400, 'اكتب كلمة «حذف» للتأكيد.');
  const row = await get('SELECT * FROM users WHERE id = ?', req.user.id);
  await auth.deleteOwnAccount(row, req.body?.password);
  res.append('Set-Cookie', `${config.auth.cookieName}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  return { ok: true };
}));

router.post('/verify', wrap(async (req, res) => {
  const e = String(req.body?.email || '').trim().toLowerCase();
  const owner = e ? await get('SELECT value FROM app_settings WHERE key = ?', `email-user:${e}`) : null;
  if (!owner?.value) throw httpError(400, 'الكود غير صحيح.');
  const userId = Number(owner.value);
  await checkVerify(userId, req.body?.code);
  const user = await getUser(userId);
  await startSession(res, user);
  return { ok: true, user: publicUser(user) };
}));

// ✉️ the account's email (for password reset codes)
router.get('/email', wrap(async (req, res) => (req.user ? { email: await emailOf(req.user.id) } : res.status(401).json({ error: 'سجّل الدخول أولًا.', code: 'auth' }))));
// 🔀 bring the words of ANOTHER account into the one you are on: its email and password are needed
router.post('/merge', wrap(async (req) => {
  if (!req.user || req.user.role === 'guest') throw httpError(401, 'سجّل الدخول أولًا.');
  const e = String(req.body?.email || '').trim().toLowerCase();
  const owner = e ? await get('SELECT value FROM app_settings WHERE key = ?', `email-user:${e}`) : null;
  if (!owner?.value || Number(owner.value) === req.user.id) throw httpError(404, 'ما لقينا حسابًا بهذا الإيميل.');
  const holder = await get('SELECT username FROM users WHERE id = ?', Number(owner.value));
  let other;
  try {
    other = await auth.login({ username: holder?.username, password: req.body?.password }, req.ip);
  } catch (err) {
    if (err.status === 429) throw err;
    throw httpError(409, 'كلمة المرور غير صحيحة لهذا الحساب.');
  }
  await auth.copyWordsFrom(other.id, req.user.id); // a copy: the other account keeps its words
  return { ok: true };
}));

router.post('/email', wrap(async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'سجّل الدخول أولًا.', code: 'auth' });
  // An email that belongs to another account: its password opens that account, and the words
  // of this one move to it. Without the password nothing changes.
  const e = String(req.body?.email || '').trim().toLowerCase();
  // the owner's address is never taken here: this route does not confirm ownership of an email, and the owner role follows that email
  if (e && e === auth.OWNER_EMAIL && req.user.role !== 'admin') throw httpError(403, 'هذا الإيميل غير متاح.');
  await releaseStalePending(e);
  const owner = e ? await get('SELECT value FROM app_settings WHERE key = ?', `email-user:${e}`) : null;
  const holder = owner?.value && Number(owner.value) !== req.user.id ? await get('SELECT username FROM users WHERE id = ?', Number(owner.value)) : null;
  if (holder?.username) {
    if (!req.body?.password) {
      const err = httpError(409, 'هذا الإيميل مسجّل في حساب ثاني. اكتب كلمة مروره وبننقل كلماتك له.');
      err.code = 'need_password';
      throw err;
    }
    let user;
    try {
      user = await auth.login({ username: holder.username, password: req.body.password }, req.ip);
    } catch (err) {
      if (err.status === 429) throw err;
      throw httpError(409, 'كلمة المرور غير صحيحة لهذا الإيميل.');
    }
    if (await isPendingVerify(user.id)) throw httpError(403, 'أكّدي إيميلك أولاً: الكود اللي وصلك على الإيميل.');
    // the learner's choice: merge (their words are copied to that account) or just switch (nothing is touched)
    if (req.body?.merge === true) await auth.copyWordsFrom(req.user.id, user.id);
    await startSession(res, user);
    return { ok: true, email: e, switched: true, merged: req.body?.merge === true };
  }
  return { ok: true, email: await setEmail(req.user.id, req.body?.email) };
}));
// 📱 the account's phone number (another way to sign in)
router.get('/phone', wrap(async (req, res) => (req.user ? { phone: await phoneOf(req.user.id) } : res.status(401).json({ error: 'سجّل الدخول أولًا.', code: 'auth' }))));
router.post('/phone', wrap(async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'سجّل الدخول أولًا.', code: 'auth' });
  return { ok: true, phone: await setPhone(req.user.id, req.body?.phone) };
}));
// «نسيت كلمة المرور»: a code by email, then a new password
router.post('/forgot', wrap(async (req) => sendResetCode(req.body?.login)));
router.post('/reset', wrap(async (req, res) => {
  const user = await resetWithCode(req.body?.login, req.body?.code, req.body?.password);
  await startSession(res, user);
  return { ok: true, user: publicUser(user) };
}));

router.post('/logout', wrap(async (_req, res) => {
  setCookie(res, '', 0);
  return { ok: true };
}));

router.post('/password', wrap(async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'سجّل الدخول أولًا.', code: 'auth' });
  const user = await auth.changePassword(req.user, req.body || {});
  await startSession(res, user);
  return { ok: true };
}));

router.post('/username', wrap(async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'سجّل الدخول أولًا.', code: 'auth' });
  const user = await auth.changeUsername(req.user, req.body?.username);
  await startSession(res, user);
  return { ok: true, username: user.username };
}));

export default router;
