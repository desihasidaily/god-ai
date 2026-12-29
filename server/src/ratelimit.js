'use strict';
/**
 * Free in-memory token-bucket rate limiting + load shedding.
 *
 * Reel ideas ka sach:
 * - Token bucket: sach me kaam karta hai. Burst allow hota hai
 *   (capacity tak), fir refill speed se hi naye request aate hain.
 *   Purana fixed-window (120/min ginna) minute ke kinare par
 *   double burst de deta tha aur har IP ki poori list RAM me rakhta tha.
 * - Load shedding: RAM critical ho toh non-essential kaam ko
 *   503 + Retry-After dekar rokna, taaki health/payment-verify/
 *   oauth-callback jaise zaroori raste zinda rahein aur server
 *   OOM restart na ho.
 * - CDN: website GitHub Pages par hai, woh pehle se CDN se serve
 *   hoti hai. Ye API server (Render/Cloady) CDN ke peeche nahi hai.
 *
 * Honest limit: ye ek process ki memory me hai. Do server
 * (Render + Cloady) par har ek ki apni bucket hai, matlab asal
 * limit lagbhag double. Asli DDoS (hazaaron IP, bada bandwidth
 * flood) ye nahi rok sakta — uske liye Cloudflare jaisi edge
 * service chahiye, free plan hai lekin domain/DNS setup lagega,
 * guarantee phir bhi nahi. Ye sirf abuse/spam aur apne hi
 * server ko girne se bachane ke liye hai.
 */

function createBucket({ capacity, refillPerSec, maxKeys = 5000 }) {
  const buckets = new Map(); // key -> {tokens, last}
  function take(key, cost = 1, now = Date.now()) {
    let b = buckets.get(key);
    if (!b) {
      // Bot flood me map bina ruke nahi badhega: sabse purana bahar.
      while (buckets.size >= maxKeys) {
        const first = buckets.keys().next();
        if (first.done) break;
        buckets.delete(first.value);
      }
      b = { tokens: capacity, last: now };
      buckets.set(key, b);
    }
    const elapsedSec = Math.max(0, (now - b.last) / 1000);
    b.tokens = Math.min(capacity, b.tokens + elapsedSec * refillPerSec);
    b.last = now;
    // LRU-ish: haal me use hua key peeche, purana pehle evict.
    buckets.delete(key);
    buckets.set(key, b);
    if (b.tokens >= cost) {
      b.tokens -= cost;
      return { allowed: true, remaining: Math.floor(b.tokens), retryAfterSec: 0 };
    }
    const waitSec = refillPerSec > 0
      ? Math.ceil((cost - b.tokens) / refillPerSec) : 3600;
    return { allowed: false, remaining: 0, retryAfterSec: Math.max(1, waitSec) };
  }
  return {
    take,
    size: () => buckets.size,
    capacity, refillPerSec,
  };
}

/* Render/Cloady proxy ke peeche remoteAddress proxy ka IP hota hai —
   sab user ek hi bucket share kar lete the. X-Forwarded-For ka
   pehla IP asli client hai. Sach: direct access par ye header
   jhootha bheja ja sakta hai, isliye neeche ek GLOBAL bucket bhi
   hai jo IP ghumane par bhi total flood rokta hai. */
function clientIp(req) {
  const xff = String(req.headers?.['x-forwarded-for'] || '');
  const first = xff.split(',')[0].trim();
  if (/^[0-9a-fA-F.:]{3,45}$/.test(first)) return first;
  return req.socket?.remoteAddress || 'unknown';
}

/* Route ki class: essential kabhi load-shed nahi hoga. */
function classify(method, path) {
  if (path === '/' || path === '/health' || path === '/api/health') return 'essential';
  if (/^\/api\/oauth\/\w+\/callback$/.test(path)) return 'essential'; // login pura hona chahiye
  if (path === '/api/payments/verify') return 'essential'; // paisa kata ho toh verify rukna nahi chahiye
  if (path === '/api/cron/tick' || path === '/api/cron/wake') return 'essential'; // scheduler
  if (path.startsWith('/media/')) return 'essential'; // Instagram/player fetch
  if (path.startsWith('/api/admin/')) return 'admin';
  if (path === '/api/payments/create-order') return 'payment';
  if (path === '/api/report') return 'report';
  if (path === '/api/activate' || path === '/api/connect-key' ||
      /^\/api\/oauth\/\w+\/start$/.test(path) ||
      path === '/api/mew/register' || path === '/api/mew/payout' ||
      path === '/api/mew/gift' || path === '/api/mew/token') return 'auth';
  if (method === 'POST' && (path === '/api/jobs' ||
      path === '/api/civilization-world' ||
      path === '/api/civilization/task' ||
      path === '/api/trends/instagram')) return 'heavy';
  return 'normal';
}

