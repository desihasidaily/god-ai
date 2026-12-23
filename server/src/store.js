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
    const rows = await supabase(`jobs?select=*&order=created_at.desc&limit=${capped}${filter}`);
    return rows.map(fromRow);
  }
  return [...memory.values()]
    .filter((j) => !status || j.status === status)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, capped);
}

async function updateJob(id, patch) {
  const current = await getJob(id);
  if (!current) return null;
  const next = { ...current, ...patch, updatedAt: new Date().toISOString() };
  if (config.supabase.configured) {
    const body = toRow(next);
    delete body.id;
    const [row] = await supabase(`jobs?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH', body: JSON.stringify(body),
    });
    return fromRow(row);
  }
  memory.set(id, next);
  return next;
}

module.exports = { createJob, getJob, listJobs, updateJob };
