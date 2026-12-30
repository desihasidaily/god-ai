'use strict';
// Safe .env file support (src/env.js): loaded before any env read below.
// Host env always wins; allowlisted keys only; values never logged.
// The .env file is private owner material — never commit it.
const envFileStatus = require('./env').loadEnv();
// Central config.
//
// Only essential secrets (plus PORT and PUBLIC_BASE_URL, which the host
// sets) are read from the environment. Everything optional has a code
// default below, so deploy platforms that scan for env names (e.g.
// SnapDeploy) only ask for the values that truly must be supplied.
//
// Provider API keys (Gemini/Claude/OpenAI/Grok/ElevenLabs/Pexels/Pixabay/
// HuggingFace) are NOT server env vars: each user connects their own key
// in GOD AI and it is stored encrypted (see keys.js). The empty strings
// below keep the config shape for those per-user fallbacks.
// ONE exception (29 Dec 2026): owner Groq free tier (GROQ_API_KEY env).
// It is tried only AFTER a user's own connected AI keys, so users with
// their own key never burn the owner's shared free quota; users with no
// AI key get a real Groq script instead of the story-bank template.
// Absent env = exactly the old behaviour. Value never logged/returned.
const bool = (v) => Boolean(v && String(v).trim());

const config = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: 'production',
  // Host-specific public URL (OAuth redirects + /media links). The only
  // non-secret value a new host must set; defaults to the main server.
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || 'https://god-ai-server.onrender.com').replace(/\/$/, ''),
  corsOrigins: ['https://desihasidaily.github.io'],
  apiKey: '', // not used: public API is open, admin/cron have own keys
  // GOD_WORKER_ROLE: 'all' (Render main API+scheduler+every job) or
  // 'premake' (Lightning 16GB studio: ONLY premake_video/daily_autopilot
  // renders, no scheduler/civilization — Render stays the public API).
  // Atomic claim (store.claimJob) makes the two-server split safe.
  workerRole: String(process.env.GOD_WORKER_ROLE || 'all').trim().toLowerCase() === 'premake'
    ? 'premake' : 'all',
  adminKey: process.env.ADMIN_KEY || '', // owner-only admin panel key (host env, never in browser code)
  supabase: {
    url: (process.env.SUPABASE_URL || '').replace(/\/$/, ''),
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
    anonKey: '', // unused by the server (service role only)
    // File-storage fallback bucket (must exist in Supabase Storage).
    storageBucket: process.env.SUPABASE_STORAGE_BUCKET || 'god-ai-media',
  },
  // Private Telegram channel storage (storage.js): rendered videos/files
  // are backed up to an owner-only private channel; the bot must be a
  // channel admin with Post Messages. Token + channel id come only from
  // host env — never code, browser, or chat. Supabase is the fallback.
  telegramStorage: {
    botToken: process.env.TELEGRAM_BOT_TOKEN ||
      process.env.TELEGRAM_STORAGE_BOT_TOKEN || '',
    channelId: process.env.TELEGRAM_STORAGE_CHANNEL_ID || '',
  },
  oauth: {
    googleClientId: process.env.GOOGLE_CLIENT_ID || '',
    googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
    metaAppId: process.env.META_APP_ID || '',
    metaAppSecret: process.env.META_APP_SECRET || '',
  },
  // Razorpay (payments.js): Key ID public hai (website/app me bhi hai),
  // secret sirf host env RAZORPAY_KEY_SECRET me — owner khud dalta hai,
  // kabhi code/website/app/chat me nahi.
  razorpay: {
    // Trim: host env me paste karte waqt aage-peeche space/newline aa jaye
    // toh Razorpay 401 deta hai; sahi secret bhi fail ho jata hai.
    keyId: String(process.env.RAZORPAY_KEY_ID || 'rzp_live_UGaDXgxZibrqh6').trim(),
    keySecret: String(process.env.RAZORPAY_KEY_SECRET || '').trim(),
  },
  // Server-level provider keys are intentionally empty (per-user keys only).
  providers: {
    gemini: false,
    claude: false,
    openai: false,
    grok: false,
    groq: bool(process.env.GROQ_API_KEY), // owner free tier, see above
    elevenlabs: false,
    pexels: false,
    pixabay: false,
    huggingface: false,
  },
  // Real posting backend
  tokenEncryptionKey: process.env.TOKEN_ENCRYPTION_KEY || '',
  cronSecret: process.env.CRON_SECRET || '',
  // AI Civilization world SAVE lock (GET stays public). Owner sets this
  // in host env + once on owner device; never in public page code.
  civilizationWorldToken: String(process.env.CIVILIZATION_WORLD_TOKEN || '').trim(),
  mediaDir: '', // render.js falls back to os.tmpdir()/god-ai-media
  siteUrl: 'https://desihasidaily.github.io',
  // MEW LIVE LiveKit token endpoint (/api/mew/token)
  livekit: {
    apiKey: process.env.LIVEKIT_API_KEY || '',
    apiSecret: process.env.LIVEKIT_API_SECRET || '',
    url: 'wss://mew-live-ju9x1hc6.livekit.cloud',
  },
  keys: {
    gemini: '',
    claude: '',
    openai: '',
    grok: '',
    groq: String(process.env.GROQ_API_KEY || '').trim(),
    groqModel: String(process.env.GROQ_MODEL || 'llama-3.3-70b-versatile').trim(),
    claudeModel: 'claude-3-5-haiku-latest',
    openaiModel: 'gpt-4o-mini',
    grokModel: 'grok-3-mini',
    pexels: '',
    pixabay: '',
    elevenlabs: '',
    huggingface: '',
    hfModel: 'meta-llama/Llama-3.1-8B-Instruct',
    elevenVoiceId: '21m00Tcm4TlvDq8ikWAM',
  },
  // Free-server integrations (29 Dec 2026). Every entry is OPTIONAL and
  // gated by its env vars: unset = feature off, old behaviour unchanged.
  // These are SEPARATE services, not pooled RAM: Upstash=shared cache,
  // Turso=small SQLite data (JyotirAI/GOD lookups), Neon/Aiven=Postgres
  // backup/overflow (no pg driver bundled; Supabase stays source of
  // truth until a migration is deliberately done), Lightning=premake
  // render worker (see free-servers/INTEGRATION-PLAN.md; do NOT run a
  // second full server until job claiming is atomic).
  freeServers: {
    upstash: {
      url: String(process.env.UPSTASH_REDIS_REST_URL || '').trim().replace(/\/$/, ''),
      token: String(process.env.UPSTASH_REDIS_REST_TOKEN || '').trim(),
    },
    turso: {
      url: String(process.env.TURSO_DATABASE_URL || '').trim().replace(/\/$/, ''),
      authToken: String(process.env.TURSO_AUTH_TOKEN || '').trim(),
    },
    neon: { databaseUrl: String(process.env.NEON_DATABASE_URL || '').trim() },
    aiven: { databaseUrl: String(process.env.AIVEN_DATABASE_URL || '').trim() },
    lightning: {
      workerUrl: String(process.env.LIGHTNING_WORKER_URL || '').trim().replace(/\/$/, ''),
      workerToken: String(process.env.LIGHTNING_WORKER_TOKEN || '').trim(),
    },
  },
  render: {
    width: 720,
    height: 1280,
    maxSeconds: 180,
  },
  queue: {
    concurrency: 1,
    maxAttempts: 3,
  },
};

