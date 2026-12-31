'use strict';
/**
 * 3-assistant pipeline queue (agents.js):
 * - Maker lane (concurrency 1): render wale job. Free 512 MB server par
 *   2 render saath = OOM/crash risk, isliye ek-ek — ye slow nahi, safe hai.
 * - Distributor lane (concurrency 3): upload/comments/SEO. Halka network
 *   kaam, Maker ke render ke saath-saath parallel chalta hai, isliye
 *   pehle user ka upload dusre user ke video ko nahi rokta.
 * Planner scheduler.js me hai (priority list bana kar yahan bhejta hai).
 *
 * Free instance idle par spin down hota hai: jobs Supabase me persist
 * hote hain (store.js) aur boot par resumeQueued() se wapas aate hain.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { config } = require('./config');
const store = require('./store');
const memory = require('./memory');
const { runJob } = require('./handlers');
const agents = require('./agents');
const clones = require('./clones');

const lanes = {
  maker: { pending: [], active: 0, clonesSpawnedTotal: 0, peakWorkers: 0 },
  // Voice lane (halki): render ke saath parallel 2. Maker memory par
  // ruke tab bhi voice chalta hai — sirf critical RSS par thoda wait.
  voice: { pending: [], active: 0, clonesSpawnedTotal: 0, peakWorkers: 0 },
  distributor: { pending: [], active: 0, clonesSpawnedTotal: 0, peakWorkers: 0 },
  guardian: { pending: [], active: 0, clonesSpawnedTotal: 0, peakWorkers: 0 },
};
const queuedIds = new Set();
const enqueuedAt = new Map(); // jobId -> ms, queue age/lag health ke liye
/* Scale safeguard: lane pending cap. Cap se zyada job drop nahi hota —
   store me queued rehta hai, resumeQueued baad me uthata hai. RAM me
   hazaaron id jama nahi hote jab 100 user ek saath aaye. */
const LANE_PENDING_CAPS = { maker: 50, voice: 200, distributor: 200, guardian: 100 };
function laneFull(lane) { return lanes[lane].pending.length >= (LANE_PENDING_CAPS[lane] || 200); }
// Memory guard: Node RSS zyada ho toh naya Maker (render) job queue
// me rukega, GC + temp cleanup hoga, fir dobara try. Zyada se zyada
// ~10 minute rukega — uske baad job chalega hi, hamesha atka nahi
// rahega (video late chalega, gayab nahi hoga).
const MAKER_MEMORY_WAIT_MS = 30000;
const MAKER_MEMORY_MAX_WAITS = 20;
let makerMemoryWaits = 0;
let makerMemoryTimer = null;
let makerPausedForMemory = false;
const VOICE_MEMORY_WAIT_MS = 15000;
const VOICE_MEMORY_MAX_WAITS = 8; // ~2 min max, fir voice chalega hi
let voiceMemoryWaits = 0;
let voiceMemoryTimer = null;
let voicePausedForMemory = false;

function mediaDirPath() {
  return config.mediaDir || path.join(os.tmpdir(), 'god-ai-media');
}
async function cleanupRenderTemp(maxAgeMs) {
  try {
    fs.mkdirSync(mediaDirPath(), { recursive: true });
    return await memory.cleanupTemp(mediaDirPath(), { maxAgeMs });
  } catch { return null; }
}

function enqueue(jobId, type) {
  if (queuedIds.has(jobId)) return true;
  const lane = type ? agents.agentForJob(type) : null;
  if (lane && lanes[lane]) {
    if (laneFull(lane)) return false; // store-queued, resume later
    queuedIds.add(jobId); enqueuedAt.set(jobId, Date.now());
    lanes[lane].pending.push(jobId); drain(lane); return true;
  }
  queuedIds.add(jobId); enqueuedAt.set(jobId, Date.now());
  route(jobId); return true;
}
async function route(jobId) {
  try {
    const job = await store.getJob(jobId);
    const lane = agents.agentForJob(job && job.type);
    if (laneFull(lane)) { queuedIds.delete(jobId); return; }
    if (!enqueuedAt.has(jobId)) enqueuedAt.set(jobId, Date.now());
    lanes[lane].pending.push(jobId);
    drain(lane);
  } catch {
    if (laneFull('maker')) { queuedIds.delete(jobId); return; }
    if (!enqueuedAt.has(jobId)) enqueuedAt.set(jobId, Date.now());
    lanes.maker.pending.push(jobId);
    drain('maker');
  }
}

