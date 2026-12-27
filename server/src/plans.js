'use strict';
/**
 * GOD AI plans — owner rule (26 Dec 2026): Normal aur Premium DONO ko
 * roz sirf 1 video. Premium ka fayda zyada video NAHI, better QUALITY hai.
 *
 * Mechanism (sab free-server safe, koi paid API majboori nahi):
 *   Normal : 720x1280, 25fps, CRF 23, veryfast, audio 128k,
 *            FLAT CARTOON animated background code se (cartoon.js,
 *            theme topic se: mandir/city/nature/home/generic),
 *            script quality gate 75 (pehla pass script chal jata hai)
 *   Premium: 1080x1920, 30fps, CRF 18, medium preset, audio 192k +
 *            loudnorm, USI cartoon theme ka BETTER animated version
 *            (light effects, zoom, golden particles, sparkles, 15fps),
 *            better voice/music chain, script gate 90 (saare connected
 *            AI try karke best script).
 *   Emotional story (heartwarming/mini-drama): dono plan par 5-beat
 *   code animation (emotional.js) — expressions/mausam kahani ke saath
 *   badalte hain; Premium par richer light/zoom/particles version.
 *   Watermark: kisi ke liye nahi — Normal ho ya Premium.
 *   Long video (>60s): Normal 540 wide/CRF26, Premium 720 wide/CRF20.
 *
 * Premium kab active hota hai: sirf SERVER record se — user.settings
 * me {plan:'pro'|'team'|'manager', premiumUntil:'ISO date'} (Razorpay
 * signature verify ke baad payments.js ye likhta hai; koi khud ko
 * premium nahi bana sakta). Schedule me rakha
 * plan bhi server-stored hai, woh bhi chalega. Browser/payload se aaya
 * plan kabhi trust nahi hota. Expiry nikal gayi toh wapas Normal.
 */
const PLANS = {
  free: {
    id: 'free', label: 'Normal', videosPerDay: 1, qualityTier: 'normal',
    width: 720, height: 1280, fps: 25, crf: 23, preset: 'veryfast',
    audioBitrate: '128k', scriptGate: 75, tryAllAiProviders: false,
    stockCandidates: 14, stockQueries: 4, musicQueries: 3,
    hdStockFirst: false, loudnorm: false, backgroundRetry: false,
    backgroundStyle: 'fresh', emotionalStory: true, watermark: false, // saaf fresh illustration (27 Dec)
    longWidth: 540, longFps: 20, longCrf: 26, longPreset: 'ultrafast',
    maxScenes: 10, transitionSeconds: 0.3, captionMaxWords: 4, captionMaxChars: 24,
  },
  premium: {
    id: 'premium', label: 'Premium', videosPerDay: 1, qualityTier: 'premium',
    width: 1080, height: 1920, fps: 30, crf: 18, preset: 'medium',
    audioBitrate: '192k', scriptGate: 90, tryAllAiProviders: true,
    stockCandidates: 24, stockQueries: 6, musicQueries: 5,
    hdStockFirst: true, loudnorm: true, backgroundRetry: true,
    backgroundStyle: 'cartoon_pro', emotionalStory: true, watermark: false,
    longWidth: 720, longFps: 25, longCrf: 20, longPreset: 'veryfast',
    // Premium editing: 14 tak scenes (multiple videos, har ~2s cut, owner 27 Dec zyada cuts), smooth transitions, tez karaoke
    // captions (3 shabd), cinematic teal-warm grade, slow zoom.
    maxScenes: 14, transitionSeconds: 0.45, captionMaxWords: 3, captionMaxChars: 18,
  },
};
const PREMIUM_NAMES = new Set(['pro', 'premium', 'team', 'paid', 'manager']);
const MANAGER_NAMES = new Set(['manager', 'full_manager', 'full-manager']);
const isManagerName = (v) => MANAGER_NAMES.has(String(v || '').trim().toLowerCase());
const isPremiumName = (v) => PREMIUM_NAMES.has(String(v || '').trim().toLowerCase());

/** Server record se plan nikalo. user = god_users row (settings jsonb),
 * schedule = god_schedules settings. Dono server-stored hain. */
function planFor(user, schedule, now = new Date()) {
  const settings = (user && user.settings) || {};
  const sched = schedule || {};
  const name = settings.plan || sched.plan;
  if (!isPremiumName(name)) return PLANS.free;
  const until = settings.premiumUntil || settings.planExpiresAt ||
    sched.premiumUntil || sched.planExpiresAt;
  // Expiry likhi hai aur nikal gayi -> Normal. Expiry hi nahi likhi toh
  // server record ko active mana jayega (owner/manual activation).
  if (until && !(Date.parse(until) > now.getTime())) return PLANS.free;
  // Full Manager = premium quality + pura social media handle (manager.js)
  return isManagerName(name)
    ? { ...PLANS.premium, id: 'manager', label: 'Full Manager', fullManager: true }
    : PLANS.premium;
}
/** Job result / health me dikhane layak chhota summary. */
const planSummary = (plan) => ({ plan: plan.id, label: plan.label,
  videosPerDay: plan.videosPerDay, qualityTier: plan.qualityTier,
  width: plan.width, height: plan.height, fps: plan.fps, crf: plan.crf,
  audioBitrate: plan.audioBitrate, scriptGate: plan.scriptGate });

module.exports = { PLANS, planFor, planSummary, isPremiumName, isManagerName };
