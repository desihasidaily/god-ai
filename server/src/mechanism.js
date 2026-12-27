'use strict';
/**
 * GOD AI Auto Mechanism (owner requests, 26 Dec 2026 night):
 * script-match / camera / music beat / subtitle / thumbnail /
 * quality-remake, trend / hook / comment / best-time / SEO /
 * hashtag / duplicate / views-learning, multi-language, photo
 * character option, voice clone option, festival/birthday/product
 * ad templates, live/podcast/news/exam/story series/sequel/
 * character memory, affiliate/brand alert/sponsor/price/shop/
 * course/app promo (deal approval sirf owner se), copyright/fake/
 * spam/abuse/kids-safe check, backup/failover/retry/report aur
 * money hisaab. Sab planning/check layer hai — paisa, deal ya
 * contract kabhi khud accept nahi hota, owner approval zaroori hai.
 * Views/earning ki guarantee kabhi nahi di jati.
 */
const crypto = require('node:crypto');
const trends = require('./trends');
const world = require('./world');

/* ---------------- languages ---------------- */
const LANGUAGES = {
  hi: { label: 'Hindi', voice: 'hi-IN-SwaraNeural',
    cta: 'Comment me batao, aapke saath aisa hua hai?',
    subscribe: 'Roz nayi kahani ke liye follow karo' },
  en: { label: 'English', voice: 'en-IN-NeerjaNeural',
    cta: 'Tell me in the comments — has this happened to you?',
    subscribe: 'Follow for a new story every day' },
  bn: { label: 'Bengali', voice: 'bn-IN-TanishaaNeural',
    cta: 'Comment e bolo, tomar sathe emon hoyeche?',
    subscribe: 'Protidin notun golper jonno follow koro' },
  as: { label: 'Assamese', voice: 'bn-IN-TanishaaNeural',
    cta: 'Comment ot kowa, tumar logot enekuwa hoise ne?',
    subscribe: 'Protidin notun kahinir babe follow kora',
    honestNote: 'Assamese neural voice abhi nahi hai, Bengali voice fallback lagta hai' },
  ta: { label: 'Tamil', voice: 'ta-IN-PallaviNeural',
    cta: 'Comment la sollunga, ungalukku ippadi nadandhirukka?',
    subscribe: 'Dhinamum pudhu kadhaikku follow pannunga' },
  te: { label: 'Telugu', voice: 'te-IN-ShrutiNeural',
    cta: 'Comment lo cheppandi, meeku ila jarigindha?',
    subscribe: 'Prathi roju kotha katha kosam follow cheyandi' },
  mr: { label: 'Marathi', voice: 'mr-IN-AarohiNeural',
    cta: 'Comment madhe sanga, tumchya sobat asa zala ahe ka?',
    subscribe: 'Roz navin kathesathi follow kara' },
  ur: { label: 'Urdu', voice: 'ur-PK-UzmaNeural',
    cta: 'Comment me batao, aap ke saath aisa hua hai?',
    subscribe: 'Roz nayi kahani ke liye follow karo' },
  es: { label: 'Spanish', voice: 'es-ES-ElviraNeural',
    cta: 'Cuéntame en los comentarios, ¿te ha pasado?',
    subscribe: 'Sígueme para una historia nueva cada día' },
  pt: { label: 'Portuguese', voice: 'pt-BR-FranciscaNeural',
    cta: 'Conta nos comentários: já aconteceu com você?',
    subscribe: 'Siga para uma história nova todo dia' },
  id: { label: 'Indonesian', voice: 'id-ID-GadisNeural',
    cta: 'Tulis di komentar, pernah mengalami ini?',
    subscribe: 'Ikuti untuk cerita baru setiap hari' },
  ar: { label: 'Arabic', voice: 'ar-SA-ZariyahNeural',
    cta: 'اكتب في التعليقات، هل حدث هذا معك؟',
    subscribe: 'تابعني لقصة جديدة كل يوم' },
};
function languagePlan(language = 'hi') {
  const code = String(language || 'hi').toLowerCase().slice(0, 2);
  const lang = LANGUAGES[code] || LANGUAGES.hi;
  return { code: LANGUAGES[code] ? code : 'hi', ...lang,
    supported: Object.keys(LANGUAGES),
    honestNote: lang.honestNote
      || 'Voice + caption/CTA usi language me; poori script translation ke liye script usi language me deni hogi ya AI provider key chahiye' };
}

