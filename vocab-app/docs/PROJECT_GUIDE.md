# 3Goal / LexiTube — project guide

Read this first. It explains **what the product is, how the code is organised, where to edit what, and how to ship**.
(Short Arabic UI words appear in `«…»` so you can find them in the code: the interface is Arabic, right-to-left.)

---

## 1. The story (what the product does)

3Goal (technical name **LexiTube**) teaches English to Arabic speakers **from YouTube videos and pasted text**.

1. The learner pastes a YouTube link (or text) in **«أضف»**.
2. The server fetches the transcript, saves it, translates it to Arabic **line by line** (AI), and picks learnable words.
3. The learner watches in the **reader** (`#/source/<id>`): the video plus English/Arabic lines, every word tappable (meaning in *this* sentence,
   level, audio, save).
4. Saved words live in **«كلماتي»** (groups, filters). **«تدرّب»** gives quizzes and ~17 games built from the learner's own words.
   At the end of a clip, **«تدرّب»** practises words *of that clip*, 15 at a time.
5. **«اليوم»** (home) shows the daily goal, streak, and a plan. Free users have a daily watch-minutes limit; subscribers get more.
6. The owner has a **control panel** (`/admin.html`): numbers, customers, money, clips, dictionary, messages, dynamic settings.

**What matters most to the owner: the correctness of Arabic meanings/translations, and speed.**

Money: there is **no payment gateway**. Subscriptions are granted by promo codes / from the panel; sales are recorded manually in the panel.

---

## 2. Branches, environments, deploys

