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
  distributor: { pending: [], active: 0, clonesSpawnedTotal: 0, peakWorkers: 0 },
  guardian: { pending: [], active: 0, clonesSpawnedTotal: 0, peakWorkers: 0 },
};
const queuedIds = new Set();
// Memory guard: Node RSS zyada ho toh naya Maker (render) job queue
// me rukega, GC + temp cleanup hoga, fir dobara try. Zyada se zyada
// ~10 minute rukega — uske baad job chalega hi, hamesha atka nahi
// rahega (video late chalega, gayab nahi hoga).
const MAKER_MEMORY_WAIT_MS = 30000;
const MAKER_MEMORY_MAX_WAITS = 20;
let makerMemoryWaits = 0;
let makerMemoryTimer = null;
let makerPausedForMemory = false;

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
  if (queuedIds.has(jobId)) return;
  queuedIds.add(jobId);
  // Type pata ho toh seedha sahi lane; nahi toh job padh kar decide hoga.
  const lane = type ? agents.agentForJob(type) : null;
  if (lane && lanes[lane]) { lanes[lane].pending.push(jobId); drain(lane); }
  else route(jobId);
}
async function route(jobId) {
  try {
    const job = await store.getJob(jobId);
    const lane = agents.agentForJob(job && job.type);
    lanes[lane].pending.push(jobId);
    drain(lane);
  } catch {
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
    if (!mem.makerAllowed && makerMemoryWaits < MAKER_MEMORY_MAX_WAITS) {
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
  // CLONE system: waiting job zyada ho toh assistant khud clone
  // (extra worker) banata hai, hard limit tak (clones.js). Waiting
  // khatam toh limit wapas base par — clone khud band ho jata hai.
  // Maker render par default clone 0 hai (free RAM crash rokne ke liye).
  const limit = clones.desiredWorkers(lane,
    { active: L.active, waiting: L.pending.length });
  while (L.active < limit && L.pending.length) {
    const id = L.pending.shift();
    if (L.active >= clones.BASE_WORKERS[lane]) L.clonesSpawnedTotal += 1;
    L.active += 1;
    L.peakWorkers = Math.max(L.peakWorkers, L.active);
    processJob(id).finally(async () => {
      L.active -= 1;
      queuedIds.delete(id);
      if (lane === 'maker') {
        // Render ke bache intermediate temp saaf + GC ki koshish,
        // taaki agla job saaf RAM/disk se shuru ho.
        await cleanupRenderTemp(30 * 60 * 1000);
        memory.tryGc();
      }
      drain(lane);
    });
  }
}

async function processJob(id) {
  const job = await store.getJob(id);
  if (!job || job.status === 'cancelled' || job.status === 'done') return;
  const attempts = (job.attempts || 0) + 1;
  await store.updateJob(id, { status: 'running', attempts, error: null });
  try {
    const result = await runJob({ ...job, attempts });
    await store.updateJob(id, { status: 'done', result });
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
    jobs.forEach((j) => enqueue(j.id, j.type));
    return jobs.length;
  } catch {
    return 0; // store not ready yet; API still serves
  }
}

function laneStats() {
  return Object.fromEntries(Object.entries(lanes).map(([k, v]) =>
    [k, { active: v.active, waiting: v.pending.length,
      clonesActive: clones.activeClones(k, v.active),
      cloneLimit: clones.cloneLimit(k), maxWorkers: clones.maxWorkers(k),
      clonesSpawnedTotal: v.clonesSpawnedTotal, peakWorkers: v.peakWorkers,
      ...(k === 'maker' ? { memoryPaused: makerPausedForMemory,
        memoryWaits: makerMemoryWaits } : {}) }]));
}

module.exports = { enqueue, resumeQueued, laneStats, cleanupRenderTemp,
  _test: { lanes, drain,
    setMakerMemoryWaits(n) { makerMemoryWaits = n; },
    getMakerMemoryWaits: () => makerMemoryWaits } };