/* ---------------- hook / trend / SEO / hashtag ---------------- */
function hookScore(hook) {
  const s = String(hook || '').trim();
  let score = 40; const reasons = [];
  if (s.length >= 12 && s.length <= 60) { score += 15; reasons.push('sahi lambai'); }
  if (/\?|kaun|kyu|kaise|kya|why|how|who/i.test(s)) { score += 15; reasons.push('sawaal curiosity'); }
  if (/gayab|raaz|secret|hairan|shock|galti|bina|free|₹|\d/i.test(s)) {
    score += 15; reasons.push('curiosity shabd');
  }
  if (/[!👀😱🔥]/.test(s)) { score += 8; reasons.push('emotion nishan'); }
  if (s.split(/\s+/).length <= 9) { score += 7; reasons.push('chhota saaf hook'); }
  return { score: Math.min(100, score), reasons,
    verdict: score >= 75 ? 'strong' : score >= 55 ? 'ok' : 'weak' };
}
function improveHook(hook, niche = '') {
  const s = String(hook || '').trim().replace(/[.!]+$/, '');
  if (hookScore(s).score >= 75) return s;
  if (/\?$/.test(s)) return s;
  return `${s} — phir kya hua? 👀`;
}
function seoPlan({ title, niche, lines = [], language = 'hi' } = {}) {
  const cleanTitle = String(title || 'Nayi kahani').trim().slice(0, 90);
  const words = `${niche || ''} ${cleanTitle}`.toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)
    .filter((w) => w.length > 2 && !['the', 'and', 'hai', 'tha', 'kiya'].includes(w));
  const uniq = [...new Set(words)].slice(0, 8);
  const hashtags = [...new Set([...uniq.slice(0, 4),
    'shorts', 'trending', 'viral', String(niche || 'daily')
      .toLowerCase().replace(/[^a-z0-9]/g, '')])].filter(Boolean)
    .map((h) => `#${h}`);
  const lang = languagePlan(language);
  return {
    title: cleanTitle,
    description: `${lines.slice(0, 4).join('\n')}\n\n${lang.cta}\n${lang.subscribe}\n\n${hashtags.join(' ')}`,
    tags: [...uniq, 'shorts', 'hindi kahani', 'daily video'].slice(0, 15),
    hashtags,
    thumbnailText: cleanTitle.split(/\s+/).slice(0, 4).join(' ').toUpperCase(),
    pinnedComment: lang.cta,
    honestNote: 'SEO views badhane me madad karta hai, guarantee nahi hai',
  };
}
function trendPlan({ niche, topic, date = new Date() } = {}) {
  let seasons = [];
  try { seasons = trends.seasonalSignals(date); } catch { seasons = []; }
  let angle = '';
  try { angle = trends.seasonalAngle(date); } catch { angle = ''; }
  return { niche: niche || null, topic: topic || null,
    seasonal: seasons.map((s) => s.label || s.angle || String(s)),
    angle, instagramTrendCheck: 'official hashtag API, Meta approval par',
    honestNote: 'Trend format/category signal hai, kisi ka video/caption copy nahi hota' };
}

