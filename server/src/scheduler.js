'use strict';
/**
 * Daily scheduler: default 18:30 Asia/Kolkata per activated user.
 * Free-tier reality: Render free spins down when idle, so an in-process
 * timer alone can miss 18:30. Two wakes cover it, both free:
 *   1) in-process tick every 60s while the instance is awake;
 *   2) POST /api/cron/tick (x-cron-secret) from a free external cron
 *      (e.g. cron-job.org every 10 min) — the ping also wakes Render.
 * A run is due when local time >= postTime and lastRunDate != today,
 * so a late wake still posts that day, exactly once.
 * Premake: at premakeTime (20:00 IST) tomorrow's video is rendered
 * ready and uploaded to YouTube private scheduled for 18:30 IST;
 * 18:30 daily_autopilot reuses
 * it. Missed premake catches up for today before post time.
 */
const store = require('./store');
const agents = require('./agents');
const guardian = require('./guardian');
const memory = require('./memory');

function istParts(date = new Date(), timezone = 'Asia/Kolkata') {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false });
  const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

function isDue(schedule, now = new Date()) {
  if (!schedule || schedule.active === false) return false;
  const [h, m] = String(schedule.postTime || '18:30').split(':').map(Number);
  const { date, minutes } = istParts(now, schedule.timezone || 'Asia/Kolkata');
  return minutes >= h * 60 + (m || 0) && schedule.lastRunDate !== date;
}

function addDays(dateStr, days) {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function minutesOf(hhmm, fallback) {
  const [h, m] = String(hhmm || fallback).split(':').map(Number);
  return h * 60 + (m || 0);
}
/** Which date's video should be premade right now (null = none).
 * 20:00 IST -> tomorrow's video ready today. If that was missed (server
 * asleep), catch up for today any time before post time, so the 18:30
 * upload still uses a ready video instead of rendering at post time. */
function premakeTarget(schedule, now = new Date()) {
  if (!schedule || schedule.active === false) return null;
  const { date, minutes } = istParts(now, schedule.timezone || 'Asia/Kolkata');
  const post = minutesOf(schedule.postTime, '18:30');
  const premake = minutesOf(schedule.premakeTime, '20:00');
  let target = null;
  if (minutes < post && schedule.lastRunDate !== date) target = date;
  else if (minutes >= premake) target = addDays(date, 1);
  if (!target || schedule.premadeFor === target) return null;
  return target;
}

async function tick(now = new Date()) {
  const users = (await store.listUsers(500)).filter((u) => u.activated);
  // PLANNER assistant: users ke schedule 8-8 ke batch me parallel
  // padho — 500 user ek saath = 500 fetch + JSON ek hi pal me RAM
  // me, free server par wahi dabav tha. Batch se tez bhi, halka bhi.
  const entries = [];
  for (let i = 0; i < users.length; i += 8) {
    entries.push(...await Promise.all(users.slice(i, i + 8).map(async (user) => {
      const schedule = await store.getSchedule(user.email).catch(() => null);
      if (!schedule || schedule.active === false) return null;
      const { date } = istParts(now, schedule.timezone || 'Asia/Kolkata');
      return { email: user.email, schedule, date,
        dueToday: isDue(schedule, now),
        premakeTarget: premakeTarget(schedule, now) };
    })));
  }
  // Planner priority list: aaj ka post pehle, kal ka premake baad me.
  // Yahi GOD AI ka reminder hai — kiska video, kab, kyun.
  // CONTENT AGENT 3-din analytics sweep: pending entry due ho gayi
  // ho toh content_analytics job (Distributor lane, halka). Ek din
  // me ek entry ek hi baar (lastCheck guard), duplicate nahi.
  const queuedAnalytics = [];
  for (const e of entries.filter(Boolean)) {
    const pending = e.schedule.contentAgent?.pendingAnalytics || [];
    for (const entry of pending) {
      if (!entry.analyticsDue || entry.analyticsDue > e.date) continue;
      if (entry.lastCheck === e.date) continue;
      const job = await store.createJob({ type: 'content_analytics',
        payload: { email: e.email, date: entry.date,
          plannedBy: 'content_agent' } });
      queuedAnalytics.push({ email: e.email, jobId: job.id,
        date: entry.date, type: 'content_analytics',
        agent: 'distributor', plannedBy: 'content_agent',
        reason: '3 din baad analytics: hit=remake, flop=lesson' });
      break; // ek user, ek din, ek analytics job
    }
  }
  const plan = agents.planWork(entries.filter(Boolean));
  const byEmail = new Map(entries.filter(Boolean).map((e) => [e.email, e]));
  const queued = [];
  for (const item of plan) {
    const entry = byEmail.get(item.email);
    const job = await store.createJob({ type: item.type,
      payload: { email: item.email, date: item.date, schedule: entry.schedule,
        plannedBy: 'planner', planReason: item.reason, priority: item.priority } });
    if (item.type === 'premake_video') {
      await store.saveSchedule(item.email, { premadeFor: item.date });
    } else {
      await store.saveSchedule(item.email, { lastRunDate: item.date });
    }
    queued.push({ email: item.email, jobId: job.id, date: item.date,
      type: item.type, agent: item.agent, plannedBy: 'planner',
      reason: item.reason });
  }
  return [...queuedAnalytics, ...queued];
}

let timer = null;
let guardianTimer = null;
function start(onJobs) {
  if (timer) return;
  const run = async () => {
    try {
      const queued = await tick();
      if (queued.length && onJobs) onJobs(queued);
    } catch { /* store not ready; next tick retries */ }
  };
  timer = setInterval(run, 60 * 1000);
  timer.unref?.();
  run();
  // GUARDIAN Assistant: har 15 minute khud problem check/solve.
  // Pehla round 60s baad (boot ke kaam se takraye nahi).
  const guardianRun = async () => {
    // RAM dabav (render chal raha) ho toh guardian sweep agle round
    // par — 29 Dec OOM ke baad bhari kaam ek saath nahi.
    const p = memory.memoryStatus().pressure;
    if (p === 'high' || p === 'critical') return;
    try {
      await guardian.runGuardian({
        enqueue: (id, type) => { if (onJobs) onJobs([{ jobId: id, type }]); },
        enableTransferSweep: true, // copy-first Telegram, fir server delete
        scheduler: module.exports });
    } catch { /* agla round phir try karega */ }
  };
  guardianTimer = setInterval(guardianRun, 15 * 60 * 1000);
  guardianTimer.unref?.();
  setTimeout(guardianRun, 60 * 1000).unref?.();
}
function stop() {
  if (timer) clearInterval(timer); timer = null;
  if (guardianTimer) clearInterval(guardianTimer); guardianTimer = null;
}

module.exports = { istParts, isDue, premakeTarget, addDays, tick, start, stop };
