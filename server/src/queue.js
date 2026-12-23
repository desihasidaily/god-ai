'use strict';
/**
 * In-process job queue with concurrency + retry/backoff.
 * Good enough for a free Render instance. Limits to know:
 * - Free instances spin down when idle: queued in-memory work pauses.
 *   Persist jobs in Supabase (store.js does) and re-enqueue on boot,
 *   or move to a cron/worker when traffic grows.
 * - On Vercel serverless there is no long-running worker: jobs are
 *   recorded, and a scheduled invocation must drain them.
 */
const { config } = require('./config');
const store = require('./store');
const { runJob } = require('./handlers');

const pending = [];
let active = 0;

function enqueue(jobId) {
  if (!pending.includes(jobId)) pending.push(jobId);
  drain();
}

async function drain() {
  while (active < config.queue.concurrency && pending.length) {
    const id = pending.shift();
    active += 1;
    processJob(id).finally(() => { active -= 1; drain(); });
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
      setTimeout(() => enqueue(id), backoffMs).unref?.();
    } else {
      await store.updateJob(id, { status: 'failed', error: message });
    }
  }
}

// On boot, pick up anything left queued (e.g. after a free-tier restart).
async function resumeQueued() {
  try {
    const jobs = await store.listJobs({ status: 'queued', limit: 100 });
    jobs.forEach((j) => enqueue(j.id));
    return jobs.length;
  } catch {
    return 0; // store not ready yet; API still serves
  }
}

module.exports = { enqueue, resumeQueued };
