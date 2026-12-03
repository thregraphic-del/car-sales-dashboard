# Review checklist (what the owner wants checked)

Please report each finding with a severity (high / medium / low), the file and line, and a suggested fix.

## 1. Security
- [ ] Authentication: cookies, session signing, scrypt parameters, password policy (4–7 chars by product decision — recommend), rate limits (`services/auth.js`).
- [ ] Authorisation: every `/api/admin/*` route is owner-only (`routes/admin.js`); learners can only read their own rows (`test/isolation.test.js`).
- [ ] Injection: all SQL uses placeholders? any string-built SQL? (`server/data`, `server/services`). XSS: places that build HTML from user text — are they escaped (`esc()` in the frontend)?
- [ ] CSRF / same-origin checks (`app.js#sameOrigin`), CSP and headers (`netlify.toml`).
- [ ] Secrets: none in the repo or its history; env var handling (`config.js`); the owner-by-email rule (`OWNER_EMAIL`).
- [ ] Dependency advisories (`npm audit` → `ws`).
- [ ] Guests and abuse: sign-up limits, guest limits, import size limits, AI quota.

## 2. Privacy
- [ ] What personal data is stored (emails, words, activity) and where; can one learner ever see another's data?
- [ ] Account deletion really deletes (`services/auth.js`), exports (`routes/data.js`, `data/export.js`).

## 3. Correctness of meanings and translation (the owner's top priority)
- [ ] The pipeline: prompts (`extractor.js`), caching (`ai_cache`), the meaning check (`ensureMeanings`), exact-meaning table (`meaning-fixes.js`).
- [ ] Cases that can still produce a wrong or too-general Arabic meaning; how a wrong meaning gets corrected for everyone.
- [ ] Games: do the wrong options ever share a meaning with the right one? (`games/shared.js#distractors`).

## 4. Performance and cost
- [ ] Slow queries / N+1 (`server/data`), payload sizes (`/api/words`, `/api/sources/:id`), cold starts (Netlify Function), DB pool use.
- [ ] Where AI money is spent (`ai_cost_items`) and where it could be saved; where hosting credits go (many small requests?).
- [ ] The reader page (`public/js/pages/reader.js`, ~2900 lines): memory, re-renders, long clips (1500+ lines).

## 5. Code quality
- [ ] Dead / duplicated code, over-large files (reader.js, admin.js, extractor.js) and a sensible split.
- [ ] Error handling: places that swallow errors silently (`catch {}`), and whether that hides real failures.
- [ ] Test coverage gaps; flaky tests.
- [ ] Postgres vs SQLite differences in SQL.

## 6. Product / UX
- [ ] Anything confusing for an Arabic-speaking learner on a phone (RTL issues, tap targets, iOS Safari quirks).

## Deliverable
A written report (a Markdown file) with the findings above, plus Pull Requests for the fixes you recommend — one topic per PR.
