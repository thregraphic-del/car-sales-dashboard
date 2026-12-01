// Accounts and sessions for the website.
//
// - Several learners, each with their own data. The first account becomes
//   the administrator (it needs SETUP_CODE when that is set); later accounts
//   register themselves (REGISTRATION: open | code | closed).
// - Passwords are hashed with scrypt; sessions are HMAC-signed HttpOnly
//   cookies. The signing key is SESSION_SECRET, or a random key generated
//   once and kept in the database. Changing the password ends old sessions.
// - Locally, without SESSION_SECRET, there is no login (single local user).
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { config } from '../config.js';
import { httpError } from '../lib/errors.js';
import { getUser, findByUsername, findByLogin, setCredentials, ownerExists, createAccount, createGuest, upgradeGuest } from '../data/users.js';
import { getOrCreateSetting } from '../data/settings.js';
import { get, run, tx } from '../db/index.js';

const scrypt = promisify(crypto.scrypt);
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 32, SCRYPT);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const [kind, salt, hash] = String(stored || '').split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const key = await scrypt(password, Buffer.from(salt, 'base64'), 32, SCRYPT);
  const expected = Buffer.from(hash, 'base64');
  return expected.length === key.length && crypto.timingSafeEqual(key, expected);
}

const sameSecret = (a, b) => {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};

const b64 = (s) => Buffer.from(s).toString('base64url');
let signingKey = null;
async function key() {
  if (!signingKey) signingKey = config.auth.sessionSecret || await getOrCreateSetting('session_secret', () => crypto.randomBytes(48).toString('base64url'));
  return signingKey;
}
const sign = async (data) => crypto.createHmac('sha256', await key()).update(data).digest('base64url');
const fingerprint = (hash) => crypto.createHash('sha256').update(String(hash)).digest('base64url').slice(0, 12);

// The owner of the site: the account with this email (set OWNER_EMAIL to change it). It gets the owner's panel when it signs in.
export const OWNER_EMAIL = String(process.env.OWNER_EMAIL || 'thregraphic@gmail.com').trim().toLowerCase();
// Only the owner's email is an admin: it is promoted on sign-in, and an admin account with another email is set back to a learner.
async function ensureOwnerRole(user) {
  const row = await get('SELECT value FROM app_settings WHERE key = ?', `email:${user.id}`);
  const isOwner = String(row?.value || '').toLowerCase() === OWNER_EMAIL;
  if (isOwner && user.role !== 'admin') {
    await run("UPDATE users SET role = 'admin' WHERE id = ?", user.id);
    user.role = 'admin';
  } else if (!isOwner && row?.value && user.role === 'admin') { // an admin with another email is set back to a learner (no email: unchanged)
    await run("UPDATE users SET role = 'user' WHERE id = ?", user.id);
    user.role = 'user';
  }
}

export async function createSessionToken(user) {
  await ensureOwnerRole(user);
  const payload = b64(JSON.stringify({ uid: user.id, fp: fingerprint(user.password_hash ?? `guest:${user.id}`), exp: Date.now() + config.auth.sessionDays * 86400000 }));
  return `${payload}.${await sign(payload)}`;
}

/** The user of a valid session token, or null. */
export async function userFromToken(token) {
  if (!token) return null;
  const [payload, sig] = String(token).split('.');
  if (!payload || !sig) return null;
  const expected = await sign(payload);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  let data;
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString());
  } catch {
    return null;
  }
  if (!Number.isInteger(data.uid) || !(data.exp > Date.now())) return null;
  const user = await getUser(data.uid);
  if (!user || (!user.password_hash && user.role !== 'guest')) return null;
  if (fingerprint(user.password_hash ?? `guest:${user.id}`) !== data.fp) return null;
  return user;
}

// Slow down password guessing and mass sign-ups. The counters live in the database (not in memory): on Netlify every
// function instance has its own memory, so an in-memory counter would not hold.
const rateKey = (k) => `rate:${crypto.createHash('sha256').update(k).digest('hex').slice(0, 40)}`;
async function checkRate(k, max = 5) {
  const row = await get('SELECT value FROM app_settings WHERE key = ?', rateKey(k));
  const f = row ? JSON.parse(row.value) : null;
  if (f && f.count >= max && Date.now() - f.at < 15 * 60000) throw httpError(429, 'محاولات كثيرة. انتظر ربع ساعة ثم حاول مرة ثانية.');
}
async function noteFailure(k) {
  const row = await get('SELECT value FROM app_settings WHERE key = ?', rateKey(k));
  const f = row ? JSON.parse(row.value) : { count: 0, at: 0 };
  const next = { count: Date.now() - f.at > 15 * 60000 ? 1 : f.count + 1, at: Date.now() };
  await run('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', rateKey(k), JSON.stringify(next));
}

