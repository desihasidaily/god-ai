'use strict';
// Safe .env loader — no dependency, no execution, no expansion.
//
// Why: some hosts make pasting many env vars hard. The owner may instead
// place a private `.env` file beside the server (server/.env, /app/.env
// in Docker, or a host secret-file mount) and it is read once at startup.
//
// Safety rules:
// - Host environment always wins: a key already in process.env is never
//   overwritten by the file.
// - Allowlist only: unknown keys are ignored, so a stray file cannot set
//   NODE_OPTIONS / LD_PRELOAD / PATH or other process-level variables.
// - No variable expansion ($VAR stays literal), no command execution.
// - File size / line / value caps; missing or unreadable file never
//   crashes startup.
// - Nothing here logs or returns secret values — counts only.
// - The .env file itself must never be committed (see .gitignore).
const fs = require('node:fs');
const path = require('node:path');

const MAX_FILE_BYTES = 256 * 1024;
const MAX_LINES = 500;
const MAX_VALUE_CHARS = 8192;

// Every env name the server actually reads (config.js + voice/studio/
// clones/civilization). GOD_* tuning flags are pattern-allowed below.
const ALLOWED_KEYS = new Set([
  'PORT', 'PUBLIC_BASE_URL',
  'ADMIN_KEY', 'CRON_SECRET', 'TOKEN_ENCRYPTION_KEY',
  'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_STORAGE_BUCKET',
  'TELEGRAM_BOT_TOKEN', 'TELEGRAM_STORAGE_BOT_TOKEN',
  'TELEGRAM_STORAGE_CHANNEL_ID',
  'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET',
  'META_APP_ID', 'META_APP_SECRET',
  'RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET',
  'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET', 'LIVEKIT_URL',
  'CIVILIZATION_WORLD_TOKEN', 'CIVILIZATION_MAX_CLOCK_JUMP',
  'HTTPS_PROXY',
  // Free-server integrations (29 Dec 2026), all optional/gated.
  'GROQ_API_KEY', 'GROQ_MODEL',
  'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN',
  'TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN',
  'NEON_DATABASE_URL', 'AIVEN_DATABASE_URL',
  'LIGHTNING_WORKER_URL', 'LIGHTNING_WORKER_TOKEN',
]);

function isAllowedKey(key) {
  return ALLOWED_KEYS.has(key) || /^GOD_[A-Z0-9_]+$/.test(key);
}

function unescapeDoubleQuoted(value) {
  return value.replace(/\\(n|r|t|\\|")/g, (m, c) => (
    { n: '\n', r: '\r', t: '\t', '\\': '\\', '"': '"' }[c]));
}

// Parse .env text. Returns { values, ignored } where values holds only
// allowlisted keys (first occurrence wins) and ignored counts the rest.
// Pure function — no fs, no process.env access.
function parseEnv(text) {
  const values = {};
  let ignored = 0;
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  for (const rawLine of lines.slice(0, MAX_LINES)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) { ignored += 1; continue; }
    const key = match[1];
    let value = match[2].trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      value = unescapeDoubleQuoted(value.slice(1, -1));
    } else if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
      value = value.slice(1, -1); // single quotes: fully literal
    } else {
      // Unquoted: an inline comment starts only after whitespace, so a
      // value containing # (e.g. a URL fragment) is kept intact.
      value = value.replace(/\s+#.*$/, '').trim();
    }
    if (!isAllowedKey(key) || value.length > MAX_VALUE_CHARS ||
        Object.prototype.hasOwnProperty.call(values, key)) {
      ignored += 1;
      continue;
    }
    values[key] = value;
  }
  return { values, ignored };
}

function defaultPaths(env) {
  const paths = [];
  if (env && env.GOD_ENV_FILE) paths.push(String(env.GOD_ENV_FILE));
  paths.push(path.join(__dirname, '..', '.env')); // server/.env (/app/.env)
  paths.push(path.join(process.cwd(), '.env'));
  paths.push('/etc/secrets/.env'); // host secret-file mounts
  paths.push('/run/secrets/.env');
  return [...new Set(paths)];
}

// Load the first existing .env candidate into `env` (default process.env)
// without overwriting keys the host already set. Returns counts only.
function loadEnv(options = {}) {
  const env = options.env || process.env;
  const paths = options.paths || defaultPaths(env);
  for (const file of paths) {
    let stat;
    try { stat = fs.statSync(file); } catch { continue; }
    if (!stat.isFile()) continue;
    if (stat.size > MAX_FILE_BYTES) {
      return { loaded: false, reason: 'too_large', keysLoaded: 0, keysSkipped: 0 };
    }
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch {
      return { loaded: false, reason: 'unreadable', keysLoaded: 0, keysSkipped: 0 };
    }
    const { values, ignored } = parseEnv(text);
    let keysLoaded = 0;
    let keysSkipped = ignored;
    for (const [key, value] of Object.entries(values)) {
      if (env[key] !== undefined && env[key] !== '') { keysSkipped += 1; continue; }
      env[key] = value;
      keysLoaded += 1;
    }
    return {
      loaded: true,
      keysLoaded,
      keysSkipped,
      // Owner hint only: secret file readable by group/other on disk.
      permissionWarning: Boolean(stat.mode & 0o077),
    };
  }
  return { loaded: false, reason: 'not_found', keysLoaded: 0, keysSkipped: 0 };
}

module.exports = { parseEnv, loadEnv, isAllowedKey, ALLOWED_KEYS };