/* ---------------- best time / duplicate / views learning ---------------- */
const BEST_TIMES = {
  bhakti: ['06:00', '19:00'], devotional: ['06:00', '19:00'],
  comedy: ['13:00', '20:30'], funny: ['13:00', '20:30'],
  story: ['19:00', '21:00'], kahani: ['19:00', '21:00'],
  facts: ['12:30', '19:30'], tech: ['12:30', '19:30'],
  exam: ['07:00', '18:00'], education: ['07:00', '18:00'],
  news: ['08:00', '20:00'], fitness: ['06:30', '18:30'],
  default: ['13:00', '19:00'],
};
function bestTimePlan(niche = '', performance = []) {
  const key = Object.keys(BEST_TIMES).find((k) =>
    String(niche).toLowerCase().includes(k)) || 'default';
  const byHour = {};
  for (const p of performance || []) {
    const hour = Number(p.hour ?? p.postHour);
    if (!Number.isFinite(hour)) continue;
    byHour[hour] = (byHour[hour] || 0) + Number(p.views || 0);
  }
  const learned = Object.entries(byHour).sort((a, b) => b[1] - a[1])[0];
  return { niche: niche || 'default', suggestedIst: BEST_TIMES[key],
    learnedBestHourIst: learned ? Number(learned[0]) : null,
    basis: learned ? 'aapke purane views se seekha' : 'niche ka aam best time',
    honestNote: 'Best time madad karta hai, views ki guarantee nahi' };
}
const normText = (s) => String(s || '').toLowerCase()
  .replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
function duplicateCheck(title, pastTitles = []) {
  const a = new Set(normText(title));
  let worst = { title: null, similarity: 0 };
  for (const past of pastTitles || []) {
    const b = new Set(normText(past));
    if (!a.size || !b.size) continue;
    const inter = [...a].filter((w) => b.has(w)).length;
    const sim = inter / Math.max(a.size, b.size);
    if (sim > worst.similarity) worst = { title: past, similarity: sim };
  }
  const similarity = Number(worst.similarity.toFixed(2));
  return { duplicate: similarity >= 0.72, similarity,
    matchedTitle: similarity >= 0.4 ? worst.title : null,
    action: similarity >= 0.72
      ? 'title/topic badlo, warna duplicate lagega'
      : similarity >= 0.4 ? 'thoda alag angle rakho' : 'naya topic hai' };
}
function viewsLearning(performance = []) {
  const byTopic = {}; const byHook = {};
  for (const p of performance || []) {
    const views = Number(p.views || 0);
    const topic = p.topic || p.niche || 'unknown';
    byTopic[topic] = byTopic[topic] || { videos: 0, views: 0 };
    byTopic[topic].videos++; byTopic[topic].views += views;
    const hookKind = /\?/.test(p.title || '') ? 'question_hook' : 'plain_hook';
    byHook[hookKind] = byHook[hookKind] || { videos: 0, views: 0 };
    byHook[hookKind].videos++; byHook[hookKind].views += views;
  }
  const rank = (obj) => Object.entries(obj).map(([k, v]) => ({
    key: k, videos: v.videos,
    avgViews: Math.round(v.views / Math.max(1, v.videos)) }))
    .sort((a, b) => b.avgViews - a.avgViews);
  const topics = rank(byTopic); const hooks = rank(byHook);
  return { topics, hooks,
    recommendation: topics.length
      ? `Sabse achha topic: ${topics[0].key} (avg ${topics[0].avgViews} views). Usi type ka naya angle banao, copy nahi.`
      : 'Abhi views data nahi hai; 7 din ke baad system seekhna shuru karega',
    honestNote: 'Seekhna purane data se hota hai, views guarantee nahi' };
}

/* ---------------- comment mechanism ---------------- */
function commentPlan({ title, language = 'hi' } = {}) {
  const lang = languagePlan(language);
  return { pinnedComment: lang.cta,
    replyTemplates: {
      positive: 'Dhanyavaad! ❤️ Aapko sabse achha hissa kaun sa laga?',
      question: 'Achha sawaal! Agle video me iska jawab dunga/dungi.',
      negative: 'Samajh sakta/sakti hu, agli baar aur behtar karunga/karungi. Kya kharab laga, batao?',
      brandOffer: 'OWNER_ALERT: brand offer aaya hai, deal owner approval ke bina accept nahi hogi',
      spam: 'ignore_or_hide',
      abuse: 'hide_and_report_if_needed',
    },
    rules: ['spam/abuse chhupao', 'brand offer owner ko turant batao',
      'deal/money bina owner approval accept mat karo'],
  };
}

