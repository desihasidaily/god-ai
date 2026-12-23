'use strict';
/** AES-256-GCM encryption for OAuth tokens at rest.
 * Key: TOKEN_ENCRYPTION_KEY env — 32-byte base64/hex, or any long
 * passphrase (SHA-256 derived). Generate one with:
 *   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
 * Set it ONLY in Render env. Losing/rotating it makes stored tokens
 * unreadable (users must reconnect) — by design, never plaintext fallback. */
const { createCipheriv, createDecipheriv, randomBytes, createHash } = require('node:crypto');
const { config } = require('./config');

function keyBytes() {
  const raw = config.tokenEncryptionKey;
  if (!raw) return null;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex');
  try {
    const b = Buffer.from(raw, 'base64');
    if (b.length === 32) return b;
  } catch { /* fall through */ }
  return createHash('sha256').update(raw).digest();
}

function encrypt(plaintext) {
  const key = keyBytes();
  if (!key) throw new Error('TOKEN_ENCRYPTION_KEY not set — refusing to store tokens unencrypted');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), ct.toString('base64')].join('.');
}

function decrypt(payload) {
  const key = keyBytes();
  if (!key) throw new Error('TOKEN_ENCRYPTION_KEY not set');
  const [v, iv, tag, ct] = String(payload || '').split('.');
  if (v !== 'v1' || !iv || !tag || !ct) throw new Error('bad_encrypted_token_format');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(ct, 'base64')), decipher.final()]).toString('utf8');
}

module.exports = { encrypt, decrypt, configured: () => Boolean(keyBytes()) };
