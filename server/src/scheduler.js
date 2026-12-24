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
  const users = await store.listUsers(500);
  const queued = [];
  for (const user of users) {
    if (!user.activated) continue;
    const schedule = await store.getSchedule(user.email);
    if (!schedule || schedule.active === false) continue;
    const { date } = istParts(now, schedule.timezone || 'Asia/Kolkata');
    const target = premakeTarget(schedule, now);
    if (target) {
      const job = await store.createJob({ type: 'premake_video',
        payload: { email: user.email, date: target, schedule } });
      await store.saveSchedule(user.email, { premadeFor: target });
      queued.push({ email: user.email, jobId: job.id, date: target, type: 'premake_video' });
    }
    if (!isDue(schedule, now)) continue;
    const job = await store.createJob({ type: 'daily_autopilot',
      payload: { email: user.email, date, schedule } });
    await store.saveSchedule(user.email, { lastRunDate: date });
    queued.push({ email: user.email, jobId: job.id, date, type: 'daily_autopilot' });
  }
  return queued;
}

let timer = null;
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
}
function stop() { if (timer) clearInterval(timer); timer = null; }

module.exports = { istParts, isDue, premakeTarget, addDays, tick, start, stop };
