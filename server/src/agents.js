'use strict';
/**
 * GOD AI ke 3 assistant agents — pipeline, ek ke peeche ek nahi.
 *
 * Pehle: ek hi queue, concurrency 1. Ek user ka render + upload +
 * comments khatam hone tak dusra user rukta tha.
 *
 * Ab 3 assistant saath kaam karte hain:
 *  1) PLANNER   — yaad rakhta hai kiska video kab banana hai. Saare
 *                 activated users ko ek saath (parallel) check karke
 *                 priority list banata hai: aaj ka post pehle, fir
 *                 kal ka premake. GOD AI ko reminder yahi deta hai.
 *  2) MAKER     — video banata hai (script + voice + music + render).
 *                 Render bhaari hai, free server (512 MB) par ek time
 *                 par 1 render hi safe hai — 2 render saath chalane se
 *                 server crash/OOM hoga, video aur slow hoga.
 *  3) DISTRIBUTOR — upload + comments. Ye network ka kaam hai, halka
 *                 hai, isliye parallel chalta hai: saare platform
 *                 (YouTube/Facebook/Instagram) ek saath, aur Maker ke
 *                 agla video banate time bhi Distributor rukta nahi.
 *
 * Matlab: Maker dusre user ka video bana raha hota hai, tab tak
 * Distributor pehle user ka upload/comments nipta deta hai, aur
 * Planner agle users ki list ready rakhta hai. Total time kam.
 */

// Premium par 2 assistant aur judte hain (Maker ke andar hi stage ke
// roop me — alag bhaari render lane nahi, warna free server crash hoga):
//  4) SOUND DESIGNER — voice saaf/presence EQ, music stereo+bass,
//     ducking aur loudnorm se top sound.
//  5) QUALITY CHECKER — bana video check karta hai (resolution, voice,
//     real background, real music, script score); kamzor ho toh ek
//     baar dobara banwata hai. Normal par ye dono nahi chalte.
const PREMIUM_AGENTS = [
  { id: 'sound', name: 'Sound Assistant', emoji: '🎧',
    role: 'Premium voice saaf karta hai, music ko stereo + bass deta hai, awaaz barabar rakhta hai',
    lane: 'maker', concurrency: 1, premiumOnly: true },
  { id: 'quality', name: 'Quality Assistant', emoji: '✅',
    role: 'Premium video check karta hai — kamzor ho toh dobara banwata hai',
    lane: 'maker', concurrency: 1, premiumOnly: true },
];
const AGENTS = [
  { id: 'planner', name: 'Planner Assistant', emoji: '🗓️',
    role: 'Yaad rakhta hai kiska video kab banana hai, priority list banata hai',
    lane: 'planner', concurrency: 8 },
  { id: 'maker', name: 'Maker Assistant', emoji: '🎬',
    role: 'Script, voiceover, music aur video render karta hai',
    lane: 'maker', concurrency: 1 },
  { id: 'distributor', name: 'Distributor Assistant', emoji: '🚀',
    role: 'YouTube/Facebook/Instagram par upload aur comment reply, sab parallel',
    lane: 'distributor', concurrency: 3 },
  // Guardian sabke liye hai (Normal 4th, Premium 6th): problem khud
  // check/solve + page ka roz ka live update. Halka kaam, alag lane —
  // Maker/Distributor ko kabhi rokta nahi. Detail: guardian.js
  // Voice Assistant: sirf awaaz (make_voice) — render se alag halki
  // lane, Maker ke render ke saath parallel 2 tak. Voice network
  // stream + disk cache hai, ffmpeg render nahi, isliye heavy server
  // aane tak bhi voice ka kaam rukta nahi (27 Dec pressure rule).
  { id: 'voice', name: 'Voice Assistant', emoji: '🎙️',
    role: 'Sirf voiceover banata hai (cache-first), render ke saath parallel, halka kaam',
    lane: 'voice', concurrency: 2 },
  { id: 'guardian', name: 'Guardian Assistant', emoji: '🛡️',
    role: 'Problem khud check karke solve karta hai, page roz update karta hai',
    lane: 'guardian', concurrency: 1 },
];

// Kaun sa job kaun sa assistant karega.
// Render wale job = Maker (bhaari, ek-ek). Upload/comment/SEO = 
// Distributor (halka network kaam, parallel chal sakta hai).
const MAKER_JOBS = new Set(['make_video', 'premake_video', 'daily_autopilot',
  'edit_video', 'raw_footage', 'analyse_video', 'studio_clip']);
const DISTRIBUTOR_JOBS = new Set(['upload_post', 'reply_comments', 'seo',
  'content_analytics']); // 3-din analytics halka network/plan kaam
const VOICE_JOBS = new Set(['make_voice']);
const GUARDIAN_JOBS = new Set(['problem_solver']);

function agentForJob(type) {
  if (VOICE_JOBS.has(type)) return 'voice';
  if (GUARDIAN_JOBS.has(type)) return 'guardian';
  if (DISTRIBUTOR_JOBS.has(type)) return 'distributor';
  if (MAKER_JOBS.has(type)) return 'maker';
  return 'maker'; // unknown = safe side, bhaari maan kar ek-ek
}
function laneConcurrency(lane) {
  const a = AGENTS.find((x) => x.lane === lane);
  return a ? a.concurrency : 1;
}

