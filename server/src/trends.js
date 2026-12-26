'use strict';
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
    return value;
  } catch { return null; }
}
function _resetLiveCache() { liveCache = { at: 0, value: null }; }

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
  niche, history = [], performance, liveSignals } = {}) {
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
      performanceUsed: !!(opts.performance || (opts.history || [])
        .some((h) => h && typeof h === 'object' && (h.views || h.likes))) },
  };
}

module.exports = { seasonalSignals, seasonalAngle, liveSignalsFromTitles,
  fetchLiveTrendSignals, scoreTopics, pickTopic, _resetLiveCache };
