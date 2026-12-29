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
/** All keys a render/content job for this user may use (per-user connected keys). */
async function keysFor(email) {
  const [eleven, gemini, claude, openai, grok, groq, hf, pexels, pixabay] = await Promise.all([
    userKey(email, 'elevenlabs'), userKey(email, 'gemini'), userKey(email, 'claude'),
    userKey(email, 'openai'), userKey(email, 'grok'), userKey(email, 'groq'),
    userKey(email, 'huggingface'), userKey(email, 'pexels'), userKey(email, 'pixabay')]);
  return {
    elevenlabs: eleven.key || config.keys.elevenlabs,
    elevenVoiceId: eleven.meta.voiceId || config.keys.elevenVoiceId,
    gemini: gemini.key || config.keys.gemini,
    claude: claude.key || config.keys.claude,
    openai: openai.key || config.keys.openai,
    grok: grok.key || config.keys.grok,
    // User's own Groq key first, else owner GROQ_API_KEY free tier.
    groq: groq.key || config.keys.groq,
    huggingface: hf.key || config.keys.huggingface,
    pexels: pexels.key || config.keys.pexels,
    pixabay: pixabay.key || config.keys.pixabay,
  };
}
module.exports = { userKey, keysFor };
