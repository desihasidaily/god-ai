'use strict';
/**
 * Daily scheduler: default 18:30 Asia/Kolkata per activated user.
 * Free-tier reality: Render free spins down when idle, so an in-process
 * timer alone can miss 18:30. Two wakes cover it, both free:
 *  1) in-process tick every 60s while the instance is awake;
 *  2) POST /api/cron/tick (x-cron-secret) from a free external cron
 *     (e.g. cron-job.org every 10 min) — the ping also wakes Render.
 * A run is due when local time >= postTime and lastRunDate != today,
 * so a late wake still posts that day, exactly once.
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

async function tick(now = new Date()) {
  const users = await store.listUsers(500);
  const queued = [];
  for (const user of users) {
    if (!user.activated) continue;
    const schedule = await store.getSchedule(user.email);
    if (!schedule || schedule.active === false) continue;
    const { date, minutes } = istParts(now, schedule.timezone || 'Asia/Kolkata');
    if (isDue(schedule, now)) {
      const job = await store.createJob({ type: 'daily_autopilot',
        payload: { email: user.email, date, schedule } });
      await store.saveSchedule(user.email, { lastRunDate: date });
      queued.push({ email: user.email, jobId: job.id, date });
    }
    // Premake tomorrow's video from 20:00 local time, once per day.
    if (minutes >= 20 * 60) {
      const d = new Date(`${date}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + 1);
      const tomorrow = d.toISOString().slice(0, 10);
      if (schedule.premadeFor !== tomorrow) {
        const job = await store.createJob({ type: 'make_video',
          payload: { email: user.email, premakeFor: tomorrow } });
        await store.saveSchedule(user.email, { premadeFor: tomorrow });
        queued.push({ email: user.email, jobId: job.id, date: tomorrow, premakeFor: tomorrow });
      }
    }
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

module.exports = { istParts, isDue, tick, start, stop };
