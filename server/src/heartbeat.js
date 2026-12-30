'use strict';
/**
 * Lightning premake worker heartbeat via Upstash (free, shared).
 * Premake worker har 60s me timestamp likhta hai (TTL 300s);
 * main server har 60s me padhta hai. /health me lightningWorker
 * tabhi true hoga jab heartbeat fresh hai — obtained/joined ka
 * jhootha claim nahi, serving ka saboot.
 * Fail-open: Upstash na ho toh status alive:false, kuch break nahi.
 */
const cache = require('./cache');

const KEY = 'god:lightning:heartbeat';
const FRESH_MS = 5 * 60 * 1000;
let lastSeenAt = 0;
let started = false;

async function beat(memoryLimitMb) {
  return cache.setJSON(KEY, { at: Date.now(), role: 'premake',
    memoryLimitMb: Number(memoryLimitMb) || null }, 300);
}

async function poll() {
  const v = await cache.getJSON(KEY);
  if (v && Number(v.at)) lastSeenAt = Number(v.at);
  return status();
}

function status(now = Date.now()) {
  const ageMs = lastSeenAt ? now - lastSeenAt : null;
  return { alive: ageMs !== null && ageMs < FRESH_MS,
    ageSec: ageMs === null ? null : Math.round(ageMs / 1000),
    lastSeenAt: lastSeenAt ? new Date(lastSeenAt).toISOString() : null };
}

function start({ role, memoryLimitMb } = {}) {
  if (started) return;
  started = true;
  const tick = () => {
    if (role === 'premake') beat(memoryLimitMb).catch(() => {});
    poll().catch(() => {});
  };
  tick();
  setInterval(tick, 60 * 1000).unref?.();
}

module.exports = { beat, poll, status, start, KEY, FRESH_MS,
  _setLastSeen: (t) => { lastSeenAt = Number(t) || 0; } };
