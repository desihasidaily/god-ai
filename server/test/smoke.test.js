'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { handler } = require('../src/app');

let server; let base;
before(async () => {
  server = http.createServer(handler);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('health responds without secrets', async () => {
  const res = await fetch(`${base}/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.ok(!JSON.stringify(body).match(/SECRET|service_role/i));
});

test('health render ke dauraan bhi nahi atakta (hang regression)', async () => {
  const fs = require('node:fs'); const os = require('node:os');
  const path = require('node:path');
  const cartoon = require('../src/cartoon');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'health-hang-'));
  // Pro loop sabse bhaari sync CPU kaam tha; pehle ye poori generation
  // tak event loop rokta tha aur /health hang ho jata tha.
  const generating = cartoon.generateCartoonLoop(
    { dir, id: 'hang', theme: 'mandir', seed: 1, pro: true });
  const started = Date.now();
  const res = await fetch(`${base}/health`,
    { signal: AbortSignal.timeout(5000) });
  assert.equal(res.status, 200);
  assert.ok(Date.now() - started < 2000,
    `health ${Date.now() - started}ms me aaya, hang abhi bhi hai`);
  const loop = await generating;
  assert.equal(loop.frames, 90);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('job lifecycle: create -> done (real seo pack)', async () => {
  const res = await fetch(`${base}/api/jobs`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'seo', payload: { topic: 'test' } }),
  });
  assert.equal(res.status, 202);
  const { job } = await res.json();
  assert.equal(job.status, 'queued');
  for (let i = 0; i < 150; i += 1) {
    const got = await (await fetch(`${base}/api/jobs/${job.id}`)).json();
    if (got.job.status === 'done') {
      // 30 Dec security: public shape me pack/payload nahi, sirf title
      assert.ok(!('payload' in got.job));
      assert.ok(got.job.result.title.length > 3);
      return;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.fail('job did not finish');
});

test('invalid job type rejected', async () => {
  const res = await fetch(`${base}/api/jobs`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'nope' }),
  });
  assert.equal(res.status, 400);
});

test('oauth start is honest 501 when not configured', async () => {
  const res = await fetch(`${base}/api/oauth/youtube/start`, { redirect: 'manual' });
  assert.equal(res.status, 501);
  const body = await res.json();
  assert.equal(body.error, 'oauth_not_configured');
  assert.ok(body.setup.length > 10);
});

test('activation: email + one account works, no AI key needed', async () => {
  const res = await fetch(`${base}/api/activate`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'rashmirabha06@gmail.com', connections: { youtube: true } }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.activated, true);
  assert.ok(body.recommended.length >= 1); // gmail/AI recommended, not blocking
  const st = await (await fetch(`${base}/api/activate/status?email=rashmirabha06@gmail.com`)).json();
  assert.equal(st.activated, true);
});

test('activation: no account connected is rejected with clear message', async () => {
  const res = await fetch(`${base}/api/activate`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'a@b.com', connections: {} }),
  });
  assert.equal(res.status, 400);
});

test('admin overview is locked without ADMIN_KEY', async () => {
  const res = await fetch(`${base}/api/admin/overview`);
  assert.ok([401, 503].includes(res.status));
});
