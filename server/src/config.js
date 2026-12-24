'use strict';
// Central config. Reads environment only — no secrets in code.
const bool = (v) => Boolean(v && String(v).trim());

const config = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, ''),
  corsOrigins: (process.env.CORS_ORIGINS || 'https://desihasidaily.github.io')
    .split(',').map((s) => s.trim()).filter(Boolean),
  apiKey: process.env.API_KEY || '',
  adminKey: process.env.ADMIN_KEY || '', // owner-only admin panel key (Render env, never in browser code)
  supabase: {
    url: (process.env.SUPABASE_URL || '').replace(/\/$/, ''),
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
    anonKey: process.env.SUPABASE_ANON_KEY || '',
  },
  oauth: {
    googleClientId: process.env.GOOGLE_CLIENT_ID || '',
    googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
    metaAppId: process.env.META_APP_ID || '',
    metaAppSecret: process.env.META_APP_SECRET || '',
  },
  providers: {
    gemini: bool(process.env.GEMINI_API_KEY),
    claude: bool(process.env.CLAUDE_API_KEY),
    openai: bool(process.env.OPENAI_API_KEY),
    grok: bool(process.env.GROK_API_KEY),
    elevenlabs: bool(process.env.ELEVENLABS_API_KEY),
    pexels: bool(process.env.PEXELS_API_KEY),
    pixabay: bool(process.env.PIXABAY_API_KEY),
    huggingface: bool(process.env.HF_TOKEN || process.env.HUGGINGFACE_API_KEY),
  },
  // Real posting backend
  tokenEncryptionKey: process.env.TOKEN_ENCRYPTION_KEY || '',
  cronSecret: process.env.CRON_SECRET || '',
  mediaDir: process.env.MEDIA_DIR || '',
  siteUrl: (process.env.SITE_URL || 'https://desihasidaily.github.io').replace(/\/$/, ''),
  keys: {
    gemini: process.env.GEMINI_API_KEY || '',
    claude: process.env.CLAUDE_API_KEY || '',
    openai: process.env.OPENAI_API_KEY || '',
    grok: process.env.GROK_API_KEY || '',
    claudeModel: process.env.CLAUDE_MODEL || 'claude-3-5-haiku-latest',
    openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    grokModel: process.env.GROK_MODEL || 'grok-3-mini',
    pexels: process.env.PEXELS_API_KEY || '',
    pixabay: process.env.PIXABAY_API_KEY || '',
    elevenlabs: process.env.ELEVENLABS_API_KEY || '',
    huggingface: process.env.HF_TOKEN || process.env.HUGGINGFACE_API_KEY || '',
    hfModel: process.env.HF_MODEL || 'meta-llama/Llama-3.1-8B-Instruct',
    elevenVoiceId: process.env.ELEVENLABS_VOICE_ID || '21m00Tcm4TlvDq8ikWAM',
  },
  render: {
    width: Number(process.env.RENDER_WIDTH || 720),
    height: Number(process.env.RENDER_HEIGHT || 1280),
    maxSeconds: Math.min(180, Number(process.env.RENDER_MAX_SECONDS || 180)),
  },
  queue: {
    concurrency: Math.max(1, Number(process.env.QUEUE_CONCURRENCY || 1)),
    maxAttempts: Math.max(1, Number(process.env.QUEUE_MAX_ATTEMPTS || 3)),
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
