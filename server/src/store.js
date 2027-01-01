'use strict';
/**
 * Job store.
 * - If SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are set, jobs persist in
 *   the `jobs` table (see supabase/schema.sql) via Supabase REST.
 * - Otherwise an in-memory store is used so local dev / first deploy works
 *   with zero setup. Memory resets on restart — not for production data.
 * The service-role key bypasses RLS: keep it server-only, never in browser.
 */
const { randomUUID } = require('node:crypto');
const { config } = require('./config');

const memory = new Map();

async function supabase(path, options = {}) {
  const res = await fetch(`${config.supabase.url}/rest/v1/${path}`, {
    // Hang fix: bina timeout ke atka Supabase call scheduler/guardian/
    // queue lane ko hamesha ke liye rok deta tha. 10s me fail, retry hoga.
    signal: options.signal || AbortSignal.timeout(10000),
    ...options,
    headers: {
      apikey: config.supabase.serviceRoleKey,
      Authorization: `Bearer ${config.supabase.serviceRoleKey}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...(options.headers || {}),
    },
  });
  if (!res.ok) throw new Error(`Supabase ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

const toRow = (j) => ({
  id: j.id, user_id: j.userId || null, type: j.type, status: j.status,
  payload: j.payload || {}, result: j.result || null, error: j.error || null,
  attempts: j.attempts || 0, max_attempts: j.maxAttempts || 3,
  run_at: j.runAt || new Date().toISOString(),
});
const fromRow = (r) => ({
  id: r.id, userId: r.user_id, type: r.type, status: r.status,
  payload: r.payload, result: r.result, error: r.error,
  attempts: r.attempts, maxAttempts: r.max_attempts,
  runAt: r.run_at, createdAt: r.created_at, updatedAt: r.updated_at,
});

async function createJob({ type, payload = {}, userId = null, runAt = null }) {
  const job = {
    id: randomUUID(), userId, type, status: 'queued', payload,
    result: null, error: null, attempts: 0,
    maxAttempts: config.queue.maxAttempts,
    runAt: runAt || new Date().toISOString(),
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  if (config.supabase.configured) {
    const [row] = await supabase('jobs', { method: 'POST', body: JSON.stringify(toRow(job)) });
    return fromRow(row);
  }
  memory.set(job.id, job);
  return job;
}

async function getJob(id) {
  if (config.supabase.configured) {
    const rows = await supabase(`jobs?id=eq.${encodeURIComponent(id)}&select=*`);
    return rows && rows[0] ? fromRow(rows[0]) : null;
  }
  return memory.get(id) || null;
}

async function listJobs({ status, limit = 50 } = {}) {
  const capped = Math.min(200, Math.max(1, Number(limit) || 50));
  if (config.supabase.configured) {
    const filter = status ? `&status=eq.${encodeURIComponent(status)}` : '';
    // 29 Dec OOM: civilization world backups (huge payload, every 15m)
    // were inside every listJobs(200) — Node RAM + Supabase timeout.
    const noCiv = '&or=(payload->>kind.is.null,payload->>kind.neq.civilization_world_backup)';
    const rows = await supabase(`jobs?select=*&order=created_at.desc&limit=${capped}${filter}${noCiv}`);
    return rows.map(fromRow);
  }
  return [...memory.values()]
    .filter((j) => !status || j.status === status)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, capped);
}

async function listJobsByEmail(email, { status = null, limit = 50 } = {}) {
  const wanted = String(email || '').trim().toLowerCase();
  if (!wanted) return [];
  const capped = Math.min(200, Math.max(1, Number(limit) || 50));
  if (config.supabase.configured) {
    const filter = status ? '&status=eq.' + encodeURIComponent(status) : '';
    const rows = await supabase('jobs?select=*&order=created_at.desc&limit=' + capped + filter + '&payload->>email=eq.' + encodeURIComponent(wanted));
    return rows.map(fromRow);
  }
  return [...memory.values()]
    .filter((j) => String((j.payload && j.payload.email) || '').trim().toLowerCase() === wanted && (!status || j.status === status))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, capped);
}

async function updateJob(id, patch) {
  if (config.supabase.configured) {
    // Disk-IO fix (29 Dec): pehle har update par poora job GET + poora
    // payload/result dobara PATCH hota tha. Ab sirf badle hue column
    // likhte hain, bina pehle padhe — WAL/IO bahut kam.
    const col = { userId: 'user_id', type: 'type', status: 'status',
      payload: 'payload', result: 'result', error: 'error',
      attempts: 'attempts', maxAttempts: 'max_attempts', runAt: 'run_at' };
    const body = {};
    for (const [k, v] of Object.entries(patch || {})) {
      if (col[k]) body[col[k]] = v;
    }
    if (!Object.keys(body).length) return getJob(id);
    const rows = await supabase(`jobs?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH', body: JSON.stringify(body),
    });
    return rows && rows[0] ? fromRow(rows[0]) : null;
  }
  const current = memory.get(id);
  if (!current) return null;
  const next = { ...current, ...patch, updatedAt: new Date().toISOString() };
  memory.set(id, next);
  return next;
}


/* ---- Atomic job claim (30 Dec 2026, Lightning premake worker) ----
   Two servers (Render API + Lightning 16GB premake) share one jobs
   table. claimJob PATCHes only while status='queued', so exactly one
   server wins a job; the loser gets null and skips — no double
   render, no double upload. Memory store: same check, single process. */
async function claimJob(id, attempts) {
  if (config.supabase.configured) {
    const rows = await supabase(
      `jobs?id=eq.${encodeURIComponent(id)}&status=eq.queued`,
      { method: 'PATCH',
        body: JSON.stringify({ status: 'running', attempts, error: null }) });
    return rows && rows[0] ? fromRow(rows[0]) : null;
  }
  const current = memory.get(id);
  if (!current || current.status !== 'queued') return null;
  const next = { ...current, status: 'running', attempts, error: null,
    updatedAt: new Date().toISOString() };
  memory.set(id, next);
  return next;
}

/* Stale-running revival, atomic: only requeue if the row is STILL
   running and untouched since cutoff (touch_updated_at trigger keeps
   updated_at fresh on every write, so a live long render on the other
   server is never stolen). Returns true only for the winning server. */
async function requeueStaleRunning(id, cutoffIso) {
  if (config.supabase.configured) {
    const rows = await supabase(
      `jobs?id=eq.${encodeURIComponent(id)}&status=eq.running` +
      `&updated_at=lt.${encodeURIComponent(cutoffIso)}`,
      { method: 'PATCH',
        body: JSON.stringify({ status: 'queued', attempts: 0, error: null }) });
    return Boolean(rows && rows[0]);
  }
  const current = memory.get(id);
  if (!current || current.status !== 'running') return false;
  if ((Date.parse(current.updatedAt || current.createdAt) || 0) >=
      Date.parse(cutoffIso)) return false;
  memory.set(id, { ...current, status: 'queued', attempts: 0, error: null,
    updatedAt: new Date().toISOString() });
  return true;
}

/* ---- GOD AI users / activation ----
   Preferred storage: public.god_users (supabase/002_god_users.sql).
   Until that migration is run, records fall back to the existing jobs
   table as done rows with payload.kind='god_user', so activation is
   really persisted on the currently deployed database, not faked. */
const memoryUsers = new Map();
const cleanEmail = (e) => String(e || '').trim().toLowerCase();

async function saveUserRecord(user) {
  if (!config.supabase.configured) { memoryUsers.set(user.email, user); return user; }
  try {
    const [row] = await supabase('god_users?on_conflict=email', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify({
        email: user.email, name: user.name || null, activated: user.activated,
        connections: user.connections || {}, language: user.language || null,
        niche: user.niche || null, settings: user.settings || {}, updated_at: new Date().toISOString(),
      }),
    });
    return { email: row.email, name: row.name, activated: row.activated,
      connections: row.connections || {}, language: row.language, niche: row.niche, settings: row.settings || {},
      createdAt: row.created_at, updatedAt: row.updated_at, storage: 'god_users' };
  } catch (e) {
    // god_users table not created yet -> persist in jobs table.
    await supabase('jobs', { method: 'POST', body: JSON.stringify({
      id: randomUUID(), user_id: null, type: 'daily_autopilot', status: 'done',
      payload: { kind: 'god_user', ...user }, result: { stored: 'jobs_fallback' },
      attempts: 0, max_attempts: 1, run_at: new Date().toISOString(),
    }) });
    return { ...user, storage: 'jobs_fallback (run supabase/002_god_users.sql)' };
  }
}

async function listUsers(limit = 200) {
  if (!config.supabase.configured) return [...memoryUsers.values()];
  try {
    const rows = await supabase('god_users?select=email,name,activated,connections,language,niche,settings,created_at,updated_at' +
      `&order=created_at.desc&limit=${limit}`);
    const users = rows.map((r) => ({ email: r.email, name: r.name, activated: r.activated,
      connections: r.connections || {}, language: r.language, niche: r.niche, settings: r.settings || {},
      createdAt: r.created_at, updatedAt: r.updated_at, storage: 'god_users' }));
    // Merge jobs_fallback rows — sirf god_user kind, max 50.
    // (Pehle har minute 500 bade payload scan hote the = Disk IO/egress.)
    try { const jr = await supabase('jobs?select=payload,created_at&payload->>kind=eq.god_user&order=created_at.desc&limit=50');
      const seen = new Set(users.map(u=>u.email));
      for (const r of jr||[]) { const u=r.payload; if(u&&u.kind==='god_user'&&u.email&&!seen.has(u.email)){seen.add(u.email);users.push({...u,createdAt:r.created_at,storage:'jobs_fallback'});} }
    } catch(e) {}
    return users.slice(0, limit);
  } catch (e) {
    const rows = await supabase('jobs?select=payload,created_at&payload->>kind=eq.god_user&order=created_at.desc&limit=200');
    const byEmail = new Map();
    for (const r of rows || []) {
      const u = r.payload;
      if (u && u.kind === 'god_user' && u.email && !byEmail.has(u.email)) {
        byEmail.set(u.email, { ...u, createdAt: r.created_at, storage: 'jobs_fallback' });
      }
    }
    return [...byEmail.values()].slice(0, limit);
  }
}

async function getUser(email) {
  const em = cleanEmail(email);
  if (!em) return null;
  if (!config.supabase.configured) return memoryUsers.get(em) || null;
  // Direct ek-row query (pehle listUsers(500) = har baar 500 payload).
  try {
    const rows = await supabase('god_users?select=email,name,activated,connections,language,niche,settings,created_at,updated_at' +
      `&email=eq.${encodeURIComponent(em)}&limit=1`);
    if (rows && rows[0]) { const r = rows[0];
      return { email: r.email, name: r.name, activated: r.activated,
        connections: r.connections || {}, language: r.language, niche: r.niche,
        settings: r.settings || {}, createdAt: r.created_at,
        updatedAt: r.updated_at, storage: 'god_users' }; }
  } catch { /* fallback neeche */ }
  try {
    const rows = await supabase('jobs?select=payload,created_at&payload->>kind=eq.god_user' +
      `&payload->>email=eq.${encodeURIComponent(em)}&order=created_at.desc&limit=1`);
    const u = rows && rows[0] && rows[0].payload;
    if (u && u.email) return { ...u, createdAt: rows[0].created_at, storage: 'jobs_fallback' };
  } catch { /* koi user nahi */ }
  return null;
}

async function upsertUser(input) {
  const email = cleanEmail(input.email);
  const existing = await getUser(email).catch(() => null);
  const now = new Date().toISOString();
  const user = {
    email,
    name: input.name || (existing && existing.name) || null,
    activated: input.activated !== undefined ? !!input.activated : !!(existing && existing.activated),
    connections: { ...((existing && existing.connections) || {}), ...(input.connections || {}) },
    language: input.language || (existing && existing.language) || null,
    niche: input.niche || (existing && existing.niche) || null,
    settings: { ...((existing && existing.settings) || {}), ...(input.settings || {}) },
    createdAt: (existing && existing.createdAt) || now,
    updatedAt: now,
  };
  return saveUserRecord(user);
}

/* ---- Connected accounts (encrypted OAuth tokens) + schedules ----
   Table: public.god_connected_accounts / god_schedules
   (supabase/003_posting.sql). Tokens arrive ALREADY encrypted from
   oauth.js — this layer never sees plaintext. Memory fallback = dev. */
const memoryAccounts = new Map();
const memorySchedules = new Map();
const acctKey = (a) => `${cleanEmail(a.email)}|${a.provider}|${a.accountId || ''}`;

async function saveAccount(account) {
  const rec = { ...account, email: cleanEmail(account.email), updatedAt: new Date().toISOString() };
  if (!config.supabase.configured) { memoryAccounts.set(acctKey(rec), rec); return rec; }
  const [row] = await supabase('god_connected_accounts?on_conflict=email,provider,account_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    body: JSON.stringify({
      email: rec.email, provider: rec.provider, account_id: rec.accountId || '',
      display_name: rec.displayName || null, scopes: rec.scopes || [],
      access_token_encrypted: rec.accessTokenEncrypted || null,
      refresh_token_encrypted: rec.refreshTokenEncrypted || null,
      token_expires_at: rec.tokenExpiresAt || null,
      meta: rec.meta || {}, status: rec.status || 'connected',
      updated_at: rec.updatedAt,
    }),
  });
  return accountFromRow(row);
}
function accountFromRow(r) {
  return { email: r.email, provider: r.provider, accountId: r.account_id,
    displayName: r.display_name, scopes: r.scopes || [],
    accessTokenEncrypted: r.access_token_encrypted,
    refreshTokenEncrypted: r.refresh_token_encrypted,
    tokenExpiresAt: r.token_expires_at, meta: r.meta || {}, status: r.status,
    createdAt: r.created_at, updatedAt: r.updated_at };
}
async function listAccounts(email) {
  if (!config.supabase.configured) {
    return [...memoryAccounts.values()].filter((a) => !email || a.email === cleanEmail(email));
  }
  const filter = email ? `&email=eq.${encodeURIComponent(cleanEmail(email))}` : '';
  const rows = await supabase(`god_connected_accounts?select=*&order=created_at.desc&limit=200${filter}`);
  return (rows || []).map(accountFromRow);
}
async function deleteAccount(email, provider, accountId = '') {
  if (!config.supabase.configured) {
    return memoryAccounts.delete(`${cleanEmail(email)}|${provider}|${accountId}`);
  }
  await supabase(`god_connected_accounts?email=eq.${encodeURIComponent(cleanEmail(email))}` +
    `&provider=eq.${encodeURIComponent(provider)}&account_id=eq.${encodeURIComponent(accountId)}`,
    { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
  return true;
}

const DEFAULT_SCHEDULE = { postTime: '18:30', timezone: 'Asia/Kolkata', active: true,
  durationSeconds: 45, maxDurationSeconds: 180, longVideoEveryDays: 4,
  platforms: ['youtube', 'instagram', 'facebook'], topics: [], language: 'hi',
  commentReply: true, lastRunDate: null, premakeTime: '20:00', premadeFor: null };
async function saveSchedule(email, patch = {}) {
  const em = cleanEmail(email);
  const current = await getSchedule(em).catch(() => null);
  const rec = { ...DEFAULT_SCHEDULE, ...(current || {}), ...patch, email: em,
    updatedAt: new Date().toISOString() };
  if (!config.supabase.configured) { memorySchedules.set(em, rec); return rec; }
  try {
    const [row] = await supabase('god_schedules?on_conflict=email', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify({ email: em, settings: rec, updated_at: rec.updatedAt }),
    });
    return { ...DEFAULT_SCHEDULE, ...(row.settings || {}), email: em };
  } catch {
    // Table not created yet: keep schedule inside god_users.settings.
    await upsertUser({ email: em, settings: { schedule: rec } });
    return rec;
  }
}
async function getSchedule(email) {
  const em = cleanEmail(email);
  if (!config.supabase.configured) return memorySchedules.get(em) || { ...DEFAULT_SCHEDULE, email: em };
  try {
    const rows = await supabase(`god_schedules?select=*&email=eq.${encodeURIComponent(em)}`);
    if (rows && rows[0]) return { ...DEFAULT_SCHEDULE, ...(rows[0].settings || {}), email: em };
  } catch { /* fall through to user settings */ }
  const user = await getUser(em).catch(() => null);
  const saved = user && user.settings && user.settings.schedule;
  return { ...DEFAULT_SCHEDULE, ...(saved || {}), email: em };
}

/* ---- Per-user provider API keys (ElevenLabs/Gemini/HF/...) ----
   Stored in god_connected_accounts as provider='key:<name>', the key
   AES-256-GCM encrypted in access_token_encrypted (crypto.js, encrypted
   by the caller). This layer never sees or logs the plaintext key. */
const KEY_PROVIDERS = ['elevenlabs', 'gemini', 'claude', 'openai', 'grok', 'groq',
  'pexels', 'pixabay', 'huggingface', 'googletts'];
async function saveProviderKey(email, provider, encryptedKey, meta = {}) {
  const rec = await saveAccount({ email, provider: `key:${provider}`, accountId: '',
    displayName: provider, accessTokenEncrypted: encryptedKey,
    meta, status: 'connected' });
  return { email: rec.email, provider, status: rec.status, updatedAt: rec.updatedAt };
}
async function getProviderKeyRecord(email, provider) {
  if (!email) return null;
  const all = await listAccounts(email);
  return all.find((a) => a.provider === `key:${provider}` && a.status === 'connected') || null;
}
async function listProviderKeys(email) {
  const all = await listAccounts(email);
  return all.filter((a) => String(a.provider).startsWith('key:'))
    .map((a) => ({ provider: a.provider.slice(4), status: a.status, updatedAt: a.updatedAt }));
}

/* ---- Problem reports (user -> owner/Muse) ----
   Stored in existing jobs table as done rows payload.kind='problem_report'
   (no new table/migration needed). Status lives in payload.reportStatus:
   open -> working -> resolved. Never queued as a job. */
const memoryReports = new Map();
async function createProblemReport(input) {
  const createdAt = new Date();
  const report = { id: randomUUID(), email: cleanEmail(input.email) || null,
    category: input.category, message: input.message, page: input.page || null,
    userAgent: input.userAgent || null, reportStatus: 'open',
    reply: input.reply || null, replyAt: input.reply ? createdAt.toISOString() : null,
    targetMinutes: 30, targetAt: new Date(createdAt.getTime() + 30 * 60 * 1000).toISOString(),
    createdAt: createdAt.toISOString(), updatedAt: createdAt.toISOString() };
  if (!config.supabase.configured) { memoryReports.set(report.id, report); return report; }
  await supabase('jobs', { method: 'POST', body: JSON.stringify({
    id: report.id, user_id: null, type: 'problem_solver', status: 'done',
    payload: { kind: 'problem_report', ...report },
    result: { stored: 'problem_report' }, attempts: 0, max_attempts: 1,
    run_at: report.createdAt }) });
  return report;
}
async function listProblemReports(limit = 100) {
  const capped = Math.min(200, Math.max(1, Number(limit) || 100));
  if (!config.supabase.configured) {
    return [...memoryReports.values()].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).slice(0,capped);
  }
  const rows = await supabase('jobs?select=id,payload,created_at&payload->>kind=eq.problem_report' +
    `&order=created_at.desc&limit=${capped}`);
  return (rows || []).map((r) => ({ ...r.payload, id: r.id,
    createdAt: r.payload.createdAt || r.created_at }));
}
async function getProblemReport(id) {
  if (config.supabase.configured) {
    const rows = await supabase('jobs?select=id,payload,created_at&id=eq.' +
      encodeURIComponent(id) + '&limit=1');
    const r = rows && rows[0];
    return r && r.payload && r.payload.kind === 'problem_report'
      ? { ...r.payload, id: r.id, createdAt: r.payload.createdAt || r.created_at } : null;
  }
  return memoryReports.get(id) || null;
}
async function updateProblemReport(id, reportStatus, reply) {
  const cur = await getProblemReport(id);
  if (!cur) return null;
  const now = new Date().toISOString();
  const next = { ...cur, reportStatus, updatedAt: now,
    ...(reply ? { reply: String(reply).slice(0, 1000), replyAt: now } : {}) };
  if (!config.supabase.configured) { memoryReports.set(id, next); return next; }
  await supabase(`jobs?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH',
    body: JSON.stringify({ payload: { kind: 'problem_report', ...next } }) });
  return next;
}

/* ---- Razorpay payment records (payments.js) ----
   Jobs table me done rows payload.kind='payment' (problem_report jaisa
   pattern, nayi migration nahi). Order create par 'created', signature
   verify par 'verified' + paymentId — yahi idempotency ka saboot hai,
   same payment dobara plan extend / coins dobara nahi deta. */
const memoryPayments = new Map();
async function createPaymentRecord(input) {
  const now = new Date().toISOString();
  const rec = { id: randomUUID(), status: 'created',
    paymentId: null, verifiedAt: null, premiumUntil: null, activePlan: null,
    ...input, kind: 'payment', createdAt: now, updatedAt: now };
  if (!config.supabase.configured) { memoryPayments.set(rec.id, rec); return rec; }
  await supabase('jobs', { method: 'POST', body: JSON.stringify({
    id: rec.id, user_id: null, type: 'problem_solver', status: 'done',
    payload: rec, result: { stored: 'payment' },
    attempts: 0, max_attempts: 1, run_at: now }) });
  return rec;
}
async function listPaymentRecords(limit = 500) {
  if (!config.supabase.configured) return [...memoryPayments.values()];
  try {
    const rows = await supabase('jobs?select=id,payload,created_at' +
      '&payload->>kind=eq.payment&order=created_at.desc&limit=' + limit);
    return (rows || []).map((r) => ({ ...r.payload, id: r.id }));
  } catch {
    const rows = await supabase('jobs?select=id,payload,created_at&order=created_at.desc&limit=500');
    return (rows || []).filter((r) => r.payload && r.payload.kind === 'payment')
      .map((r) => ({ ...r.payload, id: r.id }));
  }
}
async function getPaymentRecordByOrder(orderId) {
  if (!config.supabase.configured) {
    return [...memoryPayments.values()].find((r) => r.orderId === orderId) || null;
  }
  try {
    const rows = await supabase('jobs?select=id,payload' +
      '&payload->>kind=eq.payment&payload->>orderId=eq.' +
      encodeURIComponent(orderId) + '&limit=1');
    if (rows && rows[0]) return { ...rows[0].payload, id: rows[0].id };
  } catch { /* scan fallback neeche */ }
  const all = await listPaymentRecords(500);
  return all.find((r) => r.orderId === orderId) || null;
}
async function updatePaymentRecord(id, patch) {
  const now = new Date().toISOString();
  if (!config.supabase.configured) {
    const cur = memoryPayments.get(id);
    if (!cur) return null;
    const next = { ...cur, ...patch, updatedAt: now };
    memoryPayments.set(id, next);
    return next;
  }
  const rows = await supabase('jobs?select=id,payload&id=eq.' +
    encodeURIComponent(id) + '&limit=1');
  if (!rows || !rows[0]) return null;
  const next = { ...rows[0].payload, ...patch, updatedAt: now };
  await supabase(`jobs?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ payload: next }) });
  return next;
}

/* ---- Generic records (MEW accounts/ledger/payouts) ----
   Same jobs-table payload pattern: payload.kind=<kind>, no migration.
   Memory fallback for local dev/tests. */
const memoryRecords = new Map();
async function createRecord(kind, input) {
  const now = new Date().toISOString();
  const rec = { id: randomUUID(), ...input, kind, createdAt: now, updatedAt: now };
  if (!config.supabase.configured) { memoryRecords.set(rec.id, rec); return rec; }
  await supabase('jobs', { method: 'POST', body: JSON.stringify({
    id: rec.id, user_id: null, type: 'problem_solver', status: 'done',
    payload: rec, result: { stored: kind },
    attempts: 0, max_attempts: 1, run_at: now }) });
  return rec;
}
async function listRecords(kind, limit = 1000) {
  const capped = Math.min(1000, Math.max(1, Number(limit) || 1000));
  if (!config.supabase.configured) {
    return [...memoryRecords.values()].filter((r) => r.kind === kind)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, capped);
  }
  try {
    const rows = await supabase('jobs?select=id,payload,created_at' +
      '&payload->>kind=eq.' + encodeURIComponent(kind) +
      '&order=created_at.desc&limit=' + capped);
    return (rows || []).map((r) => ({ ...r.payload, id: r.id }));
  } catch {
    const rows = await supabase('jobs?select=id,payload,created_at&order=created_at.desc&limit=200');
    return (rows || []).filter((r) => r.payload && r.payload.kind === kind)
      .map((r) => ({ ...r.payload, id: r.id })).slice(0, capped);
  }
}
/* Bina pehle padhe payload likho (Civilization world jaisa bada
   record: read+write dono bade the). Caller poora payload deta hai. */
async function patchRecord(id, payload) {
  const now = new Date().toISOString();
  const next = { ...payload, id, updatedAt: now };
  if (!config.supabase.configured) { memoryRecords.set(id, next); return next; }
  await supabase('jobs?id=eq.' + encodeURIComponent(id), { method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ payload: next }) });
  return next;
}
async function updateRecord(id, patch) {
  const now = new Date().toISOString();
  if (!config.supabase.configured) {
    const cur = memoryRecords.get(id);
    if (!cur) return null;
    const next = { ...cur, ...patch, updatedAt: now };
    memoryRecords.set(id, next);
    return next;
  }
  const rows = await supabase('jobs?select=id,payload&id=eq.' + encodeURIComponent(id) + '&limit=1');
  if (!rows || !rows[0]) return null;
  const next = { ...rows[0].payload, ...patch, id, updatedAt: now };
  await supabase('jobs?id=eq.' + encodeURIComponent(id), { method: 'PATCH',
    body: JSON.stringify({ payload: next }) });
  return next;
}

module.exports = { createJob, getJob, listJobs, listJobsByEmail, updateJob, claimJob, requeueStaleRunning, upsertUser, listUsers, getUser,
  createPaymentRecord, getPaymentRecordByOrder, updatePaymentRecord, listPaymentRecords,
  createRecord, listRecords, updateRecord, patchRecord,
  createProblemReport, listProblemReports, getProblemReport, updateProblemReport,
  saveAccount, listAccounts, deleteAccount, saveSchedule, getSchedule, DEFAULT_SCHEDULE,
  KEY_PROVIDERS, saveProviderKey, getProviderKeyRecord, listProviderKeys };
