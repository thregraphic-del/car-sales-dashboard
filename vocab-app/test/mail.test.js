// Mail goes through Resend when its key is set, from the site's own address.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import nodemailer from 'nodemailer';

test('RESEND_API_KEY sends through Resend from the site domain', async () => {
  delete process.env.GMAIL_USER;
  delete process.env.GMAIL_APP_PASSWORD;
  delete process.env.MAIL_FROM;
  process.env.RESEND_API_KEY = 're_test_not_a_real_key';
  let options;
  let message;
  nodemailer.createTransport = (o) => { options = o; return { sendMail: async (m) => { message = m; } }; };
  const { sendMail, mailConfigured } = await import('../server/services/mail.js');
  assert.equal(mailConfigured(), true);
  await sendMail({ to: 'a@example.test', subject: 's', text: 't' });
  assert.equal(options.host, 'smtp.resend.com');
  assert.equal(options.auth.user, 'resend');
  assert.equal(message.from, '3Goal <no-reply@thregoal.site>');
  delete process.env.RESEND_API_KEY;
});
