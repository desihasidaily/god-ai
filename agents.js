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
];

// Kaun sa job kaun sa assistant karega.
// Render wale job = Maker (bhaari, ek-ek). Upload/comment/SEO = 
// Distributor (halka network kaam, parallel chal sakta hai).
const MAKER_JOBS = new Set(['make_video', 'premake_video', 'daily_autopilot',
  'edit_video', 'raw_footage', 'analyse_video']);
const DISTRIBUTOR_JOBS = new Set(['upload_post', 'reply_comments', 'seo',
  'problem_solver']);

function agentForJob(type) {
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
  return AGENTS.map((a) => ({ id: a.id, name: a.name, emoji: a.emoji,
    role: a.role, concurrency: a.concurrency,
    ...(laneStats[a.lane] || { active: 0, waiting: 0 }) }));
}

module.exports = { AGENTS, MAKER_JOBS, DISTRIBUTOR_JOBS, agentForJob,
  laneConcurrency, planWork, runParallel, agentsStatus };