/* Limits (per IP). Normal pehle jaisa 120/min, bas bucket style.
   Sensitive raste sakht: auth 20/ghanta burst 10, payment order
   20/ghanta (pehle jaisa), report 5/ghanta (pehle jaisa),
   heavy job banana 20/ghanta, admin 30 burst fir 30/min. */
const LIMITS = {
  normal: { capacity: 120, refillPerSec: 2 },
  auth: { capacity: 10, refillPerSec: 20 / 3600 },
  payment: { capacity: 20, refillPerSec: 20 / 3600 },
  report: { capacity: 5, refillPerSec: 5 / 3600 },
  heavy: { capacity: 10, refillPerSec: 20 / 3600 },
  admin: { capacity: 30, refillPerSec: 0.5 },
  essential: { capacity: 60, refillPerSec: 1 },
};
/* Global bucket: IP ghuma-ghuma kar flood karne par bhi total
   ~600/min se zyada nahi. Essential isse bahar hai. */
const GLOBAL = { capacity: 600, refillPerSec: 10 };

const buckets = {};
for (const [name, cfg] of Object.entries(LIMITS)) buckets[name] = createBucket(cfg);
const globalBucket = createBucket({ ...GLOBAL, maxKeys: 1 });

/**
 * Ek request ka faisla.
 * pressure: memory.memoryStatus().pressure ('ok'|'warn'|'high'|'critical')
 * Returns {allowed, status, retryAfterSec, kind, error}
 */
function check(req, method, path, { pressure = 'ok', now = Date.now() } = {}) {
  const kind = classify(method, path);
  // Load shedding: RAM critical = sirf essential chalega.
  // RAM high = heavy naya kaam rukega, halka kaam chalega.
  if (kind !== 'essential' &&
      (pressure === 'critical' || (pressure === 'high' && kind === 'heavy'))) {
    return { allowed: false, status: 503, retryAfterSec: 30, kind,
      error: 'server_busy',
      message: 'Server abhi bahut busy hai. 30 second baad phir try karo.' };
  }
  const ip = clientIp(req);
  if (kind !== 'essential') {
    const g = globalBucket.take('global', 1, now);
    if (!g.allowed) {
      return { allowed: false, status: 429, retryAfterSec: g.retryAfterSec,
        kind, error: 'rate_limited',
        message: 'Bahut zyada request aa rahe hain. Thodi der baad try karo.' };
    }
  }
  const r = buckets[kind].take(ip, 1, now);
  if (!r.allowed) {
    return { allowed: false, status: 429, retryAfterSec: r.retryAfterSec,
      kind, error: kind === 'payment' ? 'payment_rate_limited'
        : kind === 'report' ? 'report_rate_limited'
        : kind === 'admin' ? 'admin_rate_limited' : 'rate_limited',
      message: kind === 'report'
        ? 'Bahut reports bhej diye. 1 ghante baad phir try karo.'
        : kind === 'payment'
          ? 'Bahut payment try ho gaye. 1 ghante baad phir try karo.'
          : 'Too many requests, try again in a minute.' };
  }
  return { allowed: true, status: 200, retryAfterSec: 0, kind, remaining: r.remaining };
}

function status() {
  const out = { global: { keys: globalBucket.size(), ...GLOBAL } };
  for (const [name, b] of Object.entries(buckets)) {
    out[name] = { keys: b.size(), capacity: b.capacity, refillPerSec: b.refillPerSec };
  }
  return { tokenBucket: true, perIp: true, loadShedding: 'critical=essential-only, high=heavy-shed',
    buckets: out,
    note: 'In-memory per server; real DDoS needs edge/CDN protection.' };
}

module.exports = { createBucket, clientIp, classify, check, status, LIMITS, GLOBAL };