/* ---------------- safety: copyright/fake/spam/abuse/kids ---------------- */
const ABUSE = /\b(gali|bewakoof|pagal|nalayak|harami|kamina|idiot|stupid|hate you)\b/i;
const FAKE_CLAIM = /(100\s*%\s*(guarantee|pakka)|guaranteed\s*(money|income|views)|roz\s*₹?\s*\d+\s*(pakka|guarantee)|bina mehnat paisa|miracle cure|bimari.*theek ho jayegi pakka)/i;
const KIDS_UNSAFE = /(sharab|alcohol|beer|whisky|cigarette|gambling|jua|betting|khoon|murder|hinsa|violence|adult)/i;
const COPYRIGHT_RISK = /(lyrics|gaana copy|movie scene|film clip|original song|copyrighted)/i;
function safetyCheck({ title = '', lines = [], hashtags = [] } = {}) {
  const text = `${title} ${lines.join(' ')}`;
  const flags = [];
  if (COPYRIGHT_RISK.test(text)) {
    flags.push({ kind: 'copyright', level: 'warn',
      action: 'sirf original/free-license content use karo, gaana/scene copy mat karo' });
  }
  if (FAKE_CLAIM.test(text)) {
    flags.push({ kind: 'fake_claim', level: 'block',
      action: 'guarantee wala jhootha daava hatao, sach likho' });
  }
  if (ABUSE.test(text)) {
    flags.push({ kind: 'abuse', level: 'block',
      action: 'gaali/abuse shabd hatao' });
  }
  const kidsUnsafe = KIDS_UNSAFE.test(text);
  if (kidsUnsafe) {
    flags.push({ kind: 'kids_unsafe', level: 'warn',
      action: 'ye bachchon ke liye nahi hai, not-made-for-kids rakho' });
  }
  const repeated = lines.filter((l, i) => lines.indexOf(l) !== i).length;
  if (repeated > 1 || hashtags.length > 15
    || (text.match(/https?:\/\//g) || []).length > 2) {
    flags.push({ kind: 'spam', level: 'warn',
      action: 'repeat line/link/hashtag kam karo, spam lagega' });
  }
  return { safe: !flags.some((f) => f.level === 'block'), flags,
    madeForKids: !kidsUnsafe,
    audience: kidsUnsafe ? 'not_made_for_kids' : 'general',
    honestNote: 'Ye automatic check hai, platform ka final faisla usi ka hota hai' };
}

/* ---------------- formats / series / character memory ---------------- */
function formatPlan({ title = '', lines = [], niche = '' } = {}) {
  const w = world.detectWorld(lines.join(' '), `${title} ${niche}`);
  const formats = {
    live: 'LIVE badge, chat bubbles, sawaal-jawab; asli viewer count sirf platform se',
    podcast: '2 host, mic, awaaz waveform, baatcheet style',
    news: 'breaking banner + ticker; khabar ka source hona zaroori, fake news nahi',
    exam: 'sawaal card, 4 option, timer, aakhir me sahi jawab',
    series: 'episode badge, pichhli kahani yaad, aakhir me cliffhanger',
    short: 'hook pehle 2 second, ek hi baat, comment sawaal aakhir me',
  };
  return { format: w.format, episode: w.episode,
    how: formats[w.format] || formats.short,
    productAd: w.productAd, festival: w.elements.includes('festival_lights'),
    birthday: w.places.includes('birthday') };
}
function characterMemory({ name, niche, episode = 1, previous = null,
  seedKey = '' } = {}) {
  const hash = crypto.createHash('sha256')
    .update(`${seedKey}|${name || 'hero'}`).digest('hex').slice(0, 10);
  return { characterId: `char_${hash}`, name: name || 'Hero',
    niche: niche || null, episode,
    outfitSeed: hash, voiceSeed: hash,
    catchphrase: previous?.catchphrase || 'Phir kya hua, suno!',
    previousSummary: previous?.summary || null,
    nextEpisodeHook: `Episode ${episode + 1} me kya hoga? Comment me guess karo!`,
    rule: 'Har episode me wahi character, wahi kapde/awaaz, kahani aage badhegi',
  };
}

/* ---------------- promo / affiliate / brand (owner approval) ---------------- */
function promoPlan({ product, price, shop, course, app, affiliateLink,
  sponsor } = {}) {
  const kind = course ? 'course' : app ? 'app' : shop ? 'shop'
    : sponsor ? 'sponsor' : affiliateLink ? 'affiliate' : 'product';
  return { kind, product: product || course || app || shop || sponsor || null,
    price: price || null,
    disclosure: 'Ye ek prachar (ad) hai — sach bata kar dikhaya jayega',
    ownerApprovalRequired: true,
    dealAccepted: false,
    rule: 'Brand/sponsor/affiliate deal, paisa ya shartein owner approval ke bina kabhi accept nahi hongi',
    scriptAngle: 'Problem -> product kaam kaise karta hai -> price/offer -> kharidne ka sahi tareeka',
    honestNote: 'Jhootha daava, nakli review ya chhupa ad nahi chalega' };
}
function brandAlertCheck(text = '') {
  const s = String(text || '');
  const isOffer = /(brand|collab|sponsor|promotion|paid|₹|\$|deal|offer|ambassador)/i
    .test(s) && /(dm|mail|contact|interested|price|rate|budget)/i.test(s);
  return { brandAlert: isOffer,
    action: isOffer
      ? 'OWNER ko turant batao: kaun, kitna paisa, kya shartein. Jawab/deal owner approval ke baad hi'
      : 'koi brand offer nahi laga' };
}

/* ---------------- photo character / voice clone (honest) ---------------- */
function photoCharacterPlan({ photoProvided = false } = {}) {
  return { option: 'photo_character', photoProvided,
    how: 'User ki photo ek character card ki tarah scene me aati hai — hilti hai, zoom hoti hai, naam ke saath',
    honestLimit: 'Photo se poora chalta-firta photoreal insaan nahi banta; ye photo-card character hai, asli body animation nahi',
    consentRequired: true,
    rule: 'Sirf apni ya ijazat wali photo use karo, kisi aur ki photo bina ijazat nahi' };
}
function voiceClonePlan({ requested = false, consent = false,
  providerKey = false } = {}) {
  return { option: 'voice_clone', requested,
    available: !!(requested && consent && providerKey),
    status: !requested ? 'option_off'
      : !consent ? 'consent_needed'
        : !providerKey ? 'provider_key_needed' : 'ready',
    fallback: 'human-like neural voice (free)',
    honestLimit: 'Voice clone free me nahi hota; apni awaaz ka sample + ijazat + paid provider (jaise ElevenLabs) key chahiye. Kisi aur ki awaaz bina ijazat clone nahi hogi',
  };
}

/* ---------------- reliability / money hisaab / report ---------------- */
function reliabilityPlan() {
  return { backup: 'media pehle Telegram private storage me copy+verify, phir server se delete',
    failover: 'ek server band ho toh dusra server/queue sambhalta hai, video rukta nahi',
    retry: 'temporary fail par 2 baar dobara try, permanent fail par saaf report',
    report: 'roz ka report: video bane, upload hue, views, problem kya aayi',
    honestNote: 'Free server kabhi slow ho sakta hai; backup se data nahi khota' };
}
function moneyLedger(entries = []) {
  const byProduct = {}; let totalPaise = 0; let count = 0;
  for (const e of entries || []) {
    if (e.status && e.status !== 'paid' && e.status !== 'success') continue;
    const amount = Number(e.amountPaise ?? (Number(e.amountRupees || 0) * 100));
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const product = e.product || e.plan || 'other';
    byProduct[product] = byProduct[product] || { count: 0, paise: 0 };
    byProduct[product].count++; byProduct[product].paise += amount;
    totalPaise += amount; count++;
  }
  return { count, totalRupees: totalPaise / 100,
    byProduct: Object.fromEntries(Object.entries(byProduct).map(([k, v]) =>
      [k, { count: v.count, rupees: v.paise / 100 }])),
    rule: 'Sirf server-verified paid payment hisaab me aata hai, test payment nahi' };
}
function dailyReport({ videos = [], performance = [], payments = [],
  problems = [] } = {}) {
  return { videosMade: videos.length,
    uploaded: videos.filter((v) => v.uploaded || v.url).length,
    totalViews: (performance || []).reduce((a, p) => a + Number(p.views || 0), 0),
    money: moneyLedger(payments),
    problems, learning: viewsLearning(performance) };
}

/* ---------------- poora auto mechanism plan ---------------- */
function mechanismPlan(opts = {}) {
  const { title = '', lines = [], niche = '', topic = '',
    language = 'hi', pastTitles = [], performance = [],
    photoProvided = false, voiceClone = {}, promo = {},
    character = null, episode = 1 } = opts;
  const hook = lines[0] || title;
  const w = world.detectWorld(lines.join(' '), `${title} ${niche}`);
  const safety = safetyCheck({ title, lines });
  return {
    scriptMatch: { heroPropPerScene: true,
      scenes: 'har line ka prop/setting, voice timing par scene badalta hai' },
    camera: { moves: ['dolly_in', 'pan', 'orbit', 'rise', 'track', 'bounce'],
      actionCamera: w.action === 'run' ? 'track'
        : w.action === 'dance' ? 'bounce'
          : w.action === 'fly' ? 'rise' : 'auto_rotate' },
    musicBeat: { bpm: w.bpm, sync: 'dance/camera/caption beat par',
      honestNote: 'Beat tempo se sync hai, gaane ki asli beat detection nahi' },
    subtitle: { style: 'karaoke_3word', voiceSynced: true,
      language: languagePlan(language).label },
    thumbnail: { auto: true, fromVideoFrame: true,
      text: seoPlan({ title, niche, lines, language }).thumbnailText },
    qualityRemake: { verifyAgents: 5, gate: 'approve bina upload nahi',
      remake: 'critical problem par ek remake, phir bhi kharab ho toh block' },
    trend: trendPlan({ niche, topic }),
    hook: { ...hookScore(hook), improved: improveHook(hook, niche) },
    comment: commentPlan({ title, language }),
    bestTime: bestTimePlan(niche, performance),
    seo: seoPlan({ title, niche, lines, language }),
    duplicate: duplicateCheck(title, pastTitles),
    viewsLearning: viewsLearning(performance),
    language: languagePlan(language),
    photoCharacter: photoCharacterPlan({ photoProvided }),
    voiceClone: voiceClonePlan(voiceClone),
    format: formatPlan({ title, lines, niche }),
    characterMemory: characterMemory({ name: character, niche,
      episode, seedKey: opts.email || niche }),
    promo: promoPlan(promo),
    safety,
    reliability: reliabilityPlan(),
    world: w,
  };
}
function mechanismStatus() {
  return { engine: 'god_ai_auto_mechanism',
    parts: ['script_match', 'camera', 'music_beat', 'subtitle',
      'thumbnail', 'quality_remake', 'trend', 'hook', 'comment',
      'best_time', 'seo', 'hashtag', 'duplicate_check',
      'views_learning', 'multi_language', 'photo_character_option',
      'voice_clone_option', 'festival_birthday_product_ad',
      'live_podcast_news_exam_series_sequel_character_memory',
      'affiliate_brand_alert_sponsor_price_shop_course_app_promo',
      'copyright_fake_spam_abuse_kids_safe',
      'backup_failover_retry_report_money_hisaab'],
    languages: Object.keys(LANGUAGES),
    ownerApproval: 'deal/money/contract hamesha owner approval se',
    honestNote: 'Views, earning aur viral hone ki guarantee kabhi nahi' };
}
module.exports = { LANGUAGES, languagePlan, hookScore, improveHook,
  seoPlan, trendPlan, bestTimePlan, duplicateCheck, viewsLearning,
  commentPlan, safetyCheck, formatPlan, characterMemory, promoPlan,
  brandAlertCheck, photoCharacterPlan, voiceClonePlan,
  reliabilityPlan, moneyLedger, dailyReport, mechanismPlan,
  mechanismStatus };
