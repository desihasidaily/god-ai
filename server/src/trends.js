'use strict';
const memory = require('./memory'); // cache cap
const cache = require('./cache'); // optional Upstash shared cache (fail-open)
/**
 * Trend Topic Picker — GOD AI khud topic chunta hai (owner rule
 * 26 Dec 2026), poora original system:
 *
 * Signals (sab jod kar score banta hai, koi ek signal raja nahi):
 *  1. Season + tyohar calendar (India) — sardi, baarish, garmi,
 *     Diwali/Holi/Rakhi/Christmas/naya saal/exam/IPL season windows.
 *  2. Weekday/weekend mood.
 *  3. User ka niche + allowed topics (user ki pasand sabse upar).
 *  4. User ke purane video ka performance — jis topic par views/
 *     likes/comments zyada aaye, use boost; kam try hue topic ko
 *     exploration bonus (bandit style), taaki system seekhta rahe.
 *  5. Repetition penalty — kal wala topic aaj phir nahi.
 *  6. Live trend signal (optional): Google Trends RSS ke sirf
 *     CATEGORY keywords ginay jaate hain (cricket/exam/baarish...),
 *     headline/title kabhi copy, store ya script me use NAHI hota.
 *     Politics/crime/death/celebrity-gossip signals ignore hote hain.
 *     Fetch fail ho toh seasonal+performance se kaam chalta hai.
 *  7. Recent Instagram trend signal (official Hashtag Search API,
 *     connected Creator/Business account se): pichhle 24 ghante ke
 *     recent_media + top_media ke sirf FORMAT/category/engagement-
 *     velocity signals. Caption, audio, creator ya video copy/store
 *     NAHI hota. Meta App Review (Instagram Public Content Access)
 *     pending ho toh honest waiting status, baaki system chalta hai.
 *
 * Har choice ke saath reasons milte hain (kyu ye topic chuna), taaki
 * user ko dikhe system andhere me teer nahi maar raha. Same user +
 * same din = same choice (premake aur daily ek hi topic), alag user
 * = alag choice (seed jitter).
 */

const BASE_WEIGHT = {
  relatable_comedy: 50, quick_hacks: 46, heartwarming: 44,
  satisfying: 42, mini_drama: 45, facts_tech: 47,
};

/** Season/tyohar windows: [mahina-din se, mahina-din tak, label, angle, weights] */
const SEASONS = [
  ['12-20', '12-31', 'Christmas and the end of the year', 'Christmas and winter season',
    { heartwarming: 22, relatable_comedy: 14, satisfying: 10 }],
  ['01-01', '01-10', 'New Year', 'new year, new habits',
    { facts_tech: 18, quick_hacks: 16, heartwarming: 12 }],
  ['01-11', '02-15', 'Winter season', 'winter mornings and hot tea',
    { relatable_comedy: 14, satisfying: 12, heartwarming: 10 }],
  ['02-16', '03-31', 'Exam season', 'exam preparation time',
    { facts_tech: 20, quick_hacks: 14, relatable_comedy: 10 }],
  ['03-01', '03-20', 'Around Holi', 'Holi colours mood',
    { relatable_comedy: 20, satisfying: 16, heartwarming: 10 }],
  ['04-01', '05-31', 'IPL and summer', 'summer and cricket season',
    { relatable_comedy: 16, facts_tech: 12, quick_hacks: 12 }],
  ['06-01', '06-30', 'School reopening time', 'new school session',
    { relatable_comedy: 14, heartwarming: 12, quick_hacks: 10 }],
  ['06-15', '09-15', 'Rainy season', 'rainy season',
    { heartwarming: 16, satisfying: 14, relatable_comedy: 12, quick_hacks: 8 }],
  ['08-01', '08-31', 'Rakhi time', 'Rakhi and brother-sister love',
    { heartwarming: 24, relatable_comedy: 14 }],
  ['09-16', '10-31', 'Festival season', 'festival season',
    { satisfying: 18, heartwarming: 16, relatable_comedy: 12 }],
  ['10-15', '11-15', 'Around Diwali', 'Diwali preparation time',
    { satisfying: 22, heartwarming: 18, quick_hacks: 12 }],
  ['11-16', '12-19', 'Weddings and winter', 'wedding season',
    { relatable_comedy: 16, mini_drama: 14, heartwarming: 10 }],
];

