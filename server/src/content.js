'use strict';
/** Script + SEO generation. Uses whichever AI key the user actually
 * connected (Gemini -> Claude -> Grok -> OpenAI -> HuggingFace), else an
 * honest built-in template (original text). A provider is only claimed
 * in pack.source when its API really returned the pack — never faked.
 * Topics rotate through the user's chosen categories. */
const { config } = require('./config');

const TOPICS = [
  { key: 'relatable_comedy', label: 'Relatable Comedy & Skits', hook: 'Har ghar ki kahani 😂', query: 'funny family home', queries: ['funny family home', 'family laughing home', 'indian family home'], tags: ['comedy', 'relatable', 'funny', 'family'] },
  { key: 'quick_hacks', label: 'Quick Hacks & DIY', hook: 'Ye trick pehle kyu nahi pata thi? 🤯', query: 'kitchen cooking hack', queries: ['kitchen cooking hack', 'cooking kitchen hands', 'home kitchen'], tags: ['hacks', 'diy', 'tips', 'lifehack'] },
  { key: 'heartwarming', label: 'Heartwarming Stories', hook: 'Dil chhu lene wala pal ❤️', query: 'kindness helping people', queries: ['kindness helping people', 'volunteers helping', 'helping hands'], tags: ['heartwarming', 'kindness', 'emotional'] },
  { key: 'satisfying', label: 'Satisfying Process', hook: 'Dekhte reh jaoge 😌', query: 'satisfying painting process', queries: ['satisfying painting process', 'painting artist hands', 'pottery making hands'], tags: ['satisfying', 'process', 'asmr'] },
  { key: 'mini_drama', label: 'Mini-Drama Cliffhanger', hook: 'Aage kya hua? Part 2 kal 👀', query: 'dramatic city people', queries: ['dramatic city people', 'city street people', 'busy street india'], tags: ['drama', 'story', 'cliffhanger'] },
  { key: 'facts_tech', label: 'Trending Facts & Tech Tips', hook: 'Kya aapko ye pata tha? 📱', query: 'smartphone technology', queries: ['smartphone technology', 'person smartphone', 'mobile phone hands'], tags: ['facts', 'tech', 'didyouknow'] },
];

function topicForDate(date = new Date(), allowed, seed) {
  const list = allowed && allowed.length ? TOPICS.filter((t) => allowed.includes(t.key)) : TOPICS;
  const use = list.length ? list : TOPICS;
  const day = Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / 86400000);
  // Seed (user email) so two users get different videos on the same day.
  const hash = String(seed || '').split('').reduce((a, c) => a + c.charCodeAt(0), 0);
  return use[(day + hash) % use.length];
}

const HOOKS = {
  relatable_comedy: ['Ruko! Ye toh har ghar ki kahani hai 😂','Mummy ne ye bola toh sab chup! 😂','Ye galti aap bhi karte ho? 👀'],
  quick_hacks: ['Ruko! Ye trick 10 second me kaam karegi 🤯','Pehle ye kyu nahi pata tha? 🤯','Sirf ek cheez badlo, farak dekho!'],
  heartwarming: ['Last wala pal dil chhu jayega ❤️','Ek chhoti madad, badi khushi ❤️','Ye dekh ke smile pakki hai 😊'],
  satisfying: ['2 second dekho, ruk nahi paoge 😌','Ye process kitna satisfying hai!','End tak dekho, best part last me hai'],
  mini_drama: ['Usne aisa kyu kiya? Part 2 kal 👀','Last me jo hua, kisi ko ummeed nahi thi','Ek faisla, aur sab badal gaya 👀'],
  facts_tech: ['Phone ki ye setting abhi check karo 📱','90% logo ko ye nahi pata! 📱','Ye galti phone slow kar deti hai'],
};
/** Seasonal + weekday trend angle (original, safe). Live Google Trends
 * RSS headlines are NOT copied: they are mostly news/celebrity, and
 * copying them risks copyright + wrong claims. Season is the trend. */
