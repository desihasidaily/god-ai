'use strict';
/* 30 Dec 2026: Lightning premake worker (atomic claim + role) +
   /api/jobs security (email-scoped list, safe shape, admin cancel). */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const store = require('../src/store');
const queue = require('../src/queue');
const { handler } = require('../src/app');

test('atomic claim: sirf ek server jeetega', async () => {
  const job = await store.createJob({ type: 'premake_video',
    payload: { email: 'a@example.com', date: '2026-12-31' } });
  const [w1, w2] = await Promise.all([
    store.claimJob(job.id, 1), store.claimJob(job.id, 1)]);
  assert.equal([w1, w2].filter(Boolean).length, 1);
  assert.equal((await store.getJob(job.id)).status, 'running');
  // done/cancelled job claim nahi hota
  await store.updateJob(job.id, { status: 'done' });
  assert.equal(await store.claimJob(job.id, 2), null);
});

test('stale running revival atomic, fresh running safe', async () => {
  const job = await store.createJob({ type: 'premake_video',
    payload: { email: 'b@example.com', date: '2026-12-31' } });
  await store.claimJob(job.id, 1);
  const past = new Date(Date.now() - 20 * 60 * 1000).toISOString();
  // fresh running (updatedAt=now) purane cutoff se revive nahi hoga
  assert.equal(await store.requeueStaleRunning(job.id, past), false);
  const future = new Date(Date.now() + 60 * 1000).toISOString();
  assert.equal(await store.requeueStaleRunning(job.id, future), true);
  assert.equal(await store.requeueStaleRunning(job.id, future), false);
  assert.equal((await store.getJob(job.id)).status, 'queued');
});

test('premake role sirf premake/daily type leta hai', () => {
  const { config } = require('../src/config');
  const old = config.workerRole;
  config.workerRole = 'premake';
  assert.equal(queue.roleAllows('premake_video'), true);
  assert.equal(queue.roleAllows('daily_autopilot'), true);
  assert.equal(queue.roleAllows('reply_comments'), false);
  assert.equal(queue.roleAllows('seo'), false);
  config.workerRole = 'all';
  assert.equal(queue.roleAllows('seo'), true);
  config.workerRole = old;
});

let server; let base;
before(async () => {
  server = http.createServer(handler);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('/api/jobs bina email band, dusre ka job nahi dikhta', async () => {
  const noEmail = await fetch(`${base}/api/jobs`);
  assert.equal(noEmail.status, 400);
  const mine = await (await fetch(
    `${base}/api/jobs?email=a@example.com`)).json();
  assert.ok(mine.jobs.length >= 1);
  assert.ok(!JSON.stringify(mine).includes('b@example.com'));
  assert.ok(!('payload' in mine.jobs[0])); // safe shape only
  const other = await (await fetch(
    `${base}/api/jobs?email=zzz@example.com`)).json();
  assert.equal(other.jobs.length, 0);
});

test('galat job id par raw DB error nahi, cancel admin-only', async () => {
  const bad = await fetch(`${base}/api/jobs/12372a4b`);
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error, 'invalid_job_id');
  const job = await store.createJob({ type: 'seo',
    payload: { email: 'c@example.com' } });
  const cancel = await fetch(`${base}/api/jobs/${job.id}/cancel`,
    { method: 'POST' });
  assert.ok([401, 503].includes(cancel.status)); // admin key chahiye
  assert.equal((await store.getJob(job.id)).status, 'queued');
});
