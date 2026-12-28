'use strict';
/**
 * GOD AI Content Agent — full automatic daily loop (owner order
 * 28 Dec 2026, reel se sirf IDEA liya, sab code/wording original):
 *
 *   1. RESEARCH   — outlier dhundo: jis video ke views channel ke
 *                   normal (median) se bahut zyada (default 3x+).
 *                   Sirf ASLI numbers par — data na ho toh honest
 *                   "no_real_data_yet", fake views kabhi nahi.
 *                   Dusre creator ka title/caption/script copy ya
 *                   store NAHI hota; sirf format/category signal.
 *   2. HOOK BANK  — apne jeete hue hooks ke PATTERN (sawaal / number /
 *                   manaahi / curiosity) bank me; dusro ka text nahi.
 *   3. STRATEGY   — content map: kaun sa topic kitni baar try hua,
 *                   kya jeeta, kya seekha (lesson). Aaj ka topic
 *                   map + trends.pickTopic mil kar chunte hain,
 *                   kal wala repeat nahi.
 *   4. SCRIPT     — content.makePack (existing) hook-bank pattern se.
 *   5. FACT CHECK — bina source ke dawa (%, guarantee, ilaaj, paisa)
 *                   pakdo; line sudharo ya hatao, jhootha dawa
 *                   video me kabhi nahi jayega.
 *   6. STYLE      — user ka fixed brand style hi chalega (brand.js);
 *                   brand na ho toh topic ke hisaab se approved style.
 *   7. FRAME CHECK— editor QC + verify visual ka result; kharab frame
 *                   (black/freeze) ho toh remake hint. Vision ka
 *                   jhootha dawa nahi — jo measure hua wahi bolte hain.
 *   8. COVER+CAPTION — chhota thumbnail text (<=5 shabd) + caption.
 *   9. SCHEDULE   — postTime (default 18:30 IST) par schedule plan;
 *                   asal upload existing Distributor/premake karta hai.
 *  10. REPLY      — comment sweep existing Distributor job se.
 *  11. ANALYTICS  — 3 din baad asli views/shares/saves/follows dekho:
 *                   hit (median se 2x+) toh 3 naye hook ke saath
 *                   remake plan, flop toh lesson content map me —
 *                   kal ka video aaj se zyada samajhdar.
 *
 * Ye module pure/planning hai (halka, 512MB safe): render/upload
 * existing Maker/Distributor lanes hi karte hain, ek-ek karke.
 * Loop state (hookBank/contentMap/lessons/pendingAnalytics) user ke
 * schedule record me save hota hai (handlers.js), taaki server
 * restart ke baad bhi seekhna na ruke.
 */
const trends = require('./trends');

const LOOP_STAGES = ['research', 'hook_bank', 'strategy', 'script',
  'fact_check', 'style', 'frame_check', 'cover_caption', 'schedule',
  'reply', 'analytics_3day'];