function trendAngle(date = new Date()) {
  const m = date.getUTCMonth() + 1; const d = date.getUTCDate(); const dow = date.getUTCDay();
  if (m === 12 && d >= 20) return 'Christmas aur sardi ka season';
  if (m === 12) return 'sardi aur saal ke aakhri din';
  if (m === 1 && d <= 10) return 'naya saal, nayi aadat';
  if (m === 1) return 'sardi aur nayi shuruaat';
  if (m >= 6 && m <= 9) return 'baarish ka season';
  if (m === 10 || m === 11) return 'tyohar ka season';
  if (m >= 3 && m <= 5) return 'garmi ka season';
  return dow === 0 || dow === 6 ? 'weekend wala mood' : 'roz ki busy zindagi';
}
function hookFor(topic, seed, date) {
  const list = HOOKS[topic.key] || [topic.hook];
  const n = [...String(seed || '')].reduce((a, c) => a + c.charCodeAt(0), 0) +
    Math.floor((date ? date.getTime() : Date.now()) / 86400000);
  return list[Math.abs(n) % list.length];
}
function templatePack(topic, { language = 'hi', long = false, seed, date } = {}) {
  const hook = hookFor(topic, seed, date);
  const angle = trendAngle(date);
  const title = `${hook} | ${topic.label} #shorts`;
  const lines = [
    hook,
    `${angle} me aisa sabke saath hota hai.`,
    'Pehle problem dekho, phir asaan wala tareeka.',
    'Video end tak dekho, sabse best part last me hai!',
    'Aapke saath bhi aisa hua hai? Comment me batao 👇',
  ];
  if (long) lines.splice(2, 0, 'Pehle samjho problem kya hai, phir asaan solution dekho.', 'Ye chhoti si baat bade kaam ki hai, dhyaan se dekho.');
  const hashtags = [...topic.tags, 'shorts', 'viral', 'trending'].map((t) => `#${t}`).join(' ');
  return {
    source: 'template', topic: topic.key, language,
    title: title.slice(0, 100),
    description: `${lines.join('\n')}\n\n${hashtags}`,
    caption: `${hook}\n${hashtags}`,
    hashtags, tags: [...topic.tags, 'shorts'], categoryId: '24', // Entertainment
    scriptLines: lines, stockQuery: topic.query, stockQueries: topic.queries || [topic.query],
    pinnedComment: 'Aapko konsa part sabse pasand aaya? 👇',
    hook, thumbnailText: hook.replace(/[^\p{L}\p{N} !?]/gu, '').trim().slice(0, 42),
    trendAngle: angle,
  };
}

const packPrompt = (topic, opts) =>
  `Write original short-video content in ${opts.language === 'hi' ? 'Hindi (Roman script)' : opts.language} ` +
  `on topic category "${topic.label}", seasonal angle "${trendAngle(opts.date)}" (use it naturally, never copy a news headline). ` +
  'First script line MUST be a strong hook under 8 words that creates curiosity in 2 seconds (question or surprise, no false claim). ' +
  'Return ONLY JSON: {"title":"<=90 chars with hook","hook":"first line","thumbnailText":"3-5 big words","description":"3-4 lines","caption":"2 lines","hashtags":"#a #b #c #d #e","tags":["a","b"],"scriptLines":["hook","line2","line3","line4"],"stockQuery":"english stock video search words","stockQueries":["query1","query2","query3"],"pinnedComment":"question"}. ' +
  'No copyrighted text, no false claims, no engagement bait.';
let fetchImpl = (...a) => fetch(...a);
function _setFetch(fn) { fetchImpl = fn || ((...a) => fetch(...a)); }

/** Merge an AI reply over the template so missing/bad fields can never
 * break the render; stockQueries always present for background search. */
function parsePack(topic, opts, source, text) {
  const base = templatePack(topic, opts);
  const raw = JSON.parse(String(text).replace(/```json|```/g, '').trim());
  const str = (v, fb, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : fb);
  const lines = Array.isArray(raw.scriptLines)
    ? raw.scriptLines.filter((l) => typeof l === 'string' && l.trim()).map((l) => l.trim().slice(0, 140)).slice(0, 6)
    : [];
  const queries = [...(Array.isArray(raw.stockQueries) ? raw.stockQueries : []), raw.stockQuery,
    ...(topic.queries || []), topic.query]
    .filter((q) => typeof q === 'string' && q.trim()).map((q) => q.trim().slice(0, 60));
  return { ...base, source, topic: topic.key, language: opts.language, categoryId: '24',
    title: str(raw.title, base.title, 100), description: str(raw.description, base.description, 1200),
    caption: str(raw.caption, base.caption, 400), hashtags: str(raw.hashtags, base.hashtags, 200),
    tags: Array.isArray(raw.tags) && raw.tags.length
      ? raw.tags.filter((x) => typeof x === 'string').slice(0, 12) : base.tags,
    scriptLines: lines.length >= 2 ? lines : base.scriptLines,
    stockQuery: queries[0], stockQueries: [...new Set(queries)].slice(0, 4),
    pinnedComment: str(raw.pinnedComment, base.pinnedComment, 200),
    hook: str(raw.hook, lines[0] || base.hook, 90),
    thumbnailText: str(raw.thumbnailText, base.thumbnailText, 42),
    trendAngle: base.trendAngle };
}
const timeout = (ms) => (AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined);

