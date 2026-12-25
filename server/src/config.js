'use strict';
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
const bool = (v) => Boolean(v && String(v).trim());

const config = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: 'production',
  // Host-specific public URL (OAuth redirects + /media links). The only
  // non-secret value a new host must set; defaults to the main server.
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || 'https://god-ai-server.onrender.com').replace(/\/$/, ''),
  corsOrigins: ['https://desihasidaily.github.io'],
  apiKey: '', // not used: public API is open, admin/cron have own keys
  adminKey: process.env.ADMIN_KEY || '', // owner-only admin panel key (host env, never in browser code)
  supabase: {
    url: (process.env.SUPABASE_URL || '').replace(/\/$/, ''),
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
    anonKey: '', // unused by the server (service role only)
  },
  oauth: {
    googleClientId: process.env.GOOGLE_CLIENT_ID || '',
    googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
    metaAppId: process.env.META_APP_ID || '',
    metaAppSecret: process.env.META_APP_SECRET || '',
  },
  // Server-level provider keys are intentionally empty (per-user keys only).
  providers: {
    gemini: false,
    claude: false,
    openai: false,
    grok: false,
    elevenlabs: false,
    pexels: false,
    pixabay: false,
    huggingface: false,
  },
  // Real posting backend
  tokenEncryptionKey: process.env.TOKEN_ENCRYPTION_KEY || '',
  cronSecret: process.env.CRON_SECRET || '',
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

// Safe status view: booleans only, never values.
function publicStatus() {
  return {
    ok: true,
    service: 'god-ai-server',
    version: '0.1.0',
    env: config.nodeEnv,
    supabaseConfigured: config.supabase.configured,
    store: config.supabase.configured ? 'supabase' : 'memory (dev only, resets on restart)',
    oauth: {
      google: bool(config.oauth.googleClientId && config.oauth.googleClientSecret),
      meta: bool(config.oauth.metaAppId && config.oauth.metaAppSecret),
    },
    providersConfigured: config.providers,
    apiKeyRequired: bool(config.apiKey),
    adminConfigured: bool(config.adminKey),
    tokenEncryptionConfigured: bool(config.tokenEncryptionKey),
    cronConfigured: bool(config.cronSecret),
    scheduler: { timezone: 'Asia/Kolkata', defaultPostTime: '18:30' },
  };
}

module.exports = { config, publicStatus };