// a NEW password (sign-up, change, reset): 4 to 7 characters; any characters are fine
export const PASSWORD_MIN = 4;
export const PASSWORD_MAX = 7;
export function checkNewPassword(password) {
  const p = String(password || '');
  const n = [...p].length; // characters, not bytes (Arabic and emoji count as one each)
  if (n < PASSWORD_MIN || n > PASSWORD_MAX) throw httpError(400, `كلمة المرور من ${PASSWORD_MIN} إلى ${PASSWORD_MAX} حروف.`);
  return p;
}

export function validCredentials(username, password) {
  const u = String(username || '').trim();
  const p = String(password || '');
  if (!/^[\p{L}\p{N}._@-]{3,40}$/u.test(u)) throw httpError(400, 'اسم المستخدم: من 3 إلى 40 حرفًا أو رقمًا بدون مسافات.');
  if (!p.length || p.length > 200) throw httpError(400, 'اكتب كلمة المرور.');
  return { u, p };
}

export async function status(user) {
  const hasAccounts = config.auth.required ? await ownerExists() : true;
  const reg = config.auth.registration;
  return {
    required: config.auth.required,
    owner_exists: hasAccounts,
    logged_in: !config.auth.required || Boolean(user),
    // First account (administrator): needs SETUP_CODE when it is set.
    setup_available: config.auth.required && !hasAccounts,
    setup_code_required: config.auth.required && !hasAccounts && Boolean(config.auth.setupCode),
    registration: config.auth.required ? (hasAccounts ? reg : 'open') : 'closed',
    registration_code_required: config.auth.required && hasAccounts && reg === 'code',
    // 👤 visitors can try the site as a guest (sign-ups open, administrator exists)
    guest_allowed: config.auth.required && hasAccounts && reg === 'open',
    guest: user?.role === 'guest',
  };
}

/**
 * Create an account. The first one is the administrator (SETUP_CODE when set);
 * after that REGISTRATION decides who may sign up.
 */
export async function register({ username, password, name, code, setup_code: setupCode }, ip, current = null) {
  if (!config.auth.required) throw httpError(400, 'تسجيل الدخول غير مطلوب في النسخة المحلية.');
  const k = `register:${ip}`;
  await checkRate(k, 10);
  const first = !(await ownerExists());
  const given = String(code ?? setupCode ?? '');
  if (first) {
    if (config.auth.setupCode && !sameSecret(given, config.auth.setupCode)) {
      await noteFailure(k);
      throw httpError(401, 'رمز الإعداد غير صحيح.');
    }
  } else if (config.auth.registration === 'closed') {
    throw httpError(403, 'التسجيل مغلق في هذا الموقع. اطلب من المسؤول إنشاء حساب لك.');
  } else if (config.auth.registration === 'code' && (!config.auth.registrationCode || !sameSecret(given, config.auth.registrationCode))) {
    await noteFailure(k);
    throw httpError(401, 'رمز الدعوة غير صحيح.');
  }
  const { u } = validCredentials(username, 'x');
  const p = checkNewPassword(password);
  if (await findByUsername(u)) throw httpError(409, 'اسم المستخدم مستخدم بالفعل. اختر اسمًا آخر.');
  const displayName = String(name || '').trim().slice(0, 60) || u;
  try {
    // a guest who signs up keeps everything: the same row becomes the account
    if (current?.role === 'guest') return await upgradeGuest(current.id, { username: u, passwordHash: await hashPassword(p), name: displayName });
    return await createAccount({ username: u, passwordHash: await hashPassword(p), name: displayName });
  } catch (err) {
    if (/unique|duplicate/i.test(err.message)) throw httpError(409, 'اسم المستخدم مستخدم بالفعل. اختر اسمًا آخر.');
    throw err;
  }
}

/** 👤 Try the site without an account (only once the site has its administrator, and not when sign-ups are closed). */
export async function startGuest(ip) {
  if (!config.auth.required) throw httpError(400, 'تسجيل الدخول غير مطلوب في النسخة المحلية.');
  if (!(await ownerExists()) || config.auth.registration !== 'open') throw httpError(403, 'سجّل الدخول أولًا.');
  await checkRate(`guest:${ip}`, 5); // a few guest sessions per address and hour
  await noteFailure(`guest:${ip}`);
  return createGuest();
}

/** Kept for the first-account screen of older clients. */
export const setup = (body, ip) => register({ ...body, code: body.setup_code }, ip);

