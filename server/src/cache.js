'use strict';
/**
 * Optional shared cache via Upstash Redis REST (free tier, Mumbai).
 *
 * Why: Render (512MB) + Cloady + a future Lightning worker each keep
 * their own in-memory caches today, so the same trend signal is fetched
 * once per server and a restart loses it. Upstash REST needs no driver
 * and no persistent connection (good for free tiers that sleep).
 *
 * Rules:
 * - Gated by UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN env.
 *   Unset = every call is a no-op (get -> null, set -> false) and the
 *   server behaves exactly as before.
 * - Fail-open ALWAYS: any network/HTTP/parse error returns null/false.
 *   A cache must never break or delay a post (2.5s timeout).
 * - Values are JSON, size-capped; keys are namespaced by the caller
 *   (e.g. "god:trends:live:IN"). No secrets/user data in cached values.
 * - Token is only sent as an Authorization header to the configured
 *   Upstash URL; it is never logged or returned.
 */
const { config } = require('./config');

let fetchImpl = (...a) => fetch(...a);
function _setFetch(fn) { fetchImpl = fn || ((...a) => fetch(...a)); }

const MAX_VALUE_BYTES = 256 * 1024;

function configured() { return Boolean(config.freeServers.upstash.configured); }

async function command(args) {
  const { url, token } = config.freeServers.upstash;
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout ? AbortSignal.timeout(2500) : undefined,
  });
  if (!res.ok) throw new Error(`upstash_${res.status}`);
  const data = await res.json().catch(() => ({}));
  if (data.error) throw new Error('upstash_error');
  return data.result;
}

/** Cached JSON value or null (miss / unconfigured / any failure). */
async function getJSON(key) {
  if (!configured() || !key) return null;
  try {
    const raw = await command(['GET', String(key)]);
    if (typeof raw !== 'string' || !raw) return null;
    return JSON.parse(raw);
  } catch { return null; }
}

/** Store JSON with TTL seconds. Returns true only if Upstash said OK. */
async function setJSON(key, value, ttlSec = 3600) {
  if (!configured() || !key) return false;
  try {
    const raw = JSON.stringify(value);
    if (!raw || raw.length > MAX_VALUE_BYTES) return false;
    const ttl = Math.min(7 * 24 * 3600, Math.max(10, Number(ttlSec) || 3600));
    const out = await command(['SET', String(key), raw, 'EX', String(ttl)]);
    return out === 'OK';
  } catch { return false; }
}

module.exports = { configured, getJSON, setJSON, _setFetch };