const OUTLIER_MULTIPLIER = 3;   // normal se 3x views = outlier
const HIT_MULTIPLIER = 2;       // 3-din baad median se 2x = hit
const ANALYTICS_AFTER_DAYS = 3;

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const median = (xs) => {
  const s = [...xs].filter((x) => x > 0).sort((a, b) => a - b);
  if (!s.length) return 0;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const viewsOf = (h) => num(h && (h.views ?? h.viewCount));
const engagementOf = (h) => viewsOf(h) + num(h && h.likes) * 5 +
  num(h && h.comments) * 10 + num(h && h.shares) * 15 + num(h && h.saves) * 12;

/* ---------------- 1. RESEARCH: outlier (asli numbers hi) ---------------- */
/**
 * history = apne purane video [{topic, views, likes, comments, hook,
 * date}]. publicSignals = optional [{format/category, views}] —
 * dusre creator ka text kabhi pass/store mat karo, sirf format.
 */
function researchOutliers({ history = [], publicSignals = [],
  multiplier = OUTLIER_MULTIPLIER } = {}) {
  const own = (history || []).filter((h) => viewsOf(h) > 0);
  const med = median(own.map(viewsOf));
  const outliers = own
    .filter((h) => med > 0 && viewsOf(h) >= med * multiplier)
    .map((h) => ({ topic: h.topic || h.topicKey || null,
      views: viewsOf(h), multiple: med ? +(viewsOf(h) / med).toFixed(1) : null,
      hookPattern: hookPattern(h.hook || h.title || ''),
      source: 'own_channel' }))
    .sort((a, b) => b.views - a.views).slice(0, 5);
  const pub = (publicSignals || []).filter((s) => viewsOf(s) > 0);
  const pubMed = median(pub.map(viewsOf));
  const publicOutliers = pub
    .filter((s) => pubMed > 0 && viewsOf(s) >= pubMed * multiplier)
    .map((s) => ({ format: s.format || s.category || 'unknown',
      multiple: +(viewsOf(s) / pubMed).toFixed(1), source: 'public_format_signal' }))
    .slice(0, 5);
  const hasData = own.length >= 3 || pub.length >= 3;
  return { stage: 'research',
    status: hasData ? 'checked' : 'no_real_data_yet',
    honest: hasData
      ? 'Outliers sirf asli views par gine gaye'
      : 'Abhi asli views ka data kam hai — outlier ka jhootha dawa nahi, seasonal+trend se topic chalega',
    ownVideosSeen: own.length, ownMedianViews: med || null,
    outliers, publicOutliers,
    winningTopics: [...new Set(outliers.map((o) => o.topic).filter(Boolean))],
    winningFormats: [...new Set(publicOutliers.map((o) => o.format))] };
}

/* ---------------- 2. HOOK BANK: pattern, copy nahi ---------------- */
function hookPattern(text) {
  const t = String(text || '').trim();
  if (!t) return 'plain';
  if (/\b\d+\b/.test(t) && /\?/.test(t)) return 'number_question';
  if (/\b\d+\b/.test(t)) return 'number_list';
  if (/(mat karo|band karo|galti|kabhi nahi|don't|stop|never)/i.test(t)) return 'warning';
  if (/(kyu|kyon|kaise|why|how)\b/i.test(t) && /\?/.test(t)) return 'why_question';
  if (/\?/.test(t)) return 'question';
  if (/(ruko|wait|last|aakhri|phir jo|gayab|secret|raaz)/i.test(t)) return 'curiosity';
  if (/!/.test(t)) return 'exclaim';
  return 'plain';
}
/** Bank update: apne hook + uska pattern + jeeta ya nahi. Cap 40. */
function updateHookBank(bank = [], { hook, topic, views = 0, medianViews = 0 } = {}) {
  const text = String(hook || '').trim().slice(0, 120);
  if (!text) return [...(bank || [])].slice(-40);
  const entry = { hook: text, pattern: hookPattern(text),
    topic: topic || null, views: num(views),
    won: medianViews > 0 ? num(views) >= medianViews * HIT_MULTIPLIER : null };
  const rest = (bank || []).filter((b) => b && b.hook !== text);
  return [...rest, entry].slice(-40);
}
function bestHookPattern(bank = [], history = []) {
  const score = {};
  for (const b of bank || []) {
    if (!b || !b.pattern) continue;
    score[b.pattern] = (score[b.pattern] || 0) +
      (b.won === true ? 3 : b.won === false ? -1 : 1);
  }
  const med = median((history || []).map(viewsOf));
  for (const h of history || []) {
    if (!h || !(h.hook || h.title) || viewsOf(h) <= 0) continue;
    const p = hookPattern(h.hook || h.title);
    score[p] = (score[p] || 0) + (med > 0 && viewsOf(h) >= med * HIT_MULTIPLIER ? 3 : 0);
  }
  const ranked = Object.entries(score).sort((a, b) => b[1] - a[1]);
  return ranked.length
    ? { pattern: ranked[0][0], score: ranked[0][1], source: 'hook_bank' }
    : { pattern: 'why_question', score: 0, source: 'default_start' };
}

/* ---------------- 3. STRATEGY: content map ---------------- */
function buildContentMap({ history = [], lessons = [], topics = [] } = {}) {
  const map = {};
  const ensure = (k) => (map[k] = map[k] || { topic: k, tried: 0,
    totalViews: 0, bestViews: 0, wins: 0, lessons: [] });
  for (const t of topics || []) ensure(t.key || t);
  const med = median((history || []).map(viewsOf));
  for (const h of history || []) {
    const k = h && (h.topic || h.topicKey);
    if (!k) continue;
    const e = ensure(k);
    e.tried += 1; e.totalViews += viewsOf(h);
    e.bestViews = Math.max(e.bestViews, viewsOf(h));
    if (med > 0 && viewsOf(h) >= med * HIT_MULTIPLIER) e.wins += 1;
    e.lastDate = h.date || e.lastDate || null;
  }
  for (const l of lessons || []) {
    if (l && l.topic) ensure(l.topic).lessons.push(String(l.lesson || '').slice(0, 160));
  }
  for (const e of Object.values(map)) {
    e.avgViews = e.tried ? Math.round(e.totalViews / e.tried) : 0;
    e.lessons = e.lessons.slice(-3);
  }
  return map;
}
/** Aaj ka topic: trends score + content-map seekh + outlier boost,
 * kal wala repeat nahi. topics = content.TOPICS jaisi list. */
function strategyPick({ topics = [], date = new Date(), seed = '',
  allowedTopics, niche, history = [], lessons = [], research = null,
  liveSignals = null, instagramSignals = null, yesterdayTopic = null } = {}) {
  const pick = trends.pickTopic({ topics, date, seed, allowedTopics,
    niche, history, liveSignals, instagramSignals });
  const map = buildContentMap({ history, lessons, topics });
  const ranked = (pick.ranked || []).map((r) => {
    let score = r.score; const reasons = [...(r.reasons || [])];
    const e = map[r.key];
    if (e && e.wins > 0) { score += e.wins * 6; reasons.push(`Content map: pehle ${e.wins} baar jeeta (+${e.wins * 6})`); }
    if (e && e.tried === 0) { score += 5; reasons.push('Content map: abhi try nahi hua, naya test (+5)'); }
    if (e && e.lessons.length) reasons.push(`Seekha: ${e.lessons[e.lessons.length - 1]}`);
    if (research && (research.winningTopics || []).includes(r.key)) {
      score += 12; reasons.push('Outlier research: ye topic normal se bahut zyada chala (+12)');
    }
    if (yesterdayTopic && r.key === yesterdayTopic) {
      score -= 30; reasons.push('Kal wala topic aaj repeat nahi (-30)');
    }
    return { ...r, score, reasons };
  }).sort((a, b) => b.score - a.score);
  const best = ranked[0] || { key: pick.topicKey, score: pick.score, reasons: pick.reasons };
  return { stage: 'strategy', topicKey: best.key, score: best.score,
    reasons: best.reasons, angle: pick.angle, confidence: pick.confidence,
    ranked: ranked.slice(0, 4).map((r) => ({ topic: r.key, score: r.score })),
    contentMap: map };
}

/* ---------------- 5. FACT CHECK ---------------- */
const CLAIM_RULES = [
  [/100\s?%|guarantee|pakka (viral|paisa|result)|viral hoga/i, 'guarantee_claim'],
  [/\b\d+\s?(lakh|crore|hazaar|thousand|million)\b.*(views|paisa|rupee|₹|\$)/i, 'money_views_claim'],
  [/(ilaaj|theek ho jayega|cure|bimari khatam|dawa band)/i, 'medical_claim'],
  [/(sabse best|no\.?\s?1|world'?s best|number one)/i, 'superlative_claim'],
  [/\b\d+(\.\d+)?\s?%/, 'percent_without_source'],
];
function factCheck(lines = [], { sources = [] } = {}) {
  const flagged = []; const cleanLines = [];
  (lines || []).forEach((line, i) => {
    const text = String(line || '');
    const hit = CLAIM_RULES.find(([re]) => re.test(text));
    const hasSource = (sources || []).some((s) => s && text.includes(String(s)));
    if (hit && !hasSource) {
      flagged.push({ line: i, claim: hit[1], text: text.slice(0, 140),
        action: 'rewrite_or_remove' });
      // Dawa hata kar line ka sach wala hissa rakho; khaali ho toh line gayi.
      const softened = text
        .replace(/100\s?%/gi, '').replace(/guarantee[ds]?/gi, '')
        .replace(/pakka (viral|paisa|result)/gi, 'koshish')
        .replace(/viral hoga/gi, 'achha chal sakta hai')
        .replace(/\s{2,}/g, ' ').trim();
      if (softened && softened.length >= 8 &&
          !CLAIM_RULES.some(([re]) => re.test(softened))) cleanLines.push(softened);
    } else if (text.trim()) cleanLines.push(text);
  });
  return { stage: 'fact_check', pass: flagged.length === 0,
    flagged, cleanLines,
    note: flagged.length
      ? 'Bina source ke dawa sudhara/hataya gaya — jhootha dawa video me nahi jayega'
      : 'Koi bina-source dawa nahi mila' };
}

/* ---------------- 6. STYLE ---------------- */
const TOPIC_STYLE = { heartwarming: 'emotional', mini_drama: 'emotional',
  relatable_comedy: 'fresh', satisfying: 'fresh', quick_hacks: 'fresh',
  facts_tech: 'fresh' };
function pickStyle({ brand = null, topic = null, requested = null } = {}) {
  // Fixed brand style sabse upar (owner rule) — loop use badalta nahi.
  if (brand && brand.style3dId) {
    return { stage: 'style', style: brand.style3dId, source: 'fixed_brand_style',
      locked: true, note: 'User ka fixed brand style hi chalega, loop badlega nahi' };
  }
  if (requested) return { stage: 'style', style: requested, source: 'user_requested', locked: false };
  return { stage: 'style', style: TOPIC_STYLE[topic] || 'fresh',
    source: 'topic_default_approved', locked: false,
    note: 'Fresh/Emotional approved style; 3D/longform quality proof ke bina nahi' };
}

/* ---------------- 7. FRAME CHECK ---------------- */
function frameCheck({ video = null, qc = null, verify = null } = {}) {
  const issues = [];
  const q = qc || (video && video.editorQc) || null;
  if (q && Array.isArray(q.issues)) {
    for (const i of q.issues) {
      const code = String(i.code || i || '');
      if (/black|freeze|blank|still/i.test(code)) issues.push({ code, action: 'redraw_or_remake_scene' });
    }
  }
  const visual = verify && Array.isArray(verify.agents)
    ? verify.agents.find((a) => /visual/i.test(a.id || a.name || '')) : null;
  if (visual && visual.pass === false) {
    issues.push({ code: 'visual_verify_failed', action: 'remake_weak_scenes',
      detail: (visual.issues || []).slice(0, 3) });
  }
  const measured = !!(q || visual);
  return { stage: 'frame_check', measured,
    pass: measured ? issues.length === 0 : null, issues,
    honest: measured
      ? 'Frame check editor QC/verify ke measured result par hai'
      : 'Render ke baad frame check hoga — abhi vision ka dawa nahi' };
}

/* ---------------- 8. COVER + CAPTION ---------------- */
function coverCaption({ pack = {}, hookPattern: pattern = null } = {}) {
  const hook = String(pack.hook || pack.title || '').trim();
  const words = hook.replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean);
  const thumbnailText = String(pack.thumbnailText || words.slice(0, 5).join(' '))
    .split(/\s+/).slice(0, 5).join(' ');
  const tags = [...new Set((pack.tags || []).map((t) =>
    '#' + String(t).replace(/^#/, '').replace(/\s+/g, '')))].slice(0, 8);
  const caption = String(pack.caption ||
    [hook, tags.join(' ')].filter(Boolean).join('\n')).slice(0, 2200);
  return { stage: 'cover_caption', thumbnailText, caption,
    hookPattern: pattern || hookPattern(hook),
    coverNote: 'Cover = video ka best frame + chhota text (thumbnail system existing)' };
}

/* ---------------- 9+10. SCHEDULE + REPLY plan ---------------- */
function schedulePlan({ date, postTime = '18:30', platforms = ['youtube'] } = {}) {
  const [h, m] = String(postTime || '18:30').split(':').map(Number);
  const [y, mo, d] = String(date || '').split('-').map(Number);
  const publishAt = (y && mo && d)
    ? new Date(Date.UTC(y, mo - 1, d, h || 18, m || 0) - 330 * 60000).toISOString()
    : null;
  return { stage: 'schedule', date: date || null, postTime,
    timezone: 'Asia/Kolkata', publishAt, platforms,
    premake: '1 din pehle premake -> upload+schedule -> local delete (existing lifecycle rule)',
    reply: { stage: 'reply', via: 'distributor_comment_sweep',
      note: 'Comment reply existing Distributor job karega; deal/offer flag hoga, khud deal nahi' } };
}

/* ---------------- 11. 3-DAY ANALYTICS: remake / lesson ---------------- */
function analyticsReview({ post = {}, metrics = null, history = [],
  now = new Date(), durationSeconds = 0 } = {}) {
  const diagnosis = metrics ? ctrAvdDiagnosis({ metrics,
    durationSeconds: durationSeconds || post.durationSeconds || 0 }) : null;
  const postedAt = post.postedAt || post.date;
  const ageDays = postedAt
    ? Math.floor((now - new Date(postedAt)) / 86400000) : null;
  if (!metrics || viewsOf(metrics) <= 0 && !num(metrics.shares) && !num(metrics.saves)) {
    return { stage: 'analytics_3day', status: 'waiting_real_metrics',
      ageDays, honest: 'Asli views/shares/saves aane par hi faisla hoga — fake number nahi' };
  }
  if (ageDays !== null && ageDays < ANALYTICS_AFTER_DAYS) {
    return { stage: 'analytics_3day', status: 'too_early', ageDays,
      reviewAfterDays: ANALYTICS_AFTER_DAYS };
  }
  const med = median((history || []).map(viewsOf));
  const views = viewsOf(metrics);
  const multiple = med > 0 ? +(views / med).toFixed(1) : null;
  const hit = med > 0 ? views >= med * HIT_MULTIPLIER
    : engagementOf(metrics) >= 100;
  if (hit) {
    const base = String(post.hook || post.title || 'ye topic').trim();
    return { stage: 'analytics_3day', status: 'hit', views, medianViews: med || null,
      multiple, topic: post.topic || null, diagnosis,
      remake: { count: 3, sameTopic: post.topic || null,
        hookVariants: [
          `Phir se wahi galti? ${base}`.slice(0, 120),
          `Is baar ulta hua — ${base}`.slice(0, 120),
          `3 din baad ka sach — ${base}`.slice(0, 120)],
        note: 'Jeete topic par 3 naye hook, copy nahi — apna naya video' },
      lesson: { topic: post.topic || null,
        lesson: `${hookPattern(base)} hook jeeta (${multiple || '?'}x views)` } };
  }
  const weak = views === 0 ? 'views hi nahi aaye'
    : num(metrics.saves) + num(metrics.shares) === 0
      ? 'log ruke par share/save nahi kiya — hook ya punch kamzor'
      : 'views normal se kam — topic/hook badlo';
  return { stage: 'analytics_3day', status: 'flop', views,
    medianViews: med || null, multiple, topic: post.topic || null, diagnosis,
    deleteVideo: false,
    lesson: { topic: post.topic || null,
      lesson: `${hookPattern(post.hook || post.title || '')} hook flop: ${weak}` },
    next: 'Lesson content map me gaya — kal strategy isse seekh kar topic chunegi' };
}

/* ---- YouTube post-upload tips (29 Dec 2026, owner order) ----
 * Video ke tips IDEA ke roop me liye, wording/code original.
 * Ye creator-experience tactics hain, YouTube ke official rule ya
 * views guarantee NAHI — isliye sirf safe hisse system rule bane:
 * private/scheduled premake + verify pehle se hai; share sirf sahi
 * audience ko (spam/mass-share kabhi nahi); pehle 4 ghante title/
 * thumbnail mat badlo; badlav 12 ghante ke gap par, max 3; flop
 * video delete kabhi nahi; faisla CTR + average view duration se,
 * wo bhi kaafi impressions ke baad hi. */
const NO_CHANGE_HOURS = 4;
const CHANGE_GAP_HOURS = 12;
const MAX_METADATA_CHANGES = 3;
const MIN_IMPRESSIONS_FOR_CTR = 100;

/** Pinned-comment ke liye 5-second me jawab wala asaan sawaal.
 *  Note: YouTube API se comment PIN nahi hota — ye text pack me
 *  save hota hai, pin Studio se manual hoga; jhootha dawa nahi. */
function pinnedQuestion({ pack = {}, topic = null, language = 'hi' } = {}) {
  const hook = String(pack.hook || pack.title || '').trim();
  const en = language === 'en';
  const byTopic = {
    relatable_comedy: en ? 'Has this happened at your home too — yes or no?'
      : 'Aapke ghar me bhi aisa hota hai — haan ya nahi?',
    heartwarming: en ? 'Who did this remind you of?'
      : 'Ye dekh kar kisko yaad kiya aapne?',
    quick_hacks: en ? 'Will you try this today — yes or later?'
      : 'Aaj hi try karoge — haan ya baad me?',
    facts_tech: en ? 'Did you know this before — yes or no?'
      : 'Ye pehle pata tha — haan ya nahi?',
  };
  const text = byTopic[topic] || (en
    ? 'What would you do here — tell in one line?'
    : 'Aap hote toh kya karte — ek line me batao?');
  return { stage: 'pinned_question', text, hook: hook || null,
    pinVia: 'youtube_studio_manual', apiCanPin: false,
    note: 'Generic like/subscribe nahi, asaan sawaal; jawab par reply sweep karega' };
}

/** Ek hi audience ke 3 related video ki series + playlist/end-screen
 *  plan. End screen API se nahi lagta — plan save hota hai. */
function seriesPlan({ topic = null, history = [], date = null } = {}) {
  const sameTopic = (history || []).filter((h) =>
    (h.topic || h.topicKey) === topic).length;
  const part = (sameTopic % 3) + 1;
  return { stage: 'series', topic, part, of: 3,
    playlistTitle: topic ? `${String(topic).replace(/_/g, ' ')} series` : null,
    endScreen: { via: 'youtube_studio_manual', apiCanSet: false,
      pointTo: part < 3 ? 'next_part_same_series' : 'best_video_same_topic' },
    note: 'Topic consistency time se zyada: 3 related video, fir naya angle' };
}

/** Long video se 15-30s Short ka plan (hook + related link).
 *  Shorts-only din par applicable nahi — honest null. */
function shortCutPlan({ pack = {}, seconds = 0, long = false } = {}) {
  if (!long && num(seconds) < 180) {
    return { stage: 'short_cut', applicable: false,
      note: 'Aaj ka video khud Short hai, alag cut ki zarurat nahi' };
  }
  return { stage: 'short_cut', applicable: true, seconds: '15-30',
    hook: String(pack.hook || pack.title || '').slice(0, 120) || null,
    linkRelatedVideo: true, clickbait: false,
    note: 'Sabse mazboot point, sach wala hook, long video related link' };
}

/** Share guard: sirf sahi audience, spam kabhi nahi. */
function sharePlan({ niche = '' } = {}) {
  return { stage: 'share', allowed: ['niche_community', 'relevant_group'],
    blocked: ['mass_forward', 'uninterested_contacts', 'spam_groups',
      'fake_engagement', 'bot_views'],
    niche: niche || null,
    note: 'Click nahi, sahi dekhne wala chahiye; galat audience ko bhejna band' };
}

/** Title/thumbnail badlav guard: 4h no-change, fir 12h gap, max 3.
 *  Galti (spelling/galat jaankari) turant sudhar sakte hain. */
function metadataChangeGuard({ postedAt = null, changes = [],
  now = new Date(), fixingError = false } = {}) {
  if (fixingError) return { allowed: true, reason: 'error_fix_always_allowed' };
  const ageHours = postedAt
    ? (now - new Date(postedAt)) / 3600000 : null;
  if (ageHours === null || Number.isNaN(ageHours)) {
    return { allowed: false, reason: 'posted_at_unknown_wait' };
  }
  if (ageHours < NO_CHANGE_HOURS) {
    return { allowed: false, reason: 'first_4_hours_leave_alone',
      retryAfterHours: +(NO_CHANGE_HOURS - ageHours).toFixed(1) };
  }
  const done = (changes || []).filter(Boolean);
  if (done.length >= MAX_METADATA_CHANGES) {
    return { allowed: false, reason: 'max_3_changes_move_to_next_video',
      deleteVideo: false };
  }
  const last = done.length ? new Date(done[done.length - 1].at || done[done.length - 1]) : null;
  if (last && !Number.isNaN(last) && (now - last) / 3600000 < CHANGE_GAP_HOURS) {
    return { allowed: false, reason: 'wait_12_hours_between_changes',
      retryAfterHours: +(CHANGE_GAP_HOURS - (now - last) / 3600000).toFixed(1) };
  }
  return { allowed: true, reason: 'one_clear_change_only',
    changesDone: done.length, deleteVideo: false };
}

/** CTR + average view duration diagnosis. Impressions kam ho toh
 *  number par faisla nahi (chhote channel par CTR ghumta hai). */
function ctrAvdDiagnosis({ metrics = {}, durationSeconds = 0 } = {}) {
  const impressions = num(metrics.impressions);
  const ctr = metrics.ctr != null ? num(metrics.ctr)
    : (metrics.impressionsClickThroughRate != null
      ? num(metrics.impressionsClickThroughRate) * 100 : null);
  const avd = metrics.averageViewDuration != null
    ? num(metrics.averageViewDuration)
    : (metrics.avgViewDurationSeconds != null
      ? num(metrics.avgViewDurationSeconds) : null);
  if (ctr === null || avd === null) {
    return { stage: 'ctr_avd', status: 'waiting_real_metrics',
      honest: 'CTR/average view duration asli analytics se aayega tabhi diagnosis' };
  }
  if (impressions > 0 && impressions < MIN_IMPRESSIONS_FOR_CTR) {
    return { stage: 'ctr_avd', status: 'too_few_impressions', impressions,
      ctr, averageViewDuration: avd,
      honest: `${MIN_IMPRESSIONS_FOR_CTR} impressions se kam par CTR ka faisla nahi` };
  }
  const dur = num(durationSeconds) || num(metrics.durationSeconds);
  const retention = dur > 0 ? avd / dur : null;
  const strongWatch = retention !== null ? retention >= 0.5 : avd >= 30;
  let diagnosis; let fix;
  if (ctr < 5 && strongWatch) {
    diagnosis = 'low_ctr_strong_watch';
    fix = 'Content thik hai — title/thumbnail ek bada badlav (guard ke hisaab se)';
  } else if (ctr >= 5 && !strongWatch) {
    diagnosis = 'good_ctr_early_leave';
    fix = 'Packaging click la raha hai — pehle 3 second ka hook title se match karo';
  } else if (ctr >= 5 && strongWatch) {
    diagnosis = 'on_track';
    fix = 'Isi topic/hook pattern ki series aage badhao';
  } else {
    diagnosis = 'both_weak';
    fix = 'Topic/hook dono badlo, agla video naya angle; ye video delete nahi';
  }
  return { stage: 'ctr_avd', status: 'diagnosed', impressions: impressions || null,
    ctr, averageViewDuration: avd,
    retention: retention !== null ? +retention.toFixed(2) : null,
    diagnosis, fix, benchmarksAreHeuristics: true,
    note: '5% CTR jaise number test ke liye hain, guarantee nahi' };
}

/** Post-upload poora plan ek jagah (pack me save hota hai). */
function postUploadPlan({ pack = {}, topic = null, language = 'hi',
  niche = '', history = [], date = null, seconds = 0, long = false } = {}) {
  return { engine: 'youtube_post_upload_tips', appliedAt: date,
    prePublish: { privateScheduledPremake: true,
      hdAndCopyrightCheckBeforePublic: true,
      finalTitleThumbnailCheck: true,
      note: 'Premake private scheduled upload + verify panel pehle se hai' },
    pinnedQuestion: pinnedQuestion({ pack, topic, language }),
    series: seriesPlan({ topic, history, date }),
    shortCut: shortCutPlan({ pack, seconds, long }),
    share: sharePlan({ niche }),
    metadataGuard: { noChangeHours: NO_CHANGE_HOURS,
      changeGapHours: CHANGE_GAP_HOURS, maxChanges: MAX_METADATA_CHANGES,
      deleteFlopVideo: false },
    experiment: { vary: ['hook_pattern', 'duration', 'angle'],
      neverVary: ['fixed_brand_style'],
      note: 'Style/duration test brand style ke andar hi, fixed style owner rule' },
    diagnosis: 'ctr_plus_average_view_duration_after_enough_impressions' };
}

/* ---------------- POORA LOOP PLAN (ek din) ---------------- */
/**
 * planDay: research -> hook bank -> strategy -> (script bahar se pack)
 * -> fact check -> style -> frame check plan -> cover/caption ->
 * schedule/reply -> analytics due date. Pack na ho toh script stage
 * "maker_will_build" honest status deta hai.
 */
function planDay({ email = '', date, niche = '', allowedTopics = null,
  history = [], lessons = [], hookBank = [], topics = [],
  liveSignals = null, instagramSignals = null, publicSignals = [],
  brand = null, pack = null, postTime = '18:30', language = 'hi',
  seconds = 0, long = false,
  platforms = ['youtube'], yesterdayTopic = null } = {}) {
  const research = researchOutliers({ history, publicSignals });
  const hook = bestHookPattern(hookBank, history);
  const strategy = strategyPick({ topics, date: date ? new Date(`${date}T12:00:00Z`) : new Date(),
    seed: email, allowedTopics, niche, history, lessons, research,
    liveSignals, instagramSignals, yesterdayTopic });
  const fact = pack ? factCheck(pack.scriptLines || [])
    : { stage: 'fact_check', pass: null, flagged: [], cleanLines: [],
        note: 'Script bante hi fact check chalega' };
  const style = pickStyle({ brand, topic: strategy.topicKey });
  const cover = pack ? coverCaption({ pack, hookPattern: hook.pattern })
    : { stage: 'cover_caption', thumbnailText: null, caption: null,
        hookPattern: hook.pattern, coverNote: 'Pack bante hi cover/caption banega' };
  const schedule = schedulePlan({ date, postTime, platforms });
  const analyticsDue = date
    ? new Date(Date.parse(`${date}T12:00:00Z`) + ANALYTICS_AFTER_DAYS * 86400000)
        .toISOString().slice(0, 10) : null;
  return { engine: 'god_ai_content_agent', version: 1, email: email || null,
    date: date || null, stages: LOOP_STAGES,
    research, hookBank: { stage: 'hook_bank', bestPattern: hook,
      bankSize: (hookBank || []).length },
    strategy: { ...strategy, contentMap: undefined },
    script: { stage: 'script', status: pack ? 'pack_ready' : 'maker_will_build',
      topicKey: strategy.topicKey, hookPattern: hook.pattern,
      note: 'Script existing content system banata hai, hook-bank pattern ke saath' },
    factCheck: fact, style,
    frameCheck: frameCheck({}),
    coverCaption: cover, schedule,
    postUpload: postUploadPlan({ pack: pack || {}, topic: strategy.topicKey,
      language, niche, history, date, seconds, long }),
    analytics: { stage: 'analytics_3day', dueDate: analyticsDue,
      afterDays: ANALYTICS_AFTER_DAYS,
      note: '3 din baad asli metrics par hit=remake(3 hook), flop=lesson' },
    contentMap: strategy.contentMap,
    honestLimits: ['Views/earnings guarantee nahi',
      'Outlier/analytics sirf asli numbers par',
      'Dusre creator ka content copy nahi, sirf format signal',
      'Login/paisa/deal wala step owner ka hi rahega'] };
}

/** Loop state merge: naya hook + lesson + pending analytics entry. */
function nextLoopState(state = {}, { hook, topic, views = 0, medianViews = 0,
  lesson = null, pendingPost = null } = {}) {
  const hookBank = updateHookBank(state.hookBank || [],
    { hook, topic, views, medianViews });
  const lessons = [...(state.lessons || []),
    ...(lesson ? [{ ...lesson, at: new Date().toISOString().slice(0, 10) }] : [])]
    .slice(-30);
  const pendingAnalytics = [...(state.pendingAnalytics || []),
    ...(pendingPost ? [pendingPost] : [])].slice(-14);
  return { hookBank, lessons, pendingAnalytics,
    updatedAt: new Date().toISOString() };
}

function contentAgentStatus() {
  return { engine: 'god_ai_content_agent', active: true,
    stages: LOOP_STAGES, outlierMultiplier: OUTLIER_MULTIPLIER,
    hitMultiplier: HIT_MULTIPLIER, analyticsAfterDays: ANALYTICS_AFTER_DAYS,
    fakeViews: false, copiesOthersContent: false,
    youtubeTips: { noChangeHours: NO_CHANGE_HOURS,
      changeGapHours: CHANGE_GAP_HOURS, maxMetadataChanges: MAX_METADATA_CHANGES,
      minImpressionsForCtr: MIN_IMPRESSIONS_FOR_CTR, deleteFlopVideo: false,
      shareOnlyRelevantAudience: true },
    note: 'Research->hook bank->strategy->script->fact check->style->frame check->cover/caption->schedule->reply->3day analytics remake/lesson' };
}

module.exports = { LOOP_STAGES, OUTLIER_MULTIPLIER, HIT_MULTIPLIER,
  ANALYTICS_AFTER_DAYS, researchOutliers, hookPattern, updateHookBank,
  bestHookPattern, buildContentMap, strategyPick, factCheck, pickStyle,
  frameCheck, coverCaption, schedulePlan, analyticsReview, planDay,
  pinnedQuestion, seriesPlan, shortCutPlan, sharePlan,
  metadataChangeGuard, ctrAvdDiagnosis, postUploadPlan,
  NO_CHANGE_HOURS, CHANGE_GAP_HOURS, MAX_METADATA_CHANGES,
  MIN_IMPRESSIONS_FOR_CTR,
  nextLoopState, contentAgentStatus };
