'use strict';
/**
 * Optional Turso (libSQL/SQLite, free tier, Mumbai) data client.
 *
 * Intended use: small read-mostly data that should survive free-server
 * restarts and be shared between servers — e.g. JyotirAI saved-Kundli
 * lookups, GOD trend/topic history, MEW gift catalog. It is NOT the
 * job/user store: Supabase stays the source of truth for jobs, users,
 * payments and MEW ledger until a deliberate, tested migration.
 * First caller: recordJobTopic() topic-history mirror (fail-open).
 *
 * Gated by TURSO_DATABASE_URL (libsql://... or https://...) +
 * TURSO_AUTH_TOKEN env. Unset = configured() false and execute()
 * throws 'turso_not_configured' (callers must check first; unlike the
 * cache, silently dropping a data write would be dishonest).
 * Uses the libSQL HTTP pipeline API — no driver dependency.
 * Token only in the Authorization header; never logged/returned.
 * SQL must use ? placeholders with args — never string-build SQL
 * from user input.
 */
const { config } = require('./config');

let fetchImpl = (...a) => fetch(...a);
function _setFetch(fn) { fetchImpl = fn || ((...a) => fetch(...a)); }

function configured() { return Boolean(config.freeServers.turso.configured); }

function httpBase() {
  return config.freeServers.turso.url.replace(/^libsql:\/\//, 'https://');
}

/** Run one SQL statement. Returns rows as arrays of plain values. */
async function execute(sql, args = []) {
  if (!configured()) throw new Error('turso_not_configured');
  const res = await fetchImpl(`${httpBase()}/v2/pipeline`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.freeServers.turso.authToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      requests: [
        { type: 'execute', stmt: { sql: String(sql), args: args.map(toValue) } },
        { type: 'close' },
      ],
    }),
    signal: AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined,
  });
  if (!res.ok) throw new Error(`turso_${res.status}`);
  const data = await res.json().catch(() => ({}));
  const first = data.results && data.results[0];
  if (!first || first.type !== 'ok') {
    throw new Error(`turso_query_failed: ${String(first?.error?.message || 'unknown').slice(0, 200)}`);
  }
  const result = first.response?.result || {};
  return {
    columns: (result.cols || []).map((c) => c.name),
    rows: (result.rows || []).map((row) => row.map(fromValue)),
    affectedRowCount: result.affected_row_count || 0,
  };
}

function toValue(v) {
  if (v === null || v === undefined) return { type: 'null' };
  if (typeof v === 'number') {
    return Number.isInteger(v)
      ? { type: 'integer', value: String(v) }
      : { type: 'float', value: v };
  }
  return { type: 'text', value: String(v) };
}

function fromValue(cell) {
  if (!cell || cell.type === 'null') return null;
  if (cell.type === 'integer') return Number(cell.value);
  if (cell.type === 'float') return Number(cell.value);
  return cell.value;
}

/** SELECT 1 liveness check; false when unconfigured or unreachable. */
async function ping() {
  if (!configured()) return false;
  try {
    const out = await execute('SELECT 1 AS ok');
    return out.rows.length === 1 && out.rows[0][0] === 1;
  } catch { return false; }
}

/* First real caller (30 Dec 2026): premake topic history shared
   between Render + Lightning, so duplicate-topic checks can see both
   servers' work. Email is stored only as a short SHA-256 hash.
   Fail-open: history mirror kabhi video job ko fail nahi karega. */
let topicTableReady = false;
async function recordJobTopic({ email, type, date, title } = {}) {
  if (!configured()) return false;
  try {
    if (!topicTableReady) {
      await execute('CREATE TABLE IF NOT EXISTS god_topic_history (' +
        'id INTEGER PRIMARY KEY AUTOINCREMENT, email_hash TEXT, ' +
        'job_type TEXT, job_date TEXT, title TEXT, ' +
        'created_at TEXT DEFAULT CURRENT_TIMESTAMP)');
      topicTableReady = true;
    }
    const { createHash } = require('node:crypto');
    const hash = createHash('sha256')
      .update(String(email || '').toLowerCase()).digest('hex').slice(0, 16);
    await execute(
      'INSERT INTO god_topic_history (email_hash, job_type, job_date, title) VALUES (?, ?, ?, ?)',
      [hash, String(type || ''), String(date || ''),
       String(title || '').slice(0, 200)]);
    return true;
  } catch { return false; }
}

module.exports = { configured, execute, ping, recordJobTopic, _setFetch };