function md(date) {
  return `${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}
function inWindow(day, from, to) {
  return from <= to ? (day >= from && day <= to) : (day >= from || day <= to);
}
function seasonalSignals(date = new Date()) {
  const day = md(date);
  return SEASONS.filter(([from, to]) => inWindow(day, from, to))
    .map(([, , label, angle, weights]) => ({ label, angle, weights }));
}
function seasonalAngle(date = new Date()) {
  const sig = seasonalSignals(date);
  if (sig.length) return sig[0].angle;
  const dow = date.getUTCDay();
  return dow === 0 || dow === 6 ? 'weekend mood' : 'busy daily life';
}

/** Live signal keyword map: sirf category ginna hai, headline nahi. */
const LIVE_CATEGORIES = [
  ['cricket_sport', /cricket|ipl|match|wicket|century|football|kabaddi/i,
    { relatable_comedy: 14, mini_drama: 10 }],
  ['exam_study', /exam|result|board|upsc|ssc|neet|jee|admit card|school|college/i,
    { facts_tech: 16, quick_hacks: 10 }],
  ['weather', /rain|baarish|monsoon|heatwave|garmi|sardi|cold wave|flood/i,
    { heartwarming: 12, quick_hacks: 10, satisfying: 8 }],
  ['festival', /diwali|holi|eid|christmas|rakhi|navratri|dussehra|chhath|janmashtami/i,
    { satisfying: 16, heartwarming: 14 }],
  ['tech_phone', /iphone|android|whatsapp|instagram|youtube|ai\b|chatgpt|smartphone|5g|app/i,
    { facts_tech: 18, relatable_comedy: 8 }],
  ['food_kitchen', /recipe|khana|food|chai|biryani|street food/i,
    { quick_hacks: 16, satisfying: 10 }],
  ['money_job', /job|sarkari|vacancy|salary|bank|upi|petrol|price/i,
    { facts_tech: 14, quick_hacks: 10 }],
  ['movie_music', /movie|film|song|gaana|trailer|ott|web series/i,
    { mini_drama: 14, relatable_comedy: 10 }],
];
const LIVE_BLOCK = /murder|death|died|killed|rape|suicide|terror|war|election|minister|politic|scam|arrest|accident|crash|divorce|controversy/i;

/** Titles se sirf category counts — title output me kabhi nahi aata. */
function liveSignalsFromTitles(titles) {
  const weights = {}; const categories = []; let ignored = 0;
  for (const raw of titles || []) {
    const title = String(raw || '');
    if (!title || LIVE_BLOCK.test(title)) { ignored++; continue; }
    for (const [name, re, w] of LIVE_CATEGORIES) {
      if (re.test(title)) {
        if (!categories.includes(name)) categories.push(name);
        for (const [k, v] of Object.entries(w)) {
          weights[k] = Math.min(24, (weights[k] || 0) + v / 2);
        }
      }
    }
  }
  return { weights, categories, ignored, titlesSeen: (titles || []).length };
}

let liveCache = { at: 0, value: null };
/** Google Trends RSS (India) se category signal; 6 ghante cache,
 * fail ho toh null — system seasonal/performance par chalega. */
async function fetchLiveTrendSignals({ fetchImpl = fetch, geo = 'IN',
  timeoutMs = 4000, now = Date.now() } = {}) {
  if (liveCache.value && now - liveCache.at < 6 * 3600 * 1000) return liveCache.value;
  // Shared cache: another free server (Render/Cloady/Lightning) may have
  // fetched this in the last 6h. Unconfigured/failing Upstash = null here
  // and the normal RSS fetch below runs. Never blocks the post.
  const shared = await cache.getJSON(`god:trends:live:${geo}`).catch(() => null);
  if (shared && shared.weights) { liveCache = { at: now, value: shared }; return shared; }
  try {
    const res = await fetchImpl(
      `https://trends.google.com/trending/rss?geo=${encodeURIComponent(geo)}`,
      { signal: AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined,
        headers: { 'User-Agent': 'GOD-AI/1.0 (trend category signal)' } });
    if (!res.ok) return null;
    const xml = await res.text();
    const titles = [...xml.matchAll(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/g)]
      .map((m) => m[1].trim()).slice(1, 31); // pehla title channel ka hota hai
    if (!titles.length) return null;
    const value = { ...liveSignalsFromTitles(titles), source: 'google_trends_rss_categories' };
    liveCache = { at: now, value };
    cache.setJSON(`god:trends:live:${geo}`, value, 6 * 3600).catch(() => {});
    return value;
  } catch { return null; }
}
function _resetLiveCache() { liveCache = { at: 0, value: null }; }


