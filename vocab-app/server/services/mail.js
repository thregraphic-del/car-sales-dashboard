// ✉️ Email (sign-up codes, password reset codes, suggestions to the owner).
// Netlify env: RESEND_API_KEY (sends from the site's own domain, MAIL_FROM), or else GMAIL_USER + GMAIL_APP_PASSWORD.
// Nothing is sent unless a learner asks for a code or writes a suggestion.
import nodemailer from 'nodemailer';

let transport = null;
const resendKey = () => String(process.env.RESEND_API_KEY || '').trim();
export const mailConfigured = () => Boolean(resendKey() || (process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD));

export async function sendMail({ to, subject, text, html }) {
  if (!mailConfigured()) throw new Error('mail not configured');
  const key = resendKey();
  transport ??= nodemailer.createTransport({
    host: key ? 'smtp.resend.com' : 'smtp.gmail.com', port: 465, secure: true,
    auth: key ? { user: 'resend', pass: key } : { user: process.env.GMAIL_USER, pass: String(process.env.GMAIL_APP_PASSWORD).replace(/\s+/g, '') },
  });
  const from = key ? process.env.MAIL_FROM || '3Goal <no-reply@thregoal.site>' : `3Goal <${process.env.GMAIL_USER}>`;
  await transport.sendMail({ from, to, subject, text, html });
}
