'use strict';
/* AI Civilization — 3D world sync over HTTPS (same rules as the
 * Enzonic server in ai-civilization/server/index.js).
 *
 * Why here too: the page lives on https://desihasidaily.github.io and
 * browsers block http fetches from an https page (mixed content), so
 * the Enzonic http endpoint can never be reached from the live page.
 * This GOD AI Render server is already https, so the same sync runs
 * here first; Enzonic stays as fallback.
 *
 * Stores ONE world snapshot so the same civilization can continue
 * across devices. The world only ever grows: a snapshot whose clock
 * (simTime) is older than the stored clock is rejected with 409.
 * There is deliberately NO reset/delete endpoint — a new world can
 * never replace this one.
 *
 * Persistence: the existing generic-record pattern (store.js) —
 * Supabase `jobs` table, payload.kind='civilization_world', no new
 * migration, no new paid service, no secrets in code. When Supabase
 * env is configured (production Render) the snapshot is durable
 * across restarts/redeploys. Without it (local dev) it falls back to
 * memory and resets on restart; the device localStorage copy stays
 * the primary copy either way, and the page only adopts a strictly
 * newer server snapshot, so an empty/older server can never wipe a
 * device world.
 *
 * Save lock: when CIVILIZATION_WORLD_TOKEN is set in host env, POST
 * needs header x-world-token matching it (GET stays public). The
 * token is never in public page code; owner device stores it once.
 * Until env is set, clock-monotonic + max-jump cap limit damage.
 */
const { timingSafeEqual } = require('node:crypto');
const store = require('./store');
const { config } = require('./config');

const KIND = 'civilization_world';
const BACKUP_KIND = 'civilization_world_backup';
let lastBackupClock = null;
let backupCount = 0;
const DAY_SEC = 210;   // page: 1 world day = 210 sim-seconds
const YEAR_SEC = 630;  // page: 1 life-year = 630 sim-seconds

let stored = null;       // parsed snapshot object, or null
let storedClock = null;  // its world clock in sim-seconds
let recordId = null;     // generic-record id once known
let updatedAt = null;    // ISO string of last accepted upload
let loadPromise = null;
let saveChain = Promise.resolve(); // serialise POSTs, no clock races
let lastPersistAt = 0; // Disk-IO fix: DB write max har 10 minute
const PERSIST_EVERY_MS = 10 * 60 * 1000;

function clockOf(snap) {
  if (!snap || typeof snap !== 'object') return null;
  if (typeof snap.simTime === 'number' && Number.isFinite(snap.simTime)) return snap.simTime;
  if (typeof snap.clock === 'number' && Number.isFinite(snap.clock)) return snap.clock;
  if (typeof snap.simSeconds === 'number' && Number.isFinite(snap.simSeconds)) return snap.simSeconds;
  const year = Number(snap.year != null ? snap.year : snap.worldYear);
  const day = Number(snap.day != null ? snap.day : snap.worldDay);
  if (Number.isFinite(year) && year >= 1) {
    return (year - 1) * YEAR_SEC + (Number.isFinite(day) && day >= 1 ? (day - 1) * DAY_SEC : 0);
  }
  return null;
}
const yearOf = (clock) => (clock == null ? null : Math.floor(clock / YEAR_SEC) + 1);
const dayOf = (clock) => (clock == null ? null : Math.floor(clock / DAY_SEC) + 1);

function validSnapshot(snap) {
  return !!snap && typeof snap === 'object' && !Array.isArray(snap)
    && clockOf(snap) != null && clockOf(snap) >= 0
    && (snap.agents == null || Array.isArray(snap.agents));
}

async function load() {
  if (stored) return stored;
  if (!loadPromise) {
    loadPromise = (async () => {
      try {
        const rows = await store.listRecords(KIND, 1);
        const rec = rows && rows[0];
        if (rec && validSnapshot(rec.world)) {
          // Only adopt if it is not older than what RAM already holds.
          const clock = clockOf(rec.world);
          if (storedClock == null || clock >= storedClock) {
            stored = rec.world;
            storedClock = clock;
            recordId = rec.id;
            updatedAt = rec.updatedAt || rec.createdAt || null;
          }
        }
      } catch { /* Supabase band ho toh RAM wala world chalega */ }
      return stored;
    })();
  }
  return loadPromise;
}

async function getWorld() {
  await load();
  if (!stored) return { status: 404, body: { ok: false, error: 'no world stored yet' } };
  return { status: 200, body: stored };
}

const MAX_CLOCK_JUMP = Number(process.env.CIVILIZATION_MAX_CLOCK_JUMP || 12600); // 20 world-years
function saveAuthorized(auth) {
  const want = config.civilizationWorldToken || '';
  if (!want) return true; // lock activates when owner sets env token
  const got = String((auth && auth.token) || '');
  const a = Buffer.from(got), b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}
