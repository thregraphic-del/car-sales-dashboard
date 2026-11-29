// 🔐 New passwords (sign-up, change, reset): 4 to 7 characters. Logging in with an older, longer password still works.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkNewPassword } from '../server/services/auth.js';

test('a new password is 4 to 7 characters; symbols and Arabic are fine', () => {
  for (const ok of ['1234', 'abc12', 'ابجد١٢', '1234567', 'a!b@c#d']) assert.equal(checkNewPassword(ok), ok, ok);
  for (const bad of ['', '123', '12345678', 'a'.repeat(20)]) assert.throws(() => checkNewPassword(bad), (e) => e.status === 400, bad);
});
