'use strict';
/* Log redaction net: password/secret/token/key kabhi log me nahi.
   Console wrap hota hai index.js me; har string/object scan hota hai. */
const KEY_RE = /(password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|authorization|cookie|stream[_-]?key|service[_-]?role)/i;
const VALUE_RES = [
  /\b(rzp_(?:live|test)_[A-Za-z0-9]+)/g,               // razorpay key id bhi chhupao log me
  /\b(sk-[A-Za-z0-9_-]{16,})/g,                        // openai-style
  /\b(ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g,
  /\b(eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/g, // JWT
  /\b(Basic|Bearer)\s+[A-Za-z0-9+/=._-]{8,}/gi,
  /([?&](?:key|token|secret|password|api_key|access_token)=)[^&\s"']+/gi,
  /\b((?:password|passwd|secret|token|api[_-]?key|stream[_-]?key)\s*[:=]\s*)[^\s"',}]+/gi,
];
function redactString(s) {
  let out = String(s);
  for (const re of VALUE_RES) {
    out = out.replace(re, (m, g1) =>
      (g1 && /[:=?&]$/.test(g1)) || /^(Basic|Bearer)$/i.test(g1 || '')
        ? `${g1} [REDACTED]` : '[REDACTED]');
  }
  return out;
}
function redactValue(v, depth = 0) {
  if (typeof v === 'string') return redactString(v);
  if (!v || typeof v !== 'object' || depth > 4) return v;
  if (v instanceof Error) return redactString(v.message || String(v));
  if (Array.isArray(v)) return v.map((x) => redactValue(x, depth + 1));
  const out = {};
  for (const [k, val] of Object.entries(v)) {
    out[k] = KEY_RE.test(k) ? '[REDACTED]' : redactValue(val, depth + 1);
  }
  return out;
}
let installed = false;
function installConsoleRedaction() {
  if (installed) return false;
  installed = true;
  for (const level of ['log', 'info', 'warn', 'error']) {
    const orig = console[level].bind(console);
    console[level] = (...args) => orig(...args.map((a) => redactValue(a)));
  }
  return true;
}
module.exports = { redactString, redactValue, installConsoleRedaction };