async function geminiPack(topic, opts) {
  const res = await fetchImpl(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(opts.geminiKey)}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: packPrompt(topic, opts) }] }] }),
      signal: timeout(60000) });
  if (!res.ok) throw new Error(`gemini_${res.status}`);
  const data = await res.json();
  return parsePack(topic, opts, 'gemini', data?.candidates?.[0]?.content?.parts?.[0]?.text || '');
}

/** Claude (Anthropic Messages API) with the user's own connected key. */
async function claudePack(topic, opts) {
  const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': opts.claudeKey, 'anthropic-version': '2023-06-01',
      'Content-Type': 'application/json' },
    body: JSON.stringify({ model: opts.claudeModel || config.keys.claudeModel, max_tokens: 900,
      messages: [{ role: 'user', content: packPrompt(topic, opts) }] }),
    signal: timeout(60000) });
  if (!res.ok) throw new Error(`claude_${res.status}`);
  const data = await res.json();
  const text = (data?.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  return parsePack(topic, opts, 'claude', text);
}

/** OpenAI-compatible chat APIs: Grok (xAI), OpenAI, HuggingFace router.
 * HuggingFace honest note: needs the user's HF token AND credits/PRO —
 * free accounts get no inference credits, and there is no no-key route. */
async function chatPack(topic, opts, { source, url, key, model }) {
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, max_tokens: 900,
      messages: [{ role: 'user', content: packPrompt(topic, opts) }] }),
    signal: timeout(60000) });
  if (!res.ok) throw new Error(`${source}_${res.status}`);
  const data = await res.json();
  return parsePack(topic, opts, source, data?.choices?.[0]?.message?.content || '');
}
const grokPack = (topic, opts) => chatPack(topic, opts, { source: 'grok',
  url: 'https://api.x.ai/v1/chat/completions', key: opts.grokKey,
  model: opts.grokModel || config.keys.grokModel });
const openaiPack = (topic, opts) => chatPack(topic, opts, { source: 'openai',
  url: 'https://api.openai.com/v1/chat/completions', key: opts.openaiKey,
  model: opts.openaiModel || config.keys.openaiModel });
const huggingFacePack = (topic, opts) => chatPack(topic, opts, { source: 'huggingface',
  url: 'https://router.huggingface.co/v1/chat/completions', key: opts.hfToken,
  model: opts.hfModel || config.keys.hfModel });

async function makePack({ topicKey, language = 'hi', long = false, allowedTopics,
  seed, geminiKey, claudeKey, grokKey, openaiKey, hfToken, date } = {}) {
  const topic = TOPICS.find((t) => t.key === topicKey) ||
    topicForDate(date ? new Date(`${date}T12:00:00Z`) : new Date(), allowedTopics, seed);
  const opts = { language, long, seed, date: date ? new Date(`${date}T12:00:00Z`) : new Date(),
    geminiKey: geminiKey || config.keys.gemini,
    claudeKey: claudeKey || config.keys.claude,
    grokKey: grokKey || config.keys.grok,
    openaiKey: openaiKey || config.keys.openai,
    hfToken: hfToken || config.keys.huggingface };
  // Only providers the user really connected (or owner env) are tried;
  // any failure (quota/billing/model) falls through, post never stops.
  const attempts = [
    opts.geminiKey && (() => geminiPack(topic, opts)),
    opts.claudeKey && (() => claudePack(topic, opts)),
    opts.grokKey && (() => grokPack(topic, opts)),
    opts.openaiKey && (() => openaiPack(topic, opts)),
    opts.hfToken && (() => huggingFacePack(topic, opts)),
  ].filter(Boolean);
  for (const attempt of attempts) {
    try { return await attempt(); } catch { /* try next connected AI */ }
  }
  return templatePack(topic, { language, long, seed, date: opts.date });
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

module.exports = { TOPICS, topicForDate, templatePack, makePack, hookFor, trendAngle, claudePack, grokPack, openaiPack, huggingFacePack, replyFor, _setFetch };