export async function login({ username, password }, ip) {
  const k = `login:${ip}:${String(username || '').toLowerCase()}`;
  const who = `login-user:${String(username || '').toLowerCase()}`;
  await checkRate(k);
  await checkRate(who, 20); // one account cannot be guessed from many addresses either
  const user = username ? await findByLogin(String(username).trim()) : null;
  const ok = user?.password_hash ? await verifyPassword(String(password || ''), user.password_hash) : (await hashPassword('x'), false);
  if (!ok) {
    await noteFailure(k);
    await noteFailure(who);
    throw httpError(401, 'بيانات الدخول أو كلمة المرور غير صحيحة.');
  }
  await run('DELETE FROM app_settings WHERE key = ?', rateKey(k)); // a good login clears its failures
  return user;
}

export async function changeUsername(user, username) {
  if (!user.password_hash) throw httpError(400, 'سجّل حسابك أولًا.');
  const { u } = validCredentials(username, 'x');
  const other = await findByUsername(u);
  if (other && other.id !== user.id) throw httpError(409, 'اسم المستخدم مستخدم بالفعل. اختر اسمًا آخر.');
  try {
    await setCredentials(user.id, u, user.password_hash);
  } catch (err) {
    if (/unique|duplicate/i.test(err.message)) throw httpError(409, 'اسم المستخدم مستخدم بالفعل. اختر اسمًا آخر.');
    throw err;
  }
  return getUser(user.id);
}

/** The learner deletes their own account and everything in it (after the password is confirmed). */
export async function deleteOwnAccount(user, password) {
  if (!user?.password_hash) throw httpError(400, 'هذا الحساب ما له كلمة مرور.');
  if (!await verifyPassword(String(password || ''), user.password_hash)) throw httpError(401, 'كلمة المرور غير صحيحة.');
  const id = user.id;
  const val = async (k) => (await get('SELECT value FROM app_settings WHERE key = ?', k))?.value ?? null;
  const email = await val(`email:${id}`);
  const phone = await val(`phone:${id}`);
  const keys = [`email:${id}`, `phone:${id}`, `reset:${id}`, `verify:${id}`, `sub:${id}`, `paid:${id}`, `streak_rescue:${id}`, `channels:${id}`];
  if (email) keys.push(`email-user:${String(email).toLowerCase()}`);
  if (phone) keys.push(`phone-user:${phone}`);
  for (const k of keys) await run('DELETE FROM app_settings WHERE key = ?', k);
  await run('DELETE FROM app_settings WHERE key LIKE ?', `watch:${id}:%`);
  await run('DELETE FROM app_settings WHERE key LIKE ?', `ai:${id}:%`).catch(() => {});
  await run('DELETE FROM users WHERE id = ?', id);
  return { ok: true };
}

export async function changePassword(user, { current, password }) {
  if (!await verifyPassword(String(current || ''), user.password_hash)) throw httpError(401, 'كلمة المرور الحالية غير صحيحة.');
  const { u } = validCredentials(user.username, 'x');
  const p = checkNewPassword(password);
  await setCredentials(user.id, u, await hashPassword(p));
  return getUser(user.id);
}

/**
 * A guest who signs in to an account that already exists keeps their words there: the guest's
 * words, groups, texts and examples move to that account. A word the account already has stays as it is.
 */
export async function moveGuestWords(fromId, toId) {
  if (!fromId || !toId || fromId === toId) return;
  await tx(async () => {
    await run(
      'UPDATE user_vocabulary SET user_id = ? WHERE user_id = ? AND vocabulary_id NOT IN (SELECT vocabulary_id FROM user_vocabulary WHERE user_id = ?)',
      toId, fromId, toId,
    );
    await run('UPDATE word_groups SET user_id = ? WHERE user_id = ?', toId, fromId);
    await run('UPDATE sources SET user_id = ? WHERE user_id = ?', toId, fromId);
    await run('UPDATE examples SET user_id = ? WHERE user_id = ?', toId, fromId);
  });
}

/** Copy (not move) the words of another account into this one: the words it already has are left as they are. */
export async function copyWordsFrom(fromId, toId) {
  if (!fromId || !toId || fromId === toId) return;
  await run(
    `INSERT INTO user_vocabulary (user_id, vocabulary_id, state, user_arabic, saved_at)
     SELECT ?, vocabulary_id, state, user_arabic, saved_at FROM user_vocabulary
     WHERE user_id = ? AND state <> 'trashed'
       AND vocabulary_id NOT IN (SELECT vocabulary_id FROM user_vocabulary WHERE user_id = ?)`,
    toId, fromId, toId,
  );
}