/**
 * Planner ka dimag (pure function, testable):
 * entries = [{ email, schedule, dueToday, premakeTarget, date }]
 * Returns priority-ordered reminder list for GOD AI:
 *   1) aaj ka post due (sabse pehle — time nikal raha hai)
 *   2) kal ka premake (ready rakhna hai)
 * Duplicate user+type ek hi baar aata hai.
 */
function planWork(entries = []) {
  const seen = new Set();
  const plan = [];
  const push = (e, type, date, priority, reason) => {
    const key = `${String(e.email || '').toLowerCase()}|${type}|${date}`;
    if (!e.email || seen.has(key)) return;
    seen.add(key);
    plan.push({ email: String(e.email).toLowerCase(), type, date,
      priority, reason, agent: type === 'daily_autopilot' ? 'maker' : 'maker',
      plannedBy: 'planner' });
  };
  for (const e of entries) {
    if (!e || !e.schedule || e.schedule.active === false) continue;
    if (e.dueToday) push(e, 'daily_autopilot', e.date, 1,
      `Aaj ka video post karna hai (${e.schedule.postTime || '18:30'} IST)`);
  }
  for (const e of entries) {
    if (!e || !e.schedule || e.schedule.active === false) continue;
    if (e.premakeTarget) push(e, 'premake_video', e.premakeTarget, 2,
      'Kal ka video aaj ready rakhna hai (premake)');
  }
  return plan.sort((a, b) => a.priority - b.priority ||
    a.email.localeCompare(b.email));
}

/** Distributor helper: saare kaam ek saath, ek fail ho toh baki nahi rukte. */
async function runParallel(items, fn) {
  return Promise.all(items.map(async (item) => {
    try { return await fn(item); }
    catch (err) { return { ok: false, error: String(err && err.message || err).slice(0, 300) }; }
  }));
}

function agentsStatus(laneStats = {}) {
  const clones = require('./clones');
  const { MANAGER_AGENTS } = require('./manager');
  const { VERIFY_AGENTS } = require('./verify');
  // 5 Verify agents sabke liye (Normal 10, Premium 12, Manager kul 18):
  // Maker ke baad, Distributor se pehle — approve bina upload nahi.
  return [...AGENTS, ...VERIFY_AGENTS, ...PREMIUM_AGENTS, ...MANAGER_AGENTS].map((a) => ({ id: a.id, name: a.name,
    emoji: a.emoji, role: a.role, concurrency: a.concurrency,
    premiumOnly: !!a.premiumOnly, managerOnly: !!a.managerOnly,
    verifyAgent: !!a.verifyAgent,
    cloneLimit: clones.cloneLimit(a.lane),
    maxWorkers: clones.maxWorkers(a.lane),
    ...(laneStats[a.lane] || { active: 0, waiting: 0, clonesActive: 0 }) }));
}
/** Sound Assistant ka plan (render.js yahi chain lagata hai). */
function soundPlan(qualityTier) {
  return qualityTier === 'premium'
    ? { tier: 'premium', voice: ['denoise', 'presence_eq', 'compressor'],
        music: ['stereo_widen', 'bass_boost', 'duck_under_voice'],
        loudnorm: 'I=-14 LUFS', audioBitrate: '192k' }
    : { tier: 'normal', voice: ['compressor'], music: ['duck_under_voice'],
        loudnorm: null, audioBitrate: '128k' };
}
/** Quality Assistant: bana hua video sach me top hai ya nahi.
 * Score 0-100; premium pass >= 80. Retry sirf tab jab sudhaar mumkin
 * ho (gradient background / generated music / kamzor script). */
function qualityCheck({ pack, video, qualityTier } = {}) {
  const premium = qualityTier === 'premium';
  const checks = [];
  const add = (name, ok, points) => checks.push({ name, ok: !!ok, points: ok ? points : 0 });
  add('voiceover', video && video.voiceSource && video.voiceSource !== 'none', 25);
  // Flat cartoon, emotional code animation aur unke Pro version valid
  // background hain; sirf plain gradient fallback kamzor hai.
  add('background', video && video.source !== 'code_animation', 20);
  add('real_music', video && video.music && video.music.source !== 'generated_original', 15);
  add('resolution', video && video.editing &&
    video.editing.width >= (premium ? 1080 : 720), 15);
  add('script_score', pack && pack.quality &&
    pack.quality.score >= (premium ? 90 : 75), 15);
  add('captions', video && video.editing && video.editing.captionChunks > 0, 10);
  const score = checks.reduce((a, c) => a + c.points, 0);
  const failed = checks.filter((c) => !c.ok).map((c) => c.name);
  return { by: 'quality', tier: premium ? 'premium' : 'normal', score,
    pass: score >= (premium ? 80 : 60), failed,
    retryable: premium && failed.some((f) =>
      ['background', 'real_music'].includes(f)) };
}

module.exports = { AGENTS, PREMIUM_AGENTS, MAKER_JOBS, DISTRIBUTOR_JOBS, GUARDIAN_JOBS, VOICE_JOBS, agentForJob,
  laneConcurrency, planWork, runParallel, agentsStatus, soundPlan, qualityCheck };