async function saveWorldNow(snap, auth) {
  if (!saveAuthorized(auth)) {
    return { status: 401, body: { ok: false, error: 'world save locked: owner token required' } };
  }
  if (!snap || typeof snap !== 'object' || Array.isArray(snap)) {
    return { status: 400, body: { ok: false, error: 'snapshot must be a JSON object' } };
  }
  if (snap.agents != null && !Array.isArray(snap.agents)) {
    return { status: 400, body: { ok: false, error: 'snapshot.agents must be an array' } };
  }
  const clock = clockOf(snap);
  if (clock == null || clock < 0) {
    return { status: 400, body: { ok: false, error: 'snapshot has no world clock (simTime)' } };
  }
  await load();
  // Hard rule: the world never goes backwards. No reset, ever.
  if (storedClock != null && clock < storedClock) {
    return { status: 409, body: {
      ok: false,
      error: 'older world rejected: this civilization only grows',
      storedClock, storedYear: yearOf(storedClock), storedDay: dayOf(storedClock),
      incomingClock: clock,
    } };
  }
  if (storedClock != null && clock - storedClock > MAX_CLOCK_JUMP) {
    return { status: 409, body: { ok: false,
      error: 'clock jump too large rejected (possible fake world)',
      storedClock, incomingClock: clock, maxJump: MAX_CLOCK_JUMP } };
  }
  const now = new Date().toISOString();
  let persisted = false;
  // RAM har upload par update; Supabase write sirf 10 min me ek baar
  // (pehle har 60s poora world read+write = Disk IO budget kha raha tha).
  // Device copy primary hai, restart par max 10 min purana snapshot.
  const duePersist = !recordId || Date.now() - lastPersistAt >= PERSIST_EVERY_MS;
  try {
    if (duePersist) {
      if (recordId) {
        await store.patchRecord(recordId,
          { kind: KIND, world: snap, clock, createdAt: updatedAt || now });
      } else {
        const rec = await store.createRecord(KIND, { world: snap, clock, updatedAt: now });
        recordId = rec.id;
      }
      lastPersistAt = Date.now();
    }
    persisted = !!config.supabase.configured;
  } catch {
    /* Save fail ho toh bhi RAM me rakho; device copy primary hai aur
       agla 60s upload phir try karega. Jawab me persisted:false sach
       bata deta hai, jhootha dawa nahi. */
  }
  stored = snap;
  storedClock = clock;
  updatedAt = now;
  // Never-stop rotating backup: one extra copy per world-year,
  // separate records, so a corrupt main record cannot kill the
  // world. Best-effort: backup failure never blocks the save.
  if (lastBackupClock == null || clock - lastBackupClock >= YEAR_SEC) {
    try {
      await store.createRecord(BACKUP_KIND, { world: snap, clock, updatedAt: now });
      lastBackupClock = clock; backupCount++;
    } catch { /* device copy + main record still safe */ }
  }
  return { status: 200, body: {
    ok: true, worldYear: yearOf(clock), worldDay: dayOf(clock),
    clock, updatedAt, persisted,
  } };
}

function saveWorld(snap, auth) {
  const run = saveChain.then(() => saveWorldNow(snap, auth));
  saveChain = run.catch(() => {});
  return run;
}

async function listBackups() {
  try {
    const rows = await store.listRecords(BACKUP_KIND, 50);
    return (rows || []).filter(r => validSnapshot(r.world))
      .map(r => ({ clock: clockOf(r.world), year: yearOf(clockOf(r.world)),
        updatedAt: r.updatedAt || r.createdAt || null }))
      .sort((a, b) => b.clock - a.clock);
  } catch { return []; }
}
// Owner-only restore: newest backup becomes main ONLY when main is
// missing or older. Never moves the world backwards.
async function restoreFromBackup(auth) {
  if (!saveAuthorized(auth) || !config.civilizationWorldToken) {
    return { status: 401, body: { ok: false, error: 'restore locked: owner token required' } };
  }
  await load();
  let rows = [];
  try { rows = await store.listRecords(BACKUP_KIND, 50); } catch {}
  const best = (rows || []).filter(r => validSnapshot(r.world))
    .sort((a, b) => clockOf(b.world) - clockOf(a.world))[0];
  if (!best) return { status: 404, body: { ok: false, error: 'no backup found' } };
  const clock = clockOf(best.world);
  if (storedClock != null && clock <= storedClock) {
    return { status: 409, body: { ok: false,
      error: 'backup is not newer than current world; nothing restored',
      storedYear: yearOf(storedClock), backupYear: yearOf(clock) } };
  }
  stored = best.world; storedClock = clock;
  updatedAt = new Date().toISOString();
  try {
    if (recordId) await store.updateRecord(recordId, { world: stored, clock, updatedAt });
    else { const rec = await store.createRecord(KIND, { world: stored, clock, updatedAt }); recordId = rec.id; }
  } catch {}
  return { status: 200, body: { ok: true, restoredYear: yearOf(clock), clock } };
}
function civilizationWorldStatus() {
  return {
    ok: true,
    hasWorld: stored != null,
    worldYear: yearOf(storedClock),
    worldDay: dayOf(storedClock),
    updatedAt,
    persistent: !!config.supabase.configured,
    saveLockConfigured: !!config.civilizationWorldToken,
    backupsThisRun: backupCount,
    lastBackupYear: yearOf(lastBackupClock),
    note: config.supabase.configured
      ? 'World snapshot Supabase me durable hai; device copy primary hai.'
      : 'Supabase configured nahi: snapshot sirf RAM me, restart par reset. Device copy primary hai.',
  };
}

/* Test hook: RAM state saaf karo (sirf tests ke liye, route nahi hai). */
function _resetForTest() {
  stored = null; storedClock = null; recordId = null; lastBackupClock = null; backupCount = 0;
  updatedAt = null; loadPromise = null; saveChain = Promise.resolve();
  lastPersistAt = 0;
}

module.exports = {
  getWorld, saveWorld, civilizationWorldStatus, listBackups, restoreFromBackup,
  _test: { clockOf, validSnapshot, _resetForTest, saveAuthorized, MAX_CLOCK_JUMP },
};
