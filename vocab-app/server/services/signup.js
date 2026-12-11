// ✉️ Sign-up protection: an email is needed and must be confirmed with a 6-digit code (when mail is set up),
// and one address may open only a few new accounts a day. Counters live in the database, so they hold across server instances.
import crypto from 'node:crypto';
import { get, run } from '../db/index.js';
import { httpError } from '../lib/errors.js';
import { sendMail, mailConfigured } from './mail.js';

export const SIGNUPS_PER_ADDRESS_PER_DAY = 3;
const set = (k, v) => run('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', k, v);
const val = async (k) => (await get('SELECT value FROM app_settings WHERE key = ?', k))?.value ?? null;
const del = (k) => run('DELETE FROM app_settings WHERE key = ?', k);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const dayKey = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());

/** The check is on the address as a hash: the raw address is never stored. */
export async function signupAllowed(ip) {
  const k = `signups:${sha(String(ip || 'none'))}:${dayKey()}`;
  const n = Number(await val(k)) || 0;
  if (n >= SIGNUPS_PER_ADDRESS_PER_DAY) throw httpError(429, 'فتحتي حسابات كثيرة من هالشبكة اليوم. جرّب بكرة.');
  await set(k, String(n + 1));
}

/** Whether the server can send mail — then the email is required and must be confirmed. */
export const verifyRequired = () => mailConfigured();

export async function startVerify(userId, email) {
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  await set(`verify:${userId}`, JSON.stringify({ h: sha(`${userId}:${code}`), exp: Date.now() + 30 * 60000, tries: 0 }));
  await sendMail({
    to: email,
    subject: 'تأكيد حسابك في 3Goal',
    text: `كود تأكيد حسابك في 3Goal: ${code}\nصالح لمدة ٣٠ دقيقة. إذا ما سجّلتِ تجاهلي الرسالة.`,
    html: `<div dir="rtl" style="font-family:Arial,sans-serif;font-size:16px"><p>كود تأكيد حسابك في <b>3Goal</b>:</p><p style="font-size:30px;letter-spacing:6px;font-weight:bold">${code}</p><p>صالح لمدة ٣٠ دقيقة.</p></div>`,
  });
}

export async function isPendingVerify(userId) {
  return Boolean(await val(`verify:${userId}`));
}

/**
 * True when the code is right (and clears the pending state). No pending code is NEVER a pass: this route signs the
 * person in. After five wrong tries or 30 minutes the account stays unconfirmed (a password reset by email confirms it).
 */
export async function checkVerify(userId, code) {
  const raw = await val(`verify:${userId}`);
  if (!raw) throw httpError(400, 'الكود غير صحيح.');
  const v = JSON.parse(raw);
  if (Date.now() > v.exp) throw httpError(400, 'انتهت صلاحية الكود. استخدم «نسيت كلمة المرور» عشان تدخل.');
  if (v.tries >= 5) throw httpError(429, 'أخطأت كثير. استخدم «نسيت كلمة المرور» عشان تدخل.');
  if (v.h !== sha(`${userId}:${String(code || '').trim()}`)) {
    await set(`verify:${userId}`, JSON.stringify({ ...v, tries: v.tries + 1 }));
    throw httpError(400, 'الكود غير صحيح.');
  }
  await del(`verify:${userId}`);
  return true;
}

/**
 * An email held by a sign-up that was never confirmed (its 30-minute code has expired, and the account
 * has no words) is set free, so a half-finished try never blocks the address.
 */
export async function releaseStalePending(email) {
  const e = String(email || '').trim().toLowerCase();
  if (!e) return false;
  const owner = Number(await val(`email-user:${e}`));
  if (!owner) return false;
  const raw = await val(`verify:${owner}`);
  if (!raw) return false; // confirmed (or never needed a code): a real account
  let exp = 0;
  try { exp = Number(JSON.parse(raw).exp) || 0; } catch { /* unreadable: treated as expired */ }
  if (exp > Date.now()) return false; // the code is still valid: the person may be typing it right now
  const words = await get("SELECT COUNT(*) AS n FROM user_vocabulary WHERE user_id = ?", owner);
  if (Number(words?.n) > 0) return false;
  await del(`verify:${owner}`);
  await del(`email-user:${e}`);
  await del(`email:${owner}`);
  await run("DELETE FROM users WHERE id = ? AND role <> 'admin'", owner);
  return true;
}