config.supabase.configured = bool(config.supabase.url && config.supabase.serviceRoleKey);
config.freeServers.upstash.configured = bool(
  config.freeServers.upstash.url && config.freeServers.upstash.token);
config.freeServers.turso.configured = bool(
  config.freeServers.turso.url && config.freeServers.turso.authToken);
config.freeServers.neon.configured = bool(config.freeServers.neon.databaseUrl);
config.freeServers.aiven.configured = bool(config.freeServers.aiven.databaseUrl);
config.freeServers.lightning.configured = bool(config.freeServers.lightning.workerUrl);
config.telegramStorage.configured = bool(
  config.telegramStorage.botToken && config.telegramStorage.channelId);

// Safe status view: booleans only, never values.
function publicStatus() {
  return {
    ok: true,
    service: 'god-ai-server',
    version: '0.1.0',
    env: config.nodeEnv,
    // Counts only — env file values are never exposed.
    envFile: { loaded: envFileStatus.loaded, keysLoaded: envFileStatus.keysLoaded },
    supabaseConfigured: config.supabase.configured,
    store: config.supabase.configured ? 'supabase' : 'memory (dev only, resets on restart)',
    // Booleans only — channel id and token are never exposed.
    telegramStorageConfigured: config.telegramStorage.configured,
    fileStorage: config.telegramStorage.configured ? 'telegram-private-channel'
      : (config.supabase.configured ? 'supabase-bucket-fallback' : 'none'),
    // Copy-first rule: Telegram copy+verify ke baad hi server delete.
    telegramTransfer: config.telegramStorage.configured
      ? 'copy-first-verify-then-server-delete'
      : 'waiting-telegram-env-source-kept-never-deleted',
    oauth: {
      google: bool(config.oauth.googleClientId && config.oauth.googleClientSecret),
      meta: bool(config.oauth.metaAppId && config.oauth.metaAppSecret),
    },
    providersConfigured: config.providers,
    // Booleans only — free-server URLs/tokens/keys never leave the server.
    freeServers: {
      groq: bool(config.keys.groq),
      upstashCache: config.freeServers.upstash.configured,
      turso: config.freeServers.turso.configured,
      neon: config.freeServers.neon.configured,
      aiven: config.freeServers.aiven.configured,
      lightningWorker: config.freeServers.lightning.configured,
    },
    apiKeyRequired: bool(config.apiKey),
    workerRole: config.workerRole, // 'all' | 'premake' — not a secret
    adminConfigured: bool(config.adminKey),
    tokenEncryptionConfigured: bool(config.tokenEncryptionKey),
    cronConfigured: bool(config.cronSecret),
    scheduler: { timezone: 'Asia/Kolkata', defaultPostTime: '18:30' },
    // Boolean only — secret kabhi bahar nahi.
    payments: { razorpayConfigured: bool(config.razorpay.keyId && config.razorpay.keySecret),
      // Mode only (live/test) — key id/secret value kabhi bahar nahi.
      keyMode: config.razorpay.keyId.startsWith('rzp_live_') ? 'live'
        : (config.razorpay.keyId.startsWith('rzp_test_') ? 'test' : 'unknown'),
      keyConfigured: bool(config.razorpay.keySecret),
      // Key ID public hoti hai (website checkout me dikhti hai) — sirf last 4,
      // taaki env me galat Key ID ho toh bina secret dikhaye pakda ja sake.
      keyIdLast4: config.razorpay.keyId.slice(-4),
      plans: { pro: 299, team: 999, manager: 2499 } },
    // Dono plan roz 1 video; premium = better quality (src/plans.js).
    videoPlans: { normal: { videosPerDay: 1, quality: '720x1280' },
      premium: { videosPerDay: 1, quality: '1080x1920' } },
  };
}

module.exports = { config, publicStatus, envFileStatus };
