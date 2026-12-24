// Central configuration. Every environment variable and tunable value lives
// here — change behaviour in one place instead of hunting through the code.

import { ov } from './lib/overrides.js';

const env = (k, d = '') => (process.env[k] ?? '').toString().trim() || d;
const int = (k, d) => (Number.isFinite(Number(process.env[k])) && process.env[k] !== '' && process.env[k] !== undefined ? Number(process.env[k]) : d);

export const config = {
  app: {
    name: 'LexiTube',
    version: '3.0.0',
    // production = running on Netlify (or NODE_ENV=production)
    production: Boolean(process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME) || env('NODE_ENV') === 'production',
    port: int('PORT', 3000),
    // Calendar used for "today", streaks and daily plans.
    timezone: env('APP_TIMEZONE', Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'),
  },

  db: {
    // Postgres when a connection string exists (Netlify Database / DATABASE_URL), else local SQLite.
    url: env('NETLIFY_DB_URL') || env('DATABASE_URL'),
    netlify: Boolean(env('NETLIFY_DB_URL')),
    sqlitePath: env('DATABASE_PATH'),
  },

  auth: {
    // Several learners, each with their own data. The first account becomes
    // the administrator and needs SETUP_CODE when it is set.
    setupCode: env('SETUP_CODE'),
    // Later sign-ups: "open" (anyone with the link), "code" (needs
    // REGISTRATION_CODE — share it with the people you invite) or "closed".
    registration: ['open', 'code', 'closed'].includes(env('REGISTRATION')) ? env('REGISTRATION') : (env('REGISTRATION_CODE') ? 'code' : 'open'),
    registrationCode: env('REGISTRATION_CODE'),
    sessionSecret: env('SESSION_SECRET'),
    sessionDays: int('SESSION_DAYS', 60),
    cookieName: 'lt_session',
    // Login is always on for the public site. Locally it is off unless
    // SESSION_SECRET is set. Without SESSION_SECRET the server generates a
    // random signing key once and keeps it in the database (never sent out).
    required: Boolean(process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME) || env('NODE_ENV') === 'production' || Boolean(env('SESSION_SECRET')),
  },

  ai: {
    provider: 'openrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    apiKey: () => env('OPENROUTER_API_KEY'), // read lazily, never logged or returned
    model: () => ov('ai.model', '') || env('OPENROUTER_MODEL', 'openrouter/auto'),
    // optional stronger model for the tasks where a wrong Arabic meaning hurts (meanings, word popups, word choice, subtitles)
    modelQuality: () => ov('ai.model_quality', '') || env('OPENROUTER_MODEL_QUALITY', ''),
    get paused() { return ov('ai.paused', false) === true; }, // the owner's emergency stop
    // Netlify functions stop after 60 s; one AI call must finish well before.
    timeoutMs: int('AI_TIMEOUT_MS', process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME ? 25000 : 45000),
    get translateBatch() { return ov('ai.translate_batch', int('AI_TRANSLATE_BATCH', 15)); },
    enhanceBatch: int('AI_ENHANCE_BATCH', 40),
    pauseAfterNetworkErrorMs: 45 * 1000,
    pauseAfterAuthErrorMs: 3 * 60 * 1000, // a wrong key or no credit: short, so a top-up works again within minutes
    pauseAfterRateLimitMs: 30 * 1000,
    pauseAfterServerErrorMs: 20 * 1000,
    maxCallsPerMinute: int('AI_MAX_CALLS_PER_MINUTE', 60), // translation runs in 3 lanes at once, plus word checks: 30 was reached in normal use
    // Cost control: AI requests per learner per day (answers from the cache are free).
    get dailyLimitPerUser() { return ov('ai.daily_limit', int('AI_DAILY_LIMIT_PER_USER', 100)); }, // 100 commands a day per learner; word meanings are not counted
    // Longest text the learner can select for "explain with AI".
    explainMaxChars: 300,
  },

  tts: {
    provider: env('TTS_PROVIDER'),
    apiKey: () => env('TTS_API_KEY'),
    voice: env('TTS_VOICE'),
    model: env('TTS_MODEL'),
  },

  youtube: {
    // A transcript service reaches YouTube from its own network (YouTube refuses
    // most hosting servers): TRANSCRIPT_PROVIDER=supadata + TRANSCRIPT_API_KEY,
    // or TRANSCRIPT_API_URL (with {id}) for any compatible service.
    transcriptProvider: env('TRANSCRIPT_PROVIDER') || (env('TRANSCRIPT_API_KEY') && !env('TRANSCRIPT_API_URL') ? 'supadata' : ''),
    transcriptApiUrl: env('TRANSCRIPT_API_URL'),
    transcriptApiKey: () => env('TRANSCRIPT_API_KEY'),
    // One request to YouTube, and all attempts together (Netlify functions may run 60 s).
    timeoutMs: int('YOUTUBE_TIMEOUT_MS', 8000),
    budgetMs: int('YOUTUBE_BUDGET_MS', 35000),
    // Shared key for the edge transcript function (netlify/edge-functions); server-side only.
    internalKey: () => env('INTERNAL_API_KEY'),
  },

  limits: {
    jsonBody: '6mb',
    importTextChars: 200000,
    groupNameChars: 40,
    dailyGoalMin: 4,
    dailyGoalMax: 40,
    practiceMax: 30,
    get practiceDefault() { return ov('practice.size', 15); },
    get firstPartMinutes() { return ov('clip.first_minutes', 3); },
    get translateLanes() { return ov('ai.translate_lanes', 3); },
    importChunkRows: 2000,
    importItems: 500,
  },

  learning: {
    defaultDailyGoal: 10,
    planMix: { difficult: 0.2, mistakes: 0.1, review: 0.4 }, // rest = new words
    replayMinRound: 5,
    recentAnswers: 8,
  },

  features: {
    demoReset: !(Boolean(process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME) || env('NODE_ENV') === 'production'),
  },
};

export const aiConfigured = () => Boolean(config.ai.apiKey());
