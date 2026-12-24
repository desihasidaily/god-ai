'use strict';
/** Script + SEO generation. Uses the user's Gemini key, else their
 * HuggingFace token (Inference Providers — token + credits required,
 * NOT free/no-key), else an honest built-in template (original text).
 * Topics rotate through the user's chosen categories. */
const { config } = require('./config');

const TOPICS = [
  { key: 'relatable_comedy', label: 'Relatable Comedy & Skits', hook: 'Har ghar ki kahani 😂', query: 'funny family home', tags: ['comedy', 'relatable', 'funny', 'family'] },
  { key: 'quick_hacks', label: 'Quick Hacks & DIY', hook: 'Ye trick pehle kyu nahi pata thi? 🤯', query: 'kitchen cooking hack', tags: ['hacks', 'diy', 'tips', 'lifehack'] },
  { key: 'heartwarming', label: 'Heartwarming Stories', hook: 'Dil chhu lene wala pal ❤️', query: 'kindness helping people', tags: ['heartwarming', 'kindness', 'emotional'] },
  { key: 'satisfying', label: 'Satisfying Process', hook: 'Dekhte reh jaoge 😌', query: 'satisfying painting process', tags: ['satisfying', 'process', 'asmr'] },
  { key: 'mini_drama', label: 'Mini-Drama Cliffhanger', hook: 'Aage kya hua? Part 2 kal 👀', query: 'dramatic city people', tags: ['drama', 'story', 'cliffhanger'] },
  { key: 'facts_tech', label: 'Trending Facts & Tech Tips', hook: 'Kya aapko ye pata tha? 📱', query: 'smartphone technology', tags: ['facts', 'tech', 'didyouknow'] },
];

function topicForDate(date = new Date(), allowed, seed) {
  const list = allowed && allowed.length ? TOPICS.filter((t) => allowed.includes(t.key)) : TOPICS;
  const use = list.length ? list : TOPICS;
  const day = Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / 86400000);
  // Seed (user email) so two users get different videos on the same day.
  const hash = String(seed || '').split('').reduce((a, c) => a + c.charCodeAt(0), 0);
  return use[(day + hash) % use.length];
}

function templatePack(topic, { language = 'hi', long = false } = {}) {
  const title = `${topic.hook} | ${topic.label} #shorts`;
  const lines = [
    topic.hook,
    'Roz ki zindagi me aisa sabke saath hota hai.',
    'Video end tak dekho, sabse best part last me hai!',
    'Aapke saath bhi aisa hua hai? Comment me batao 👇',
  ];
  if (long) lines.splice(2, 0, 'Pehle samjho problem kya hai, phir asaan solution dekho.', 'Ye chhoti si baat bade kaam ki hai, dhyaan se dekho.');
  const hashtags = [...topic.tags, 'shorts', 'viral', 'trending'].map((t) => `#${t}`).join(' ');
  return {
    source: 'template', topic: topic.key, language,
    title: title.slice(0, 100),
    description: `${lines.join('\n')}\n\n${hashtags}`,
    caption: `${topic.hook}\n${hashtags}`,
    hashtags, tags: [...topic.tags, 'shorts'], categoryId: '24', // Entertainment
    scriptLines: lines, stockQuery: topic.query,
    pinnedComment: 'Aapko konsa part sabse pasand aaya? 👇',
  };
}

const packPrompt = (topic, opts) =>
  `Write original short-video content in ${opts.language === 'hi' ? 'Hindi (Roman script)' : opts.language} ` +
  `on topic category "${topic.label}". Return ONLY JSON: {"title":"<=90 chars with hook","description":"3-4 lines","caption":"2 lines","hashtags":"#a #b #c #d #e","tags":["a","b"],"scriptLines":["line1","line2","line3","line4"],"stockQuery":"english stock video search words","pinnedComment":"question"}. ` +
  'No copyrighted text, no false claims, no engagement bait.';
const parsePack = (topic, opts, source, text) => ({ source, topic: topic.key,
  language: opts.language, categoryId: '24',
  ...JSON.parse(String(text).replace(/```json|```/g, '').trim()) });

async function geminiPack(topic, opts) {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(opts.geminiKey || config.keys.gemini)}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: packPrompt(topic, opts) }] }] }) });
  if (!res.ok) throw new Error(`gemini_${res.status}`);
  const data = await res.json();
  return parsePack(topic, opts, 'gemini', data?.candidates?.[0]?.content?.parts?.[0]?.text || '');
}

/** HuggingFace Inference Providers (OpenAI-compatible router).
 * Honest note: needs the user's HF token AND credits/PRO — free accounts
 * get no inference credits, and there is no no-key route. Any failure
 * (402/no credits, model busy) falls back to the template pack. */
async function huggingFacePack(topic, opts) {
  const res = await fetch('https://router.huggingface.co/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${opts.hfToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: opts.hfModel || config.keys.hfModel,
      messages: [{ role: 'user', content: packPrompt(topic, opts) }], max_tokens: 700 }),
    signal: AbortSignal.timeout ? AbortSignal.timeout(60000) : undefined });
  if (!res.ok) throw new Error(`huggingface_${res.status}`);
  const data = await res.json();
  return parsePack(topic, opts, 'huggingface', data?.choices?.[0]?.message?.content || '');
}

async function makePack({ topicKey, language = 'hi', long = false, allowedTopics,
  seed, geminiKey, hfToken, date } = {}) {
  const topic = TOPICS.find((t) => t.key === topicKey) ||
    topicForDate(date ? new Date(`${date}T12:00:00Z`) : new Date(), allowedTopics, seed);
  const opts = { language, long, geminiKey, hfToken };
  if (geminiKey || config.keys.gemini) {
    try { return await geminiPack(topic, opts); }
    catch { /* try next provider, never fail the daily post for AI */ }
  }
  if (hfToken || config.keys.huggingface) {
    try { return await huggingFacePack(topic, { ...opts, hfToken: hfToken || config.keys.huggingface }); }
    catch { /* no credits/model busy -> template below */ }
  }
  return templatePack(topic, { language, long });
}

const REPLIES = [
  'Bahut dhanyavaad ❤️ aapko konsa part sabse pasand aaya?',
  'Thank you so much 🙏 kal phir ek naya video aayega!',
  'Aapka support hi hamari taakat hai ❤️',
  'Sahi kaha aapne 😊 aapke saath bhi aisa hua hai kya?',
];
function replyFor(commentText, seed = 0) {
  const t = String(commentText || '').toLowerCase();
  if (/https?:|www\.|whatsapp|telegram|earn|paisa kamao|free money/.test(t)) return null; // spam: skip
  if (/brand|collab|sponsor|promotion|business|deal/.test(t)) return null; // offer: owner decides, no auto-reply
  if (/bura|bekar|worst|hate|dislike/.test(t)) return 'Feedback ke liye dhanyavaad 🙏 agla video aur behtar banayenge.';
  if (/\?/.test(t)) return 'Achha sawal hai 😊 jawab agle video me dunga/dungi, jude rahiye!';
  return REPLIES[Math.abs(seed) % REPLIES.length];
}

module.exports = { TOPICS, topicForDate, templatePack, makePack, huggingFacePack, replyFor };