function drain(lane) {
  const L = lanes[lane];
  // HARD cap: Maker hamesha 1, env/clone kuch bhi bole.
  if (lane === 'maker' && L.active >= 1) return;
  if (lane === 'maker' && L.pending.length && L.active === 0) {
    const mem = memory.memoryStatus();
    // 29 Dec OOM: critical RAM par zabardasti render kabhi nahi —
    // job queue me rukega, server zinda rahega. Sirf high (critical
    // se neeche) par max-wait ke baad chalega.
    const mustWait = !mem.makerAllowed &&
      (mem.pressure === 'critical' || makerMemoryWaits < MAKER_MEMORY_MAX_WAITS);
    if (mustWait) {
      makerPausedForMemory = true;
      makerMemoryWaits += 1;
      memory.tryGc();
      cleanupRenderTemp(30 * 60 * 1000).catch(() => {});
      if (!makerMemoryTimer) {
        makerMemoryTimer = setTimeout(() => {
          makerMemoryTimer = null;
          drain('maker');
        }, MAKER_MEMORY_WAIT_MS);
        makerMemoryTimer.unref?.();
      }
      return; // job queue me safe hai, crash se bachaya
    }
    makerPausedForMemory = false;
    makerMemoryWaits = 0;
  }
  if (lane === 'voice' && L.pending.length && L.active === 0) {
    const mem = memory.memoryStatus();
    if (!mem.voiceAllowed && voiceMemoryWaits < VOICE_MEMORY_MAX_WAITS) {
      voicePausedForMemory = true;
      voiceMemoryWaits += 1;
      memory.tryGc();
      if (!voiceMemoryTimer) {
        voiceMemoryTimer = setTimeout(() => {
          voiceMemoryTimer = null;
          drain('voice');
        }, VOICE_MEMORY_WAIT_MS);
        voiceMemoryTimer.unref?.();
      }
      return;
    }
    voicePausedForMemory = false;
    voiceMemoryWaits = 0;
  }
  // CLONE system: waiting job zyada ho toh assistant khud clone
  // (extra worker) banata hai, hard limit tak (clones.js). Waiting
  // khatam toh limit wapas base par — clone khud band ho jata hai.
  // Maker render par default clone 0 hai (free RAM crash rokne ke liye).
  let limit = clones.desiredWorkers(lane,
    { active: L.active, waiting: L.pending.length });
  // 29 Dec OOM: render (ffmpeg) chalte time dusri lane halki rakho —
  // 6 upload + 2 voice + render ek saath 512MB kha jata tha.
  if (lanes.maker.active > 0 && lane === 'distributor') limit = Math.min(limit, 2);
  if (lanes.maker.active > 0 && lane === 'voice') limit = Math.min(limit, 1);
  if (lanes.maker.active > 0 && lane === 'guardian') limit = Math.min(limit, 1);
  // 512MB: render ke beech dusri lane bilkul serial-band (clone bhi
  // nahi) — job queue me safe rehta hai, maker khatam hote hi
  // neeche sab lane dobara drain hoti hain. OOM loop rokna pehle.
  if (memory.SMALL_SERVER && lanes.maker.active > 0 && lane !== 'maker' && lane!=='distributor') limit = 0;
  while (L.active < limit && L.pending.length) {
    const id = L.pending.shift();
    if (L.active >= clones.BASE_WORKERS[lane]) L.clonesSpawnedTotal += 1;
    L.active += 1;
    L.peakWorkers = Math.max(L.peakWorkers, L.active);
    processJob(id).finally(async () => {
      L.active -= 1;
      queuedIds.delete(id); enqueuedAt.delete(id);
      if (lane === 'maker') {
        // Render ke bache intermediate temp saaf + GC ki koshish,
        // taaki agla job saaf RAM/disk se shuru ho.
        await cleanupRenderTemp(30 * 60 * 1000);
        memory.tryGc();
      }
      drain(lane);
      if (lane === 'maker') {
        // Render khatam: ruki hui lane ab chal sakti hain.
        drain('distributor'); drain('voice'); drain('guardian');
      }
    });
  }
}

const PREMAKE_TYPES = new Set(['premake_video', 'daily_autopilot']);
function roleAllows(type) {
  return config.workerRole !== 'premake' || PREMAKE_TYPES.has(type);
}

async function processJob(id) {
  const job = await store.getJob(id);
  if (!job || job.status === 'cancelled' || job.status === 'done') return;
  // Lightning premake worker: dusre type ke job Render ke liye chhodo,
  // claim bhi mat karo (job queued safe rehta hai).
  if (!roleAllows(job.type)) return;
  const attempts = (job.attempts || 0) + 1;
  // Atomic claim: Render + Lightning dono ek hi job uthaye toh sirf
  // ek jeetega; haarne wala chup-chaap skip (double upload band).
  const claimed = await store.claimJob(id, attempts);
  if (!claimed) return;
  try {
    const result = await runJob({ ...job, attempts });
    await store.updateJob(id, { status: 'done', result });
    // Turso topic-history mirror (env-gated, fail-open, email hashed):
    // Render + Lightning dono ka premake history ek jagah dikhega.
    if (PREMAKE_TYPES.has(job.type)) {
      require('./turso').recordJobTopic({
        email: (job.payload || {}).email, type: job.type,
        date: (job.payload || {}).date,
        title: result && result.title }).catch(() => {});
    }
  } catch (err) {
    const message = String(err && err.message || err).slice(0, 500);
    if (attempts < (job.maxAttempts || config.queue.maxAttempts)) {
      await store.updateJob(id, { status: 'queued', error: message });
      const backoffMs = Math.min(60000, 2000 * 2 ** (attempts - 1));
      setTimeout(() => enqueue(id, job.type), backoffMs).unref?.();
    } else {
      await store.updateJob(id, { status: 'failed', error: message });
    }
  }
}

