'use strict';
/** Zero-dependency Node HTTP API (fast cold start on free tiers). */
const { config, publicStatus } = require('./config');
const store = require('./store');
const queue = require('./queue');
const oauth = require('./oauth');
const { JOB_TYPES } = require('./handlers');

const hits = new Map(); // simple per-IP rate limit
function rateLimited(ip) {
  const now = Date.now();
  const windowMs = 60 * 1000;
  const list = (hits.get(ip) || []).filter((t) => now - t < windowMs);
  list.push(now);
  hits.set(ip, list);
  return list.length > 120; // 120 req/min/IP
}

function send(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) });
  res.end(data);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 1024 * 1024) { reject(new Error('body_too_large')); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new Error('invalid_json')); }
    });
    req.on('error', reject);
  });
}

async function handler(req, res) {
  const url = new URL(req.url, config.publicBaseUrl);
  const path = url.pathname.replace(/\/$/, '') || '/';
  const origin = req.headers.origin;

  if (origin && config.corsOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-api-key');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  }
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (rateLimited(req.socket.remoteAddress || 'unknown')) {
    return send(res, 429, { error: 'rate_limited', message: 'Too many requests, try again in a minute.' });
  }

  try {
    // Public
    if (req.method === 'GET' && (path === '/' || path === '/health' || path === '/api/health')) {
      return send(res, 200, { ...publicStatus(), jobTypes: JOB_TYPES, time: new Date().toISOString() });
    }
    if (req.method === 'GET' && path === '/api/status') return send(res, 200, publicStatus());

    const oauthStart = path.match(/^\/api\/oauth\/(\w+)\/start$/);
    if (req.method === 'GET' && oauthStart) {
      const r = oauth.start(oauthStart[1]);
      if (r.status === 302) { res.writeHead(302, { Location: r.location }); return res.end(); }
      return send(res, r.status, r.body);
    }
    const oauthCb = path.match(/^\/api\/oauth\/(\w+)\/callback$/);
    if (req.method === 'GET' && oauthCb) {
      const r = oauth.callback(oauthCb[1], Object.fromEntries(url.searchParams));
      return send(res, r.status, r.body);
    }

    // Everything below needs the API key when one is configured.
    if (config.apiKey && req.headers['x-api-key'] !== config.apiKey) {
      return send(res, 401, { error: 'unauthorized', message: 'Send header x-api-key.' });
    }

    if (req.method === 'POST' && path === '/api/jobs') {
      const body = await readJson(req);
      if (!JOB_TYPES.includes(body.type)) {
        return send(res, 400, { error: 'invalid_job_type', jobTypes: JOB_TYPES });
      }
      const job = await store.createJob({
        type: body.type,
        payload: body.payload && typeof body.payload === 'object' ? body.payload : {},
        userId: body.userId || null,
        runAt: body.runAt || null,
      });
      queue.enqueue(job.id);
      return send(res, 202, { job });
    }

    if (req.method === 'GET' && path === '/api/jobs') {
      const jobs = await store.listJobs({
        status: url.searchParams.get('status') || undefined,
        limit: url.searchParams.get('limit') || 50,
      });
      return send(res, 200, { jobs });
    }

    const jobMatch = path.match(/^\/api\/jobs\/([\w-]+)(\/cancel|\/retry)?$/);
    if (jobMatch) {
      const [, id, action] = jobMatch;
      const job = await store.getJob(id);
      if (!job) return send(res, 404, { error: 'job_not_found' });
      if (req.method === 'GET' && !action) return send(res, 200, { job });
      if (req.method === 'POST' && action === '/cancel') {
        if (['done', 'failed', 'cancelled'].includes(job.status)) {
          return send(res, 409, { error: 'job_already_finished', job });
        }
        return send(res, 200, { job: await store.updateJob(id, { status: 'cancelled' }) });
      }
      if (req.method === 'POST' && action === '/retry') {
        const updated = await store.updateJob(id, { status: 'queued', attempts: 0, error: null, result: null });
        queue.enqueue(id);
        return send(res, 202, { job: updated });
      }
    }

    return send(res, 404, {
      error: 'not_found',
      routes: ['GET /health', 'GET /api/status', 'POST /api/jobs', 'GET /api/jobs',
        'GET /api/jobs/:id', 'POST /api/jobs/:id/cancel', 'POST /api/jobs/:id/retry',
        'GET /api/oauth/:provider/start', 'GET /api/oauth/:provider/callback'],
    });
  } catch (err) {
    const code = err.message === 'invalid_json' || err.message === 'body_too_large' ? 400 : 500;
    return send(res, code, { error: err.message || 'server_error' });
  }
}

module.exports = { handler };
