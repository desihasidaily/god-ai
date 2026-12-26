'use strict';
/**
 * Assistant CLONE system — workload badhe toh assistant khud apne clone
 * banata hai, kaam bant jata hai. Kaam kam ho toh clone khud band
 * (scale-down) ho jata hai. HARD LIMIT ke sath, taaki free server
 * (512 MB) crash na ho:
 *
 *   Distributor (upload/comments, halka network kaam):
 *     base 3 worker + max 3 clone = total 6 tak.
 *   Guardian (problem check, halka):
 *     base 1 + max 1 clone = total 2 tak.
 *   Maker (video render, BHAARI):
 *     base 1 + 0 clone. Ek render hi free server ki RAM kha jata hai;
 *     2 render saath = crash/OOM, video aur slow. Bada server mile
 *     toh owner env GOD_MAKER_CLONES=1..2 set karke clone on kar
 *     sakta hai (hard cap total 3).
 *   Planner: pehle se 8 parallel check karta hai, clone ki zarurat nahi.
 *
 * Clone matlab: usi assistant ka ek aur worker (async task) jo queue
 * se agla job utha kar saath-saath karta hai. Fake nahi hai — sach me
 * parallel chalta hai, isliye upload/comments jaldi khatam hote hain.
 * Env se limit badal sakte ho, lekin hard cap se upar kabhi nahi:
 *   GOD_DISTRIBUTOR_CLONES, GOD_GUARDIAN_CLONES, GOD_MAKER_CLONES
 */
const HARD_CAPS = { distributor: 6, guardian: 2, maker: 3, planner: 8 };
const BASE_WORKERS = { distributor: 3, guardian: 1, maker: 1, planner: 8 };
const DEFAULT_CLONES = { distributor: 3, guardian: 1, maker: 0, planner: 0 };

function envClones(lane, env = process.env) {
  const raw = env[`GOD_${lane.toUpperCase()}_CLONES`];
  if (raw === undefined || raw === '') return DEFAULT_CLONES[lane] || 0;
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n < 0) return DEFAULT_CLONES[lane] || 0;
  // Hard cap: base + clone kabhi cap se upar nahi, env kuch bhi bole.
  return Math.min(n, HARD_CAPS[lane] - BASE_WORKERS[lane]);
}

function cloneLimit(lane, env) {
  if (!(lane in BASE_WORKERS)) return 0;
  return envClones(lane, env);
}
function maxWorkers(lane, env) {
  if (!(lane in BASE_WORKERS)) return 1;
  return BASE_WORKERS[lane] + cloneLimit(lane, env);
}

/**
 * Kitne worker abhi chal sakte hain (pure function, testable):
 * waiting job hai toh clone banao (limit tak), waiting nahi toh sirf
 * base worker — clone khud band ho jata hai.
 */
function desiredWorkers(lane, { active = 0, waiting = 0 } = {}, env) {
  const base = BASE_WORKERS[lane] || 1;
  const max = maxWorkers(lane, env);
  const wanted = active + waiting; // jitna kaam hai utne worker
  return Math.max(base, Math.min(max, wanted));
}
/** Abhi kitne clone chal rahe hain (base se upar wale worker). */
function activeClones(lane, active = 0) {
  return Math.max(0, active - (BASE_WORKERS[lane] || 1));
}

function clonesStatus(laneStats = {}, env) {
  return Object.keys(BASE_WORKERS).map((lane) => {
    const s = laneStats[lane] || { active: 0, waiting: 0 };
    return { lane, baseWorkers: BASE_WORKERS[lane],
      cloneLimit: cloneLimit(lane, env), maxWorkers: maxWorkers(lane, env),
      activeWorkers: s.active || 0, waiting: s.waiting || 0,
      clonesActive: activeClones(lane, s.active || 0),
      clonesSpawnedTotal: s.clonesSpawnedTotal || 0,
      peakWorkers: s.peakWorkers || 0 };
  });
}

module.exports = { HARD_CAPS, BASE_WORKERS, DEFAULT_CLONES, cloneLimit,
  maxWorkers, desiredWorkers, activeClones, clonesStatus };