| Branch | What it is | URL |
|---|---|---|
| `lexitube-live` | **Production** (Netlify production branch) | https://lexitube.netlify.app |
| `preview` | **Staging** — newest code, tried first | https://preview--lexitube.netlify.app |
| `claude/…` | work branches (the AI assistant's) | not deployed |
| `main` | the repo's original (an unrelated old page at the repo root); **not** the project | — |

- **Everything is in the folder `vocab-app/`** (Netlify "base directory"). The repo root has an old unrelated `index.html`.
- Every push to `preview` / `lexitube-live` triggers a Netlify build (`npm run build` → `scripts/check.mjs`, then functions are bundled).
  **Each deploy costs hosting credits** — batch your changes; do not push every small edit.
- Production and preview use **separate databases** (Netlify Database branches). Migrations in `netlify/database/migrations/` are applied on deploy.
- Secrets are Netlify environment variables (names in `.env.example` and `FOR_DEVELOPER.md`). **Never commit values.**

Workflow for a contributor: branch off `preview` → work → `npm test` → Pull Request into `preview` → owner tries it → owner promotes to `lexitube-live`.

---

## 3. Repository map (`vocab-app/`)

```
server/                 the API (Express 5, one Netlify Function)
  app.js                middleware: auth, maintenance/blocked checks, routes mount
  config.js             ALL tunables / env vars (values the owner can override live: see settings-registry)
  routes/*.js           thin HTTP layer, one file per area (sources, words, learning, admin, boot, notices…)
  services/*.js         business logic: ai.js (OpenRouter call, cache, quota), extractor.js (all AI prompts),
                        sources.js (clip analysis, translation), lookup.js (word popup), dictionary.js (levels, meaning check),
                        auth.js, signup.js, recovery.js, import-words.js, mail.js, tts.js
  data/*.js             database queries per area (sources, words, vocabulary, learning, watch, promo, curated, team,
                        notifications, settings-registry, admin-metrics, admin-tools, finance, meaning-fixes…)
  lib/*.js              pure helpers: matcher (word matching), lexicon-* (offline dictionary), srs (spaced repetition),
                        youtube (transcript fetching), overrides (live settings), meaning-fixes (exact meanings of ~70 small words)
  db/                   one DB API over Postgres (prod) / SQLite (local) / PGlite (tests): index.js + a driver each
public/                 the frontend (static, no build step; ES modules; hash router)
  index.html            the app shell        admin.html  the owner's panel
  js/                   (entry files stay at the top: app.js boot, admin.js the panel, boot.js, build-id.js (written by the build))
    app.js              boot (one /api/boot call + on-device snapshot), router, nav, global listeners
    pages/              ONE FILE PER PAGE: today, add, reader (the big one), words, practice, settings, subscription, notes, login…
    games/              one file per game (+ shared.js: choice(), distractors(), hints)
    core/               infrastructure used everywhere: api.js (the ONLY place that calls the API), state, ui (helpers, modal, toast),
                        config, components (word panel/cards), audio, source-cache (IndexedDB copy of clips), bg-jobs, update-check,
                        open-app (YouTube/ChatGPT deep links), emoji-icons
    add/                «أضف» page parts: add-extras, channel-fields, site-fields, packs-data, my-texts, my-videos
    reader/             clip-page parts: reader-shell (instant skeleton), summary-view, gpt-note, chatgpt-ask, say-ar, story
    grammar/            the grammar mode/library/practice/word helpers
    practice/           quiz engine, flashcards, practice-builder, listen, twins, filter-bar
    habit/              daily goal, reminder, streak rescue
    help/               onboarding, guided tour, info button, tooltips, help video, feedback
    settings/           team/contact, social links, cost report, data transfer (import/export)
    shared/             code used by both server and browser (text.js: word matching, Arabic normalisation; grammar catalogs)
    data/               bundled data files
    admin.js            the whole owner's panel (SPA: sections → tabs → views; charts are plain SVG)
  css/app.css           the learner site's styles     css/admin.css  the panel's styles
netlify/
  functions/api.mjs     wraps server/app.js as the single function (/api/*)
  edge-functions/       youtube-transcript.js
  database/migrations/  Postgres migrations NNN_name/migration.sql   (see §6)
scripts/                check.mjs (build check), seed.mjs, ui-smoke.mjs (Playwright layout test)
test/*.test.js          node:test suites (≈ 320 tests), see §8
docs/                   this guide, the review checklist, and the assistant's history files (HANDOFF.md, PENDING.md = numbered change log, Arabic)
```

---

## 4. How a request flows

Browser (`public/js/*`) → `fetch('/api/…')` via `api.js` → Netlify Function (`server/app.js`):
`authenticate` (session cookie → user; maintenance/blocked checks; live settings refresh) → a route in `server/routes/` →
a service in `server/services/` → queries in `server/data/` → DB (`server/db/`).

- **Auth:** HttpOnly signed cookie; passwords with scrypt; guests (try without account) become real accounts when they register
  (same row, nothing lost). The **owner** = the account whose email equals `OWNER_EMAIL` (promoted at sign-in).
- **Opening the site:** one request `GET /api/boot` returns sign-in state + settings + groups (+ today's numbers + the owner's unread messages).
  A returning visitor also draws the page from an on-device snapshot (`localStorage lt.boot`) before the server answers (`app.js`).
- **AI calls** all go through `jsonCall()` in `services/ai.js`: response cache (`ai_cache`), per-user daily quota, pause-after-errors,
  model choice (`aiModel(task)`; stronger model for meaning tasks if `OPENROUTER_MODEL_QUALITY` is set). Prompts live in `services/extractor.js`.
  Task names carry a version suffix (`…_v2`): **change a prompt → bump the suffix**, otherwise old cached answers are reused.

---

## 5. Key features and where they live

| Feature | Where |
|---|---|
| Add a clip (transcript, words, save) | `routes/sources.js`, `services/sources.js#analyzeYoutube`, `data/sources.js#saveSource` (bulk inserts), `lib/youtube.js` |
| Progressive loading of a long clip | `data/sources.js#sourceView` (first part ≈ 3 min around the saved place, then chunks), `pages/reader.js` (`loadRest`, `mergeLines`, IndexedDB copy in `source-cache.js`) |
| Translation (Arabic) | `services/sources.js#translateSource` (15-line steps; retries with half on slow AI), `pages/reader.js` (`translateOnce`, 3 parallel lanes, backoff) |
| Word popup / meanings | `services/lookup.js`, `services/extractor.js#lookupWithAi`, `core/components.js` (panel) |
| **Meaning quality guard** | `services/dictionary.js#ensureMeanings` + `extractor.js#meaningsWithAi`: each word's meanings are checked once (`vocabulary.meaning_checked`) and corrected. Triggered on click, clip open, «كلماتي», after saving. `lib/meaning-fixes.js` = hand-written exact meanings. |
| Saved words, groups, practice | `data/words.js`, `data/learning.js` (`practiceSet`, `sourcePractice`), `pages/words.js`, `pages/practice.js`, `games/*`, `practice/*` |
| Daily goal / streak / plan | `data/goal.js`, `data/learning.js`, `pages/today.js` |
| Subscriptions / watch limits / promo codes | `data/watch.js`, `data/promo.js`, `pages/subscription.js` |
| **Share a link to the site** | `public/manifest.json` (`share_target` → `/share`), `public/js/app.js` (the `/share` entry → `#/add?u=…`), `pages/add.js` (starts it at once; the «الصق وأضف مباشرة» button), `shared/text.js#youtubeUrlIn`, `core/install.js` (install offer), the guide card in `pages/add.js`, the owner's iPhone shortcut link = setting `share.ios_shortcut_url`. Android: appears in the Share sheet once the site is installed. iPhone: no Web Share Target, so an iOS Shortcut opens `/share?url=…`. |
| **Policies pages** (prices, terms, privacy, refund, contact) | `server/data/legal-defaults.js` (the default text of the five pages), `server/data/team.js` (`legal`: saved text or the default), `server/routes/legal.js` (`GET /api/legal`), `public/js/pages/legal.js` (in-app view, small grey text), `public/legal.html` + `public/js/legal-public.js` (public page, no sign-in; linked from the sign-in screen), `admin.js` (editor: Content → Prices and policies). A page saved empty shows its default. |
| Owner's messages to everyone | `data/notifications.js`, `routes/notices.js`, `routes/boot.js` (rides along), `app.js#showNotices`, panel «الرسائل» |
| **Control panel** | `public/admin.html`, `public/js/admin.js`, `server/routes/admin.js` + `data/admin-metrics.js` (real numbers), `admin-tools.js` (customers, dictionary editor, status), `finance.js` (manual sales ledger) |
| **Dynamic settings** | `data/settings-registry.js` (ONE list; the panel draws fields from it; saved in `app_settings` as `cfg:<key>`; applied in ≤ 20 s; audited) → `lib/overrides.js` → `config.js` |
| Team / referrals / payouts | `data/team.js`, `routes/team.js` |

---

## 6. Database

Tables (see migrations): `users`, `sources`, `transcript_lines`, `vocabulary` (shared dictionary: term, Arabic, level…), `examples`,
`occurrences` (a word in a sentence), `user_vocabulary` (a learner's saved word + SRS state), `review_logs`, `daily_plans(+items)`,
`word_groups(+items)`, `word_views`, `ai_cache`, `ai_usage`, `ai_cost_items`, `feedback`, `notifications`, team tables
(`team_members`, `referrals`, `team_credits`, `payout_requests`), `lemma_index`, `backups`, and **`app_settings`** (a key-value table used for
many small things: subscriptions `sub:<uid>`, watch seconds `watch:<uid>:<day>`, settings `cfg:*`, sales ledger, audit log, rate limits…).

**To change the schema** you must do TWO things (SQL is written once with `?` placeholders and runs on Postgres + SQLite + PGlite):
1. Add a new folder `netlify/database/migrations/NNN_name/migration.sql` (next number; Postgres; never edit an old one).
2. Add the same change in `server/db/sqlite.js` (a new `if (version < N)` block and bump `SCHEMA_VERSION`), and update `test/migration.test.js`.

---

## 7. Where do I edit…?

| I want to… | Edit |
|---|---|
| change text/layout of a page | `public/js/pages/<page>.js`, styles in `public/css/app.css` (append blocks; CSP forbids inline JS/handlers) |
| add an API endpoint | route in `server/routes/<area>.js` → service → data function; call it only from `public/js/core/api.js` |
| add a game | new file in `public/js/games/` (copy `meaning.js`), register in `games/index.js` |
| change an AI prompt | `server/services/extractor.js` (and **bump the task name suffix**) |
| fix a small word's meaning for good | `server/lib/meaning-fixes.js` (applied once per deploy to existing rows) |
| add an owner-tunable number/switch | one line in `REGISTRY` of `server/data/settings-registry.js`, read it via `ov('key', default)` / `config.js` |
| add a panel page | a view function in `public/js/admin.js`, list it in `SECTIONS` + `VIEWS`, endpoint in `server/routes/admin.js` |
| add a number to the panel's dashboard | `server/data/admin-metrics.js` (`overview()` / `metric(name)`) — every number comes from real tables |
| change daily limits / defaults | `server/config.js` |
| change the offline dictionary | `server/lib/lexicon-*.js` |

---

## 8. Tests and checks

```
npm test            # node:test, sqlite suite + a pglite pass (≈ 320 tests)
npm run ui-check    # Playwright: opens the main pages at 6 screen sizes (page errors, sideways scroll, empty page, cut transcript)
npm run build       # what Netlify runs: loads the API graph and scans public/ for secrets
```
Tests call the real API in-process; AI is faked by replacing `globalThis.fetch` (see `test/openrouter.test.js`, `test/meaning-quality.test.js`).
Any change to a page should also be looked at in a real browser (the layout is RTL and must work on phones).

---

## 9. Conventions

- UI text is Arabic (Gulf dialect). **Wording addresses the user in the masculine** (the site is for male learners although the owner is female).
- No inline JS in HTML (CSP). Events via `addEventListener`.
- iOS Safari matters: never `preventDefault()` on `touchstart`/`pointerdown` of a button (it cancels the tap).
- Cost awareness: each deploy and each AI call costs money; prefer work done once and saved (shared DB rows), never background polling.
- The owner's changes are numbered in `docs/PENDING.md` (history of every change, Arabic).

## 10. Known issues / review notes
See `FOR_DEVELOPER.md` (dependency advisory, short passwords by product decision, default promo code, manual sales ledger, in-app messages only)
and `docs/REVIEW_CHECKLIST.md`.