/* ---------------- Recent Instagram trend check ----------------
 * Official Instagram Graph API Hashtag Search only — scraping nahi.
 * recent_media = pichhle 24 ghante, top_media = popular. Ek check me
 * max 4 hashtag seeds (Meta limit: 30 unique hashtags / rolling 7 din
 * per professional account), 6 ghante cache, taaki quota bache.
 * Output me caption/permalink/username/audio kabhi nahi — sirf format,
 * category aur engagement-velocity ka aggregate signal. */
const INSTAGRAM_FORMATS = [
  ['tutorial_howto', /tutorial|how to|kaise|step by step|guide|seekho|trick|tips/i,
    { facts_tech: 16, quick_hacks: 14 }, 'Start with a clear how-to hook and show the result first'],
  ['ai_animation', /\bai\b|animation|animated|cartoon|anime|3d|motion graphics/i,
    { satisfying: 16, mini_drama: 10, heartwarming: 8 }, 'Use original AI/code animation with a strong first frame'],
  ['blocky_game_animation', /minecraft|blocky|voxel|game animation|gaming/i,
    { satisfying: 14, mini_drama: 10, relatable_comedy: 8 }, 'Blocky game-style original animation is getting attention'],
  ['song_music', /song|music|gaana|lyrics|singing|cover|audio/i,
    { heartwarming: 14, satisfying: 12, mini_drama: 8 }, 'Music-led short story with captions on the beat'],
  ['comedy_pov', /comedy|funny|pov|meme|hasi|joke/i,
    { relatable_comedy: 18, mini_drama: 6 }, 'Relatable POV comedy with the punchline early'],
  ['emotional_story', /emotional|heart|dil|love|maa|papa|family|story|kahani/i,
    { heartwarming: 18, mini_drama: 12 }, 'Short emotional story with a hopeful ending'],
  ['devotional', /bhakti|devotional|mandir|shiv|krishna|ram|hanuman|mahadev|aarti/i,
    { heartwarming: 16, satisfying: 12 }, 'Calm devotional visual with a clear blessing line'],
  ['facts', /fact|facts|did you know|kya aapko pata|gyan|information/i,
    { facts_tech: 18, quick_hacks: 8 }, 'One surprising fact, explained simply'],
  ['transformation', /before|after|transformation|makeover|glow up|change/i,
    { satisfying: 16, quick_hacks: 10 }, 'Before-to-after change shown in the first seconds'],
  ['challenge', /challenge|try this|wait for end|end tak|guess/i,
    { mini_drama: 14, relatable_comedy: 10 }, 'Curiosity hook with a payoff at the end'],
  ['food', /recipe|food|khana|chai|biryani|street food|kitchen/i,
    { quick_hacks: 16, satisfying: 10 }, 'Food close-up first, simple steps after'],
];
const INSTAGRAM_SEED_RULES = [
  [/minecraft|game|gaming|animation|anime|cartoon|\bai\b/i,
    ['aianimation', 'animationreels', 'minecraftreels', 'trendingreels']],
  [/comedy|funny|hasi|meme/i, ['comedyreels', 'funnyreelsindia', 'hindireels', 'trendingreels']],
  [/bhakti|devotional|mandir|shiv|krishna|ram/i, ['bhaktireels', 'devotionalreels', 'hindireels', 'trendingreels']],
  [/story|kahani|emotional|dil|love/i, ['emotionalreels', 'hindistoryreels', 'hearttouchingreels', 'trendingreels']],
  [/tech|fact|phone|study|exam/i, ['techreels', 'factsreels', 'hindireels', 'trendingreels']],
  [/recipe|food|khana|kitchen/i, ['foodreelsindia', 'recipereels', 'hindireels', 'trendingreels']],
];
function cleanHashtag(tag) {
  return String(tag || '').replace(/^#+/, '').trim().toLowerCase()
    .replace(/[^\p{L}\p{N}_]/gu, '').slice(0, 50);
}
function instagramHashtagSeeds({ niche = '', hashtags } = {}) {
  const asked = (Array.isArray(hashtags) ? hashtags : String(hashtags || '').split(','))
    .map(cleanHashtag).filter(Boolean);
  let seeds = asked;
  if (!seeds.length) {
    const rule = INSTAGRAM_SEED_RULES.find(([re]) => re.test(String(niche || '')));
    seeds = rule ? rule[1] : ['trendingreels', 'viralreels', 'hindireels', 'reelsindia'];
  }
  return [...new Set(seeds)].slice(0, 4);
}
function instagramSignalsFromMedia(media, { now = Date.now(), hashtagSeeds = [] } = {}) {
  const weights = {}; const categories = new Set(); const formatScore = {};
  const seen = new Set(); let ignored = 0; let videos = 0; let recent24h = 0;
  for (const item of media || []) {
    if (!item || (item.id && seen.has(item.id))) continue;
    if (item.id) seen.add(item.id);
    const caption = String(item.caption || '');
    if (LIVE_BLOCK.test(caption)) { ignored++; continue; }
    const ts = Date.parse(item.timestamp || '');
    const ageHours = Number.isFinite(ts) ? Math.max(0, (now - ts) / 3600000) : 72;
    if (ageHours <= 24) recent24h++;
    if (/video/i.test(String(item.media_type || ''))) videos++;
    const engagement = (Number(item.like_count) || 0) + 8 * (Number(item.comments_count) || 0);
    // Velocity: naya + zyada engagement = strong recent trend. Log scale
    // taaki ek mega-viral reel poora signal kabza na kar le.
    const velocity = Math.log10(1 + engagement / (ageHours + 2));
    const strength = 0.35 + Math.min(1.65, velocity) + (ageHours <= 24 ? 0.35 : 0);
    const text = `${caption} ${(caption.match(/#[\p{L}\p{N}_]+/gu) || []).join(' ')}`;
    for (const [name, re, w] of LIVE_CATEGORIES) {
      if (re.test(text)) {
        categories.add(name);
        for (const [k, v] of Object.entries(w)) {
          weights[k] = Math.min(24, (weights[k] || 0) + (v / 4) * strength);
        }
      }
    }
    for (const [name, re, w, advice] of INSTAGRAM_FORMATS) {
      if (re.test(text)) {
        const cur = formatScore[name] || (formatScore[name] = { format: name, score: 0, count: 0, advice });
        cur.score += strength; cur.count++;
        for (const [k, v] of Object.entries(w)) {
          weights[k] = Math.min(24, (weights[k] || 0) + (v / 5) * strength);
        }
      }
    }
  }
  const formats = Object.values(formatScore)
    .map((f) => ({ ...f, score: Math.round(f.score * 10) / 10 }))
    .sort((a, b) => b.score - a.score).slice(0, 5);
  return {
    status: seen.size ? 'checked' : 'no_recent_media_found',
    source: 'instagram_hashtag_search_recent_and_top_media',
    checkedAt: new Date(now).toISOString(),
    hashtagSeeds, mediaSeen: seen.size, videosSeen: videos, recent24h,
    ignored, categories: [...categories], formats,
    recommendations: formats.slice(0, 3).map((f) => f.advice),
    weights: Object.fromEntries(Object.entries(weights)
      .map(([k, v]) => [k, Math.round(v * 10) / 10])),
    copyPolicy: 'format_and_category_only_no_caption_audio_creator_or_video_copy',
  };
}
const instagramCache = new Map();
async function graphJson(fetchImpl, url, timeoutMs) {
  const res = await fetchImpl(url, {
    signal: AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined,
    headers: { 'User-Agent': 'GOD-AI/1.0 (Instagram trend category signal)' } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const err = new Error('instagram_graph_error');
    err.code = data.error?.code || res.status;
    err.subcode = data.error?.error_subcode || null;
    throw err;
  }
  return data;
}
/** Connected IG professional account se recent trend check. Token caller
 * deta hai (encrypted store se); yahan kabhi return/log nahi hota. */
async function fetchInstagramTrendSignals({ igUserId, accessToken, niche = '',
  hashtags, fetchImpl = fetch, timeoutMs = 6000, now = Date.now(),
  graphVersion = 'v21.0' } = {}) {
  const hashtagSeeds = instagramHashtagSeeds({ niche, hashtags });
  if (!igUserId || !accessToken) {
    return { status: 'waiting_connected_instagram', source: 'instagram_hashtag_search',
      hashtagSeeds, mediaSeen: 0, categories: [], formats: [], weights: {},
      note: 'Connect a Creator/Business Instagram account first. Meta App Review for Instagram Public Content Access is also required.' };
  }
  const cacheKey = `${igUserId}|${hashtagSeeds.join(',')}`;
  const cached = instagramCache.get(cacheKey);
  if (cached && now - cached.at < 6 * 3600 * 1000) return cached.value;
  const media = []; const failedSeeds = [];
  for (const seed of hashtagSeeds) {
    try {
      const found = await graphJson(fetchImpl,
        `https://graph.facebook.com/${graphVersion}/ig_hashtag_search?` +
        new URLSearchParams({ user_id: igUserId, q: seed, access_token: accessToken }), timeoutMs);
      const hashtagId = found.data?.[0]?.id;
      if (!hashtagId) { failedSeeds.push(seed); continue; }
      for (const edge of ['recent_media', 'top_media']) {
        const data = await graphJson(fetchImpl,
          `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(hashtagId)}/${edge}?` +
          new URLSearchParams({ user_id: igUserId,
            fields: 'id,caption,media_type,permalink,timestamp,like_count,comments_count',
            limit: edge === 'recent_media' ? '50' : '25', access_token: accessToken }), timeoutMs);
        media.push(...(data.data || []));
      }
    } catch (err) {
      failedSeeds.push(seed);
      if (!media.length && [10, 190, 200, 613].includes(Number(err.code))) {
        return { status: 'waiting_meta_permission_or_app_review',
          source: 'instagram_hashtag_search', hashtagSeeds, failedSeeds,
          mediaSeen: 0, categories: [], formats: [], weights: {},
          graphErrorCode: Number(err.code) || null,
          note: 'Instagram is connected, but Meta has not approved Instagram Public Content Access / instagram_basic for this app yet, or the token needs reconnect.' };
      }
    }
  }
  const value = { ...instagramSignalsFromMedia(media, { now, hashtagSeeds }),
    failedSeeds };
  if (value.mediaSeen) {
    instagramCache.set(cacheKey, { at: now, value });
    memory.pruneMap(instagramCache, { max: 100,
      ttlMs: 6 * 3600 * 1000, now, timeOf: (v) => v && v.at });
  }
  return value;
}
function instagramTrendStatus() {
  return { engine: 'instagram_recent_trend_check', ok: true,
    source: 'official_instagram_hashtag_search_api',
    checks: ['recent_media_last_24_hours', 'top_media', 'format', 'category', 'engagement_velocity'],
    maxHashtagsPerCheck: 4, cacheHours: 6,
    requires: 'connected Creator/Business Instagram + Meta Instagram Public Content Access approval',
    copyPolicy: 'format_and_category_only_no_caption_audio_creator_or_video_copy' };
}
function _resetInstagramCache() { instagramCache.clear(); }

const NICHE_MAP = [
  [/comedy|funny|hasi|meme/i, 'relatable_comedy'],
  [/hack|diy|kitchen|recipe|khana|tips/i, 'quick_hacks'],
  [/story|kahani|emotional|dil|kind/i, 'heartwarming'],
  [/satisfying|art|paint|craft|asmr|rangoli/i, 'satisfying'],
  [/drama|cliffhanger|suspense/i, 'mini_drama'],
  [/tech|fact|phone|gadget|study|exam/i, 'facts_tech'],
];

function hashStr(s) {
  let h = 2166136261;
  for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967295;
}

/** Performance normalize: {key:{views,likes,comments,videos}} ya
 * history array [{topic,views,likes,comments}] dono chalega. */
function performanceByTopic(performance, history) {
  const out = {};
  const add = (key, views, likes, comments) => {
    if (!key) return;
    const cur = out[key] || (out[key] = { videos: 0, engagement: 0 });
    cur.videos++;
    cur.engagement += (Number(views) || 0) + 8 * (Number(likes) || 0) +
      15 * (Number(comments) || 0);
  };
  if (performance && typeof performance === 'object') {
    for (const [key, v] of Object.entries(performance)) {
      const n = Math.max(1, Number(v.videos) || 1);
      for (let i = 0; i < n; i++) {
        add(key, (Number(v.views) || 0) / n, (Number(v.likes) || 0) / n,
          (Number(v.comments) || 0) / n);
      }
    }
  }
  for (const h of history || []) {
    if (h && typeof h === 'object') add(h.topic || h.topicKey, h.views, h.likes, h.comments);
  }
  return out;
}

/**
 * Topic score karo. topics = TOPICS array (content.js se).
 * history = recent topic keys (sabse recent pehle) ya objects.
 */
function scoreTopics({ topics, date = new Date(), seed = '', allowedTopics,
  niche, history = [], performance, liveSignals, instagramSignals } = {}) {
  const list = (allowedTopics && allowedTopics.length
    ? topics.filter((t) => allowedTopics.includes(t.key)) : topics);
  const use = list.length ? list : topics;
  const seasons = seasonalSignals(date);
  const dow = date.getUTCDay();
  const weekend = dow === 0 || dow === 6;
  const recentKeys = (history || []).map((h) =>
    typeof h === 'string' ? h : (h && (h.topic || h.topicKey))).filter(Boolean);
  const perf = performanceByTopic(performance, history);
  const maxAvg = Math.max(1, ...Object.values(perf)
    .map((p) => p.engagement / Math.max(1, p.videos)));
  const dayKey = date.toISOString().slice(0, 10);

  const ranked = use.map((topic) => {
    let score = BASE_WEIGHT[topic.key] || 40;
    const reasons = [];
    for (const sig of seasons) {
      const w = sig.weights[topic.key] || 0;
      if (w) { score += w; reasons.push(`${sig.label} is going on (+${w})`); }
    }
    if (weekend && ['relatable_comedy', 'heartwarming', 'satisfying'].includes(topic.key)) {
      score += 8; reasons.push('Weekend mood (+8)');
    }
    if (!weekend && ['facts_tech', 'quick_hacks'].includes(topic.key)) {
      score += 6; reasons.push('Weekday useful content (+6)');
    }
    if (niche) {
      for (const [re, key] of NICHE_MAP) {
        if (key === topic.key && re.test(String(niche))) {
          score += 26; reasons.push('Matches your niche (+26)');
        }
      }
    }
    if (liveSignals && liveSignals.weights && liveSignals.weights[topic.key]) {
      const w = Math.round(liveSignals.weights[topic.key]);
      score += w; reasons.push(`Matches today\'s trend signal (+${w})`);
    }
    if (instagramSignals && instagramSignals.weights &&
        instagramSignals.weights[topic.key]) {
      const w = Math.round(instagramSignals.weights[topic.key]);
      if (w) {
        score += w;
        const fmt = instagramSignals.formats?.[0]?.format?.replaceAll('_', ' ');
        reasons.push(`Recent Instagram Reels trend${fmt ? ` (${fmt})` : ''} (+${w})`);
      }
    }
    const p = perf[topic.key];
    if (p && p.videos > 0) {
      const avg = p.engagement / p.videos;
      const boost = Math.round(26 * Math.log10(1 + avg) / Math.log10(1 + maxAvg));
      if (boost > 0) {
        score += boost;
        reasons.push(`Your past ${topic.label} videos did well (+${boost})`);
      }
      const explore = Math.round(9 / (1 + p.videos));
      score += explore;
      if (explore >= 3) reasons.push(`Tried less often, worth testing (+${explore})`);
    } else {
      score += 9; reasons.push('Not tried yet, a new test (+9)');
    }
    if (use.length > 1) {
      const idx = recentKeys.indexOf(topic.key);
      if (idx === 0) { score -= 30; reasons.push('Same topic yesterday, no repeat (-30)'); }
      else if (idx === 1) { score -= 14; reasons.push('Same topic the day before yesterday (-14)'); }
      else if (idx === 2) { score -= 7; reasons.push('Done recently (-7)'); }
    }
    // Seed jitter: alag user = alag choice, same user+din = same choice.
    score += hashStr(`${seed}|${dayKey}|${topic.key}`) * 6;
    return { key: topic.key, label: topic.label,
      score: Math.round(score * 10) / 10, reasons };
  }).sort((a, b) => b.score - a.score);

  return { ranked, seasons: seasons.map((s) => s.label), weekend };
}

/** Aaj ka topic chuno — angle + reasons ke saath. */
function pickTopic(opts = {}) {
  const { ranked, seasons, weekend } = scoreTopics(opts);
  const best = ranked[0];
  const second = ranked[1];
  const gap = second ? best.score - second.score : best.score;
  return {
    topicKey: best.key, label: best.label, score: best.score,
    angle: seasonalAngle(opts.date || new Date()),
    reasons: best.reasons.length ? best.reasons : ['Evergreen topic, works every day'],
    confidence: gap >= 14 ? 'high' : gap >= 6 ? 'medium' : 'explore',
    ranked,
    signals: { seasons, weekend,
      live: !!(opts.liveSignals && opts.liveSignals.categories &&
        opts.liveSignals.categories.length),
      liveCategories: (opts.liveSignals && opts.liveSignals.categories) || [],
      instagram: opts.instagramSignals ? {
        status: opts.instagramSignals.status || 'unknown',
        checked: opts.instagramSignals.status === 'checked',
        mediaSeen: opts.instagramSignals.mediaSeen || 0,
        recent24h: opts.instagramSignals.recent24h || 0,
        categories: opts.instagramSignals.categories || [],
        formats: (opts.instagramSignals.formats || []).map((f) => f.format),
        recommendations: opts.instagramSignals.recommendations || [],
      } : { status: 'not_checked', checked: false, mediaSeen: 0,
        categories: [], formats: [], recommendations: [] },
      performanceUsed: !!(opts.performance || (opts.history || [])
        .some((h) => h && typeof h === 'object' && (h.views || h.likes))) },
  };
}

module.exports = { seasonalSignals, seasonalAngle, liveSignalsFromTitles,
  fetchLiveTrendSignals, instagramHashtagSeeds, instagramSignalsFromMedia,
  fetchInstagramTrendSignals, instagramTrendStatus, scoreTopics, pickTopic,
  _resetLiveCache, _resetInstagramCache };
