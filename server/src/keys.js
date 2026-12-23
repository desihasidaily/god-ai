'use strict';
/** Per-user provider keys: decrypt only at point of use, never log. */
const store = require('./store');
const cryptoBox = require('./crypto');
const { config } = require('./config');

async function userKey(email, provider) {
  try {
    const rec = await store.getProviderKeyRecord(email, provider);
    if (rec && rec.accessTokenEncrypted) {
      return { key: cryptoBox.decrypt(rec.accessTokenEncrypted), meta: rec.meta || {} };
    }
  } catch { /* unreadable key -> honest fallback, never crash the post */ }
  return { key: '', meta: {} };
}
/** All keys a render/content job for this user may use (env = owner fallback). */
async function keysFor(email) {
  const [eleven, gemini, hf, pexels, pixabay] = await Promise.all([
    userKey(email, 'elevenlabs'), userKey(email, 'gemini'),
    userKey(email, 'huggingface'), userKey(email, 'pexels'), userKey(email, 'pixabay')]);
  return {
    elevenlabs: eleven.key || config.keys.elevenlabs,
    elevenVoiceId: eleven.meta.voiceId || config.keys.elevenVoiceId,
    gemini: gemini.key || config.keys.gemini,
    huggingface: hf.key || config.keys.huggingface,
    pexels: pexels.key || config.keys.pexels,
    pixabay: pixabay.key || config.keys.pixabay,
  };
}
module.exports = { userKey, keysFor };
