# Start here (developer)

3Goal / LexiTube: an Arabic-first web app that teaches English from YouTube videos and pasted text.
**Read `docs/PROJECT_GUIDE.md` first** (what it is, the code map, where to edit what, how to ship), then `docs/REVIEW_CHECKLIST.md` (what the owner wants reviewed).

## Quick facts
- Node 22 · Express 5 (one Netlify Function) · Postgres in production, SQLite locally, PGlite in tests · plain-JS frontend (no build).
- The project lives in the folder `vocab-app/`. Work from the branch **`preview`** (newest). `lexitube-live` is production; `main` is the repo's old unrelated content.
- Run: `npm install && npm start` (http://localhost:3000, demo data, no login) · `npm test` · `npm run ui-check` (needs Playwright) · `npm run build`.

## How to work
1. Create a branch from `preview` (e.g. `developer`). Do not commit to `preview` or `lexitube-live` directly.
2. Run `npm test` before every Pull Request. Open the PR into `preview` and describe what changed, why, and anything the owner must do
   (new env var, new migration, dependency update).
3. A schema change needs a new migration folder **and** the matching SQLite change (see the guide, §6). Never edit an old migration.
4. Each deploy costs hosting credits, so keep PRs focused and let the owner batch them.
5. You do not need Netlify access or any secret. Use your own OpenRouter key locally if you want to see real AI output.

## Environment variables (names only; values live in the host, never in the repo)
`OPENROUTER_API_KEY`, `OPENROUTER_MODEL`, `OPENROUTER_MODEL_QUALITY` (optional stronger model for meanings/translation), `TRANSCRIPT_API_KEY`,
`SESSION_SECRET`, `SETUP_CODE`, `OWNER_EMAIL` (the account with this email becomes the owner/admin on sign-in), `REGISTRATION` / `REGISTRATION_CODE`,
`INTERNAL_API_KEY`, `DICTIONARY_BUILD_KEY`, `GMAIL_USER` / `GMAIL_APP_PASSWORD`, `PROMO_CODE`, `APP_TIMEZONE`, `AI_*` limits (`server/config.js`),
`NETLIFY_DB_URL` / `DATABASE_URL`, `TTS_*`. See `.env.example`.

## Review notes from the last code review
1. **Dependency advisory:** `ws` (transitive), high severity (DoS via unbounded pong responses). `npm audit fix` is available; run the tests after.
2. **Short passwords by product decision:** new passwords are 4–7 characters (`PASSWORD_MIN/MAX` in `server/services/auth.js`; older longer ones still log in).
   Login is rate-limited and scrypt-hashed. Consider a higher minimum.
3. **Weak default promo code:** when no codes are saved, `server/data/promo.js` seeds one from `PROMO_CODE` or `000`.
4. **No payment gateway:** revenue in the panel comes from a manual ledger (`sales:ledger` in `app_settings`).
5. **Notifications are in-app messages only** (shown once when the site opens). Real Web Push needs VAPID keys + a service worker.
6. **`app_settings` as a key-value store** holds many small records (subscriptions, watch minutes, settings…). Fine at this scale; the panel's aggregations
   scan `LIKE 'watch:%'` keys — move to real tables if users grow.
7. `public/js/pages/reader.js` (~2900 lines) and `public/js/admin.js` are large and would benefit from being split.

## Payments (TuwaiqPay)
- Code: `server/services/tuwaiqpay.js` (sign in + create bill), `server/data/payments.js` (plans, checkout, applying a payment notice), `server/routes/payments.js` (the webhook `POST /api/webhooks/tuwaiqpay`), checkout at `POST /api/subscription/checkout`, page `public/js/pages/subscription.js`.
- Flow: the learner taps «اشترك» → the server opens a bill (the amount comes from the server's plans: monthly 6 / yearly 28 SAR, owner-editable in the panel) → the browser goes to TuwaiqPay's page → TuwaiqPay calls the webhook → only the webhook switches the subscription on (the redirect back proves nothing).
- Env vars (set in Netlify, see `.env.example`): `TUWAIQPAY_USERNAME`, `TUWAIQPAY_PASSWORD`, `TUWAIQPAY_WEBHOOK_SECRET`, optional `TUWAIQPAY_WEBHOOK_HEADER`, `TUWAIQPAY_ENV` (`uat` = test), `SITE_URL`.
- The bills are one-off: there is **no automatic renewal** and no card-on-file, so a «free trial then charge» is not possible with this API (the trial button was removed and `/api/subscription/trial` answers 503).
- Rows (in `app_settings`): `pay:tx:*` (bills), `pay:mtx:*`, `pay:done:*` (idempotency), `pay:phone:*`, `pay:last:*`. Tests: `test/tuwaiqpay.test.js` (TuwaiqPay is faked).