// On boot, pick up anything left queued (e.g. after a free-tier restart).
async function resumeQueued() {
  try {
    const jobs = await store.listJobs({ status: 'queued', limit: 100 });
    jobs.filter((j) => roleAllows(j.type))
      .forEach((j) => enqueue(j.id, j.type));
    // 29 Dec: OOM/restart leaves jobs 'running' forever (maker idle,
    // users waiting). On boot, stale running maker jobs are orphans
    // from the dead process — requeue them (not civilization records).
    let revived = 0;
    const running = await store.listJobs({ status: 'running', limit: 50 }).catch(() => []);
    const cutoff = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    for (const j of running) {
      const age = Date.now() - (Date.parse(j.updatedAt || j.createdAt) || 0);
      if (age > 15 * 60 * 1000 && j.type !== 'problem_solver' &&
          !(j.payload && j.payload.kind) && roleAllows(j.type)) {
        // Atomic: dusra server pehle revive kar chuka ho toh hum skip.
        const won = await store.requeueStaleRunning(j.id, cutoff)
          .catch(() => false);
        if (won) { enqueue(j.id, j.type); revived += 1; }
      }
    }
    return jobs.length + revived;
  } catch {
    return 0; // store not ready yet; API still serves
  }
}

function oldestPendingAgeSec(lane) {
  const ids = lane ? lanes[lane].pending
    : Object.values(lanes).flatMap((v) => v.pending);
  let oldest = null;
  for (const id of ids) { const t = enqueuedAt.get(id);
    if (t && (!oldest || t < oldest)) oldest = t; }
  return oldest ? Math.round((Date.now() - oldest) / 1000) : 0;
}
function queueAgeSec() {
  return { oldestSec: oldestPendingAgeSec(null),
    perLane: Object.fromEntries(Object.keys(lanes)
      .map((k) => [k, oldestPendingAgeSec(k)])),
    lagAlert: oldestPendingAgeSec(null) > 1800 };
}
function laneStats() {
  return Object.fromEntries(Object.entries(lanes).map(([k, v]) =>
    [k, { active: v.active, waiting: v.pending.length,
      oldestWaitingSec: oldestPendingAgeSec(k),
      clonesActive: clones.activeClones(k, v.active),
      cloneLimit: clones.cloneLimit(k), maxWorkers: clones.maxWorkers(k),
      clonesSpawnedTotal: v.clonesSpawnedTotal, peakWorkers: v.peakWorkers,
      pendingCap: LANE_PENDING_CAPS[k] || 200,
      ...(k === 'maker' ? { memoryPaused: makerPausedForMemory,
        memoryWaits: makerMemoryWaits } : {}) }]));
}

/** Backpressure status (health): pressure level, kaun si lane ruki
 * hai, naya render/voice job abhi chalega ya queue me rukega, aur
 * voice cache hit-rate. Koi secret/personal data nahi. */
function backpressureStatus() {
  const mem = memory.memoryStatus();
  const stats = laneStats();
  let voiceCache = null;
  try { voiceCache = require('./voice').voiceCacheStatus(); } catch { /* ignore */ }
  return {
    level: mem.pressure, // ok | warn | high | critical
    rssMb: mem.rssMb, limitMb: mem.limitMb, headroomMb: mem.headroomMb,
    thresholds: mem.thresholds,
    render: { active: stats.maker.active, waiting: stats.maker.waiting,
      maxWorkers: 1, pausedForMemory: makerPausedForMemory,
      acceptNow: mem.makerAllowed && stats.maker.active === 0,
      queuedNotDropped: true },
    voice: { active: stats.voice.active, waiting: stats.voice.waiting,
      maxWorkers: stats.voice.maxWorkers,
      pausedForMemory: voicePausedForMemory,
      acceptNow: mem.voiceAllowed, cache: voiceCache },
    distributor: { active: stats.distributor.active,
      waiting: stats.distributor.waiting },
    note: 'Render 1-ek karke + memory guard se queue me ruk sakta hai, ' +
      'drop nahi hota. Voice alag halki lane me parallel chalta hai.',
  };
}

module.exports = { enqueue, resumeQueued, roleAllows, PREMAKE_TYPES, laneStats, queueAgeSec, cleanupRenderTemp,
  backpressureStatus,
  _test: { lanes, drain, laneFull, LANE_PENDING_CAPS, queuedIds,
    setMakerMemoryWaits(n) { makerMemoryWaits = n; },
    getMakerMemoryWaits: () => makerMemoryWaits } };
