'use strict';
/** Zero-dependency Node HTTP API (fast cold start on free tiers). */
const { config, publicStatus } = require('./config');
const store = require('./store');
const queue = require('./queue');
const oauth = require('./oauth');
const scheduler = require('./scheduler');
const legal = require('./legal');
const { timingSafeEqual, createHmac } = require('node:crypto');
const render = require('./render');
const cryptoBox = require('./crypto');
const fs = require('node:fs');
const path = require('node:path');
const { JOB_TYPES } = require('./handlers');
const agents = require('./agents');
const trends = require('./trends');
const content = require('./content');
const guardian = require('./guardian');
const clones = require('./clones');
const payments = require('./payments');
const mew = require('./mew');
const editor = require('./editor');
const verify = require('./verify'); // 5 verify agents gate

const hits = new Map(); // simple per-IP rate limit
const reportHits = new Map(); // problem reports: max 5/hour/IP
const paymentHits = new Map(); // payment order create: max 20/hour/IP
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

/* Health-hang fix: /health sabse halka route hai — rate-limit se pehle,
   status payload 5s cache, aur har status hisse par try/catch. Ek hisse
   me gadbad ho toh bhi health turant jawab deta hai, atakta nahi.
   (Asli hang render ke sync frame loop se tha — cartoon.js/emotional.js
   ab har 2 frame par event loop ko yield karte hain.) */
let healthCache = { at: 0, body: null };
function safeStatus(fn) {
  try { return fn(); } catch { return { ok: false, error: 'status_unavailable' }; }
}
function healthBody() {
  const now = Date.now();
  if (healthCache.body && now - healthCache.at < 5000) {
    return { ...healthCache.body, time: new Date(now).toISOString() };
  }
  const lanes = safeStatus(() => queue.laneStats());
  const body = { ...publicStatus(), jobTypes: JOB_TYPES,
    assistants: safeStatus(() => agents.agentsStatus(lanes)),
    guardian: safeStatus(() => guardian.guardianStatus()),
    editor: safeStatus(() => editor.editorStatus()),
    verify: safeStatus(() => verify.verifyStatus()),
    clones: safeStatus(() => clones.clonesStatus(lanes)) };
  healthCache = { at: now, body };
  return { ...body, time: new Date(now).toISOString() };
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

/* Report reply system: immediate confirmation + honest 30-minute target.
   30 minutes is a target, not a guarantee — status reply says so, and an
   unresolved report past target automatically shows a delay reply. */
function reportAutoReply(category) {
  if (category === 'connect') {
    return 'Report mil gaya ✅ GOD AI abhi beta version me hai, isliye kuch din account connect me problem ho sakti hai — tension mat lo, hum check karke fix kar rahe hain. Hamara target hai 30 minute ke andar solve karna; agar zyada time lage toh isi confirmation link par update milega. / We received your report. GOD AI is in beta, so connect problems may happen for some days. Our target is to solve within 30 minutes; check this link for updates.';
  }
  return 'Report mil gaya ✅ Humne kaam shuru kar diya hai. Hamara target hai 30 minute ke andar solve karna; agar zyada time lage toh isi confirmation link par update milega — solve ho gaya ya time lagega, dono yahin dikhega. / We received your report and started working. Our target is to solve within 30 minutes; check this link for updates.';
}
function publicReport(report) {
  const now = Date.now();
  const targetAt = report.targetAt || new Date(new Date(report.createdAt).getTime() + 30*60*1000).toISOString();
  const overdue = report.reportStatus !== 'resolved' && now > new Date(targetAt).getTime();
  let reply = report.reply || reportAutoReply(report.category);
  if (report.reportStatus === 'resolved' && !report.reply) reply = '✅ Solve ho gaya! Ab phir try karo. Problem phir aaye toh naya report bhejo. / Solved — please try again.';
  else if (report.reportStatus === 'working' && !report.reply) reply = '🛠️ Hum is par kaam kar rahe hain. Target 30 minute hai; time lagega toh yahin update milega.';
  else if (overdue) reply = '⏳ Sorry, 30 minute se zyada time lag raha hai. Problem abhi solve nahi hua hai, hum abhi bhi kaam kar rahe hain — isi link par next update milega. / Sorry, this is taking longer than 30 minutes. We are still working on it.';
  const confirmationUrl = `${config.siteUrl}/?report=${report.id}#reportProblem`;
  const connectUrl = `${config.siteUrl}/#connect`;
  const activateUrl = `${config.siteUrl}/#activate-god`;
  const youtubeConnectUrl = report.email
    ? `${(config.publicBaseUrl.includes('localhost') && config.siteUrl.includes('github.io')) ? 'https://god-ai-server.onrender.com' : config.publicBaseUrl}/api/oauth/youtube/start?email=${encodeURIComponent(report.email)}` : connectUrl;
  if (report.category === 'connect' && report.reportStatus !== 'resolved') {
    reply += `\n\n🔗 YouTube connect link: ${youtubeConnectUrl}\nOfficial page par login + Allow karo, fir wapas aakar ACTIVATE GOD dabao jaise pehle kiya tha: ${activateUrl}\n📩 Confirmation / status link: ${confirmationUrl}`;
  }
  return { reportId: report.id, category: report.category, status: report.reportStatus,
    connectUrl, activateUrl, youtubeConnectUrl,
    statusLabel: report.reportStatus === 'resolved' ? '✅ Solved' : (overdue ? '⏳ Time lag raha hai — working' : (report.reportStatus === 'working' ? '🛠️ Working' : '📩 Received — working')),
    reply, createdAt: report.createdAt, updatedAt: report.updatedAt,
    targetMinutes: 30, targetAt, overdue,
    confirmationUrl };
}

async function handler(req, res) {
  const url = new URL(req.url, config.publicBaseUrl);
  const path = url.pathname.replace(/\/$/, '') || '/';
  const origin = req.headers.origin;

  if (origin && config.corsOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-api-key, x-admin-key');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  }
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  // Health/keepalive ping kabhi rate-limit ya bhaari kaam ke peeche nahi.
  if (req.method === 'GET' && (path === '/' || path === '/health' || path === '/api/health')) {
    return send(res, 200, healthBody());
  }
  if (rateLimited(req.socket.remoteAddress || 'unknown')) {
    return send(res, 429, { error: 'rate_limited', message: 'Too many requests, try again in a minute.' });
  }

  try {
    // Public (health upar fast-path me hai)
    if (req.method === 'GET' && path === '/api/status') return send(res, 200, publicStatus());
    // Guardian ka roz ka page update: website ye padh kar khud update
    // ho jata hai (trend topic, tip, feature note, system status).
    if (req.method === 'GET' && path === '/api/page-updates') {
      const live = await trends.fetchLiveTrendSignals({}).catch(() => null);
      const pick = trends.pickTopic({ topics: content.TOPICS, seed: 'god-ai',
        liveSignals: live });
      const g = guardian.guardianStatus();
      return send(res, 200, { ok: true,
        update: guardian.pageUpdate({ trendPick: pick, systemOk: true,
          openIssues: g.lastIssues || 0 }),
        guardian: g });
    }
    // Aaj ka trend topic: GOD AI khud topic kyu chunta hai, reasons ke saath.
    // In-built pro video editor: presets + kisi topic par recipe.
    if (req.method === 'GET' && path === '/api/editor/presets') {
      return send(res, 200, { ok: true, ...editor.editorStatus(),
        plan: editor.editPlan({ topic: url.searchParams.get('topic') || '',
          title: url.searchParams.get('title') || '',
          seconds: Number(url.searchParams.get('seconds')) || 45,
          qualityTier: url.searchParams.get('tier') === 'premium'
            ? 'premium' : 'normal' }) });
    }
    if (req.method === 'GET' && path === '/api/trends/today') {
      const live = await trends.fetchLiveTrendSignals({}).catch(() => null);
      const pick = trends.pickTopic({ topics: content.TOPICS,
        seed: url.searchParams.get('seed') || 'god-ai',
        niche: url.searchParams.get('niche') || undefined,
        liveSignals: live });
      return send(res, 200, { ok: true, date: new Date().toISOString().slice(0, 10),
        pick, note: 'Topic season/tyohar, weekday, niche, purane views aur live trend category signal se chuna jata hai. Headline kabhi copy nahi hoti.' });
    }

    // Legal pages (Meta publish/App Review + Google verification need these URLs)
    if (req.method === 'GET' && ['/privacy', '/terms', '/data-deletion'].includes(path)) {
      const html = path === '/privacy' ? legal.privacy()
        : path === '/terms' ? legal.terms() : legal.dataDeletion();
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(html);
    }
    // Public wake ping for free external cron (cron-job.org): wakes the
    // sleeping free instance; does not queue posts by itself.
    if (req.method === 'GET' && path === '/api/cron/wake') {
      // Wake ping also ticks the scheduler (idempotent: lastRunDate /
      // premadeFor guards), so 20:00 premake + 18:30 post queue even
      // when this ping is what woke the sleeping free instance.
      let queued = [];
      try { queued = await scheduler.tick(); queued.forEach((q) => queue.enqueue(q.jobId, q.type)); }
      catch { /* store hiccup; in-process tick retries */ }
      // Wake par Guardian bhi ek round lagata hai (10-min throttle ke
      // saath) — soye server ke peeche atki problem khud solve ho.
      let guardianRun = null;
      try {
        const r = await guardian.runGuardian({
          enqueue: (id, type) => queue.enqueue(id, type), scheduler });
        guardianRun = r.skipped ? { skipped: r.skipped }
          : { issues: r.issues, fixed: r.fixed };
      } catch { /* agla wake phir try karega */ }
      return send(res, 200, { ok: true, awake: true, time: new Date().toISOString(),
        cronConfigured: Boolean(config.cronSecret), queued, guardian: guardianRun });
    }


    // MEW LIVE: LiveKit access token (real streaming)
    if (req.method === 'GET' && path === '/api/mew/token') {
      res.setHeader('Access-Control-Allow-Origin', '*');
      const key = config.livekit.apiKey, secret = config.livekit.apiSecret;
      const ws = config.livekit.url;
      if (!key || !secret) return send(res, 503, { error: 'livekit_not_configured' });
      const room = (url.searchParams.get('room') || 'mew-main').slice(0, 60);
      const name = (url.searchParams.get('name') || 'Guest').slice(0, 40);
      const now = Math.floor(Date.now() / 1000);
      const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
      const head = b64({ alg: 'HS256', typ: 'JWT' });
      const payload = b64({ iss: key, sub: name + '-' + now, name, nbf: now, exp: now + 3600,
        video: { room, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true } });
      const sig = createHmac('sha256', secret).update(head + '.' + payload).digest('base64url');
      return send(res, 200, { token: head + '.' + payload + '.' + sig, url: ws, room, name });
    }

    const oauthStart = path.match(/^\/api\/oauth\/(\w+)\/start$/);
    if (req.method === 'GET' && oauthStart) {
      const r = oauth.start(oauthStart[1], url.searchParams.get('email'));
      if (r.status === 302) { res.writeHead(302, { Location: r.location }); return res.end(); }
      return send(res, r.status, r.body);
    }
    const oauthCb = path.match(/^\/api\/oauth\/(\w+)\/callback$/);
    if (req.method === 'GET' && oauthCb) {
      const r = await oauth.callback(oauthCb[1], Object.fromEntries(url.searchParams));
      if (r.html) { res.writeHead(r.status, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(r.html); }
      return send(res, r.status, r.body);
    }

    // Rendered media (Instagram fetches video_url from here; unguessable
    // uuid filename, file lives on ephemeral disk while instance is awake).
    const mediaMatch = path.match(/^\/media\/([\w-]+\.mp4)$/);
    if (req.method === 'GET' && mediaMatch) {
      const file = path.join(render.mediaDir(), mediaMatch[1]);
      if (!fs.existsSync(file)) return send(res, 404, { error: 'media_not_found_or_expired' });
      const stat = fs.statSync(file);
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': stat.size });
      return fs.createReadStream(file).pipe(res);
    }

    // External free cron wake + scheduler tick (18:30 IST daily posts).
    if (req.method === 'POST' && path === '/api/cron/tick') {
      if (!config.cronSecret) return send(res, 503, { error: 'cron_not_configured',
        message: 'Render Environment me CRON_SECRET set karo.' });
      const given = String(req.headers['x-cron-secret'] || url.searchParams.get('secret') || '');
      const a = Buffer.from(given); const b = Buffer.from(config.cronSecret);
      if (a.length !== b.length || !timingSafeEqual(a, b)) {
        return send(res, 401, { error: 'cron_unauthorized' });
      }
      const queued = await scheduler.tick();
      queued.forEach((q) => queue.enqueue(q.jobId, q.type));
      return send(res, 200, { ok: true, queued, time: new Date().toISOString() });
    }


    // Activation: email + at least ONE connected account. Gmail/AI key are
    // recommended, never blockers (that was why real users could not activate).
    if (req.method === 'POST' && path === '/api/activate') {
      const body = await readJson(req);
      const email = String(body.email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return send(res, 400, { error: 'valid_email_required', message: 'Apna sahi email likho, phir ACTIVATE GOD dabao.' });
      }
      const c = body.connections || {};
      const connections = { youtube: !!c.youtube, instagram: !!c.instagram, facebook: !!c.facebook,
        gmail: !!c.gmail, ai: !!c.ai, elevenlabs: !!c.elevenlabs, stock: !!c.stock };
      if (!connections.youtube && !connections.instagram && !connections.facebook) {
        return send(res, 400, { error: 'connect_one_account', message: 'Pehle YouTube, Instagram ya Facebook me se koi EK connect karo.' });
      }
      const user = await store.upsertUser({ email, name: body.name, activated: true,
        connections, language: body.language, niche: body.niche });
      const recommended = [];
      if (!connections.gmail) recommended.push('Gmail (support mail)');
      if (!connections.ai) recommended.push('AI brain (Gemini/Claude/OpenAI/Grok)');
      return send(res, 200, { ok: true, activated: true, user, recommended,
        message: 'GOD ACTIVATED — AI IS WORKING' });
    }
    // Connect a provider API key (ElevenLabs/AI/stock/HuggingFace).
    // Key is encrypted before storage and never logged or returned.
    if (req.method === 'POST' && path === '/api/connect-key') {
      const body = await readJson(req);
      const email = String(body.email || '').trim().toLowerCase();
      const provider = String(body.provider || '').trim().toLowerCase();
      const apiKey = String(body.apiKey || '').trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return send(res, 400, { error: 'valid_email_required',
          message: 'Pehle apna email likho (ACTIVATE GOD wala), fir key connect karo.' });
      }
      if (!store.KEY_PROVIDERS.includes(provider)) {
        return send(res, 400, { error: 'unknown_provider', providers: store.KEY_PROVIDERS });
      }
      if (apiKey.length < 10 || apiKey.length > 500) {
        return send(res, 400, { error: 'valid_api_key_required' });
      }
      if (!cryptoBox.configured()) {
        return send(res, 503, { error: 'encryption_not_configured',
          message: 'Server par TOKEN_ENCRYPTION_KEY set nahi hai — key save nahi ki gayi.' });
      }
      const meta = {};
      if (body.voiceId) meta.voiceId = String(body.voiceId).slice(0, 80);
      const saved = await store.saveProviderKey(email, provider, cryptoBox.encrypt(apiKey), meta);
      // Mark the connection on the user record too (booleans only).
      const flag = provider === 'elevenlabs' ? { elevenlabs: true }
        : ['pexels', 'pixabay'].includes(provider) ? { stock: true } : { ai: true };
      await store.upsertUser({ email, connections: flag }).catch(() => {});
      return send(res, 200, { ok: true, connected: true, provider: saved.provider,
        message: 'Key server par encrypted save ho gayi. Ab GOD AI isse use karega.' });
    }
    if (req.method === 'GET' && path === '/api/connect-key/status') {
      const email = url.searchParams.get('email') || '';
      if (!email) return send(res, 400, { error: 'email_required' });
      return send(res, 200, { ok: true, keys: await store.listProviderKeys(email) });
    }
    if (req.method === 'GET' && path === '/api/activate/status') {
      const user = await store.getUser(url.searchParams.get('email') || '');
      return send(res, 200, { ok: true, found: !!user, activated: !!(user && user.activated), user });
    }

    // Report a problem: user writes, owner/Muse reads in admin panel.
    if (req.method === 'POST' && path === '/api/report') {
      const ip = req.socket.remoteAddress || 'unknown';
      const now = Date.now();
      const recent = (reportHits.get(ip) || []).filter((t) => now - t < 3600 * 1000);
      if (recent.length >= 5) return send(res, 429, { error: 'report_rate_limited',
        message: 'Bahut reports bhej diye. 1 ghante baad phir try karo.' });
      const body = await readJson(req);
      if (body.website) return send(res, 200, { ok: true }); // honeypot: silently drop bots
      const email = String(body.email || '').trim().toLowerCase();
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return send(res, 400, { error: 'valid_email_required', message: 'Email sahi likho ya khali chhodo.' });
      }
      const categories = ['video', 'connect', 'login', 'upload', 'voice', 'payment', 'other'];
      const category = categories.includes(body.category) ? body.category : 'other';
      const message = String(body.message || '').trim().slice(0, 2000);
      if (message.length < 10) return send(res, 400, { error: 'message_too_short',
        message: 'Problem thoda detail me likho (kam se kam 10 akshar).' });
      recent.push(now); reportHits.set(ip, recent);
      const report = await store.createProblemReport({ email, category, message,
        reply: reportAutoReply(category),
        page: String(body.page || '').slice(0, 200),
        userAgent: String(req.headers['user-agent'] || '').slice(0, 200) });
      const pub = publicReport(report);
      // Guardian turant report par action leta hai (background me,
      // response rukta nahi): saboot ho toh resolved, warna working.
      setImmediate(() => guardian.handleReport(report).catch(() => {}));
      return send(res, 201, { ok: true, ...pub, message: pub.reply });
    }

    // Razorpay: server order banao (amount server catalogue se), checkout
    // ke baad signature verify — tabhi Pro/Team/Full Manager active ya
    // MEW coins confirm. Secret sirf server env me (payments.js).
    if (req.method === 'POST' && path === '/api/payments/create-order') {
      const ip = req.socket.remoteAddress || 'unknown';
      const now = Date.now();
      const recent = (paymentHits.get(ip) || []).filter((t) => now - t < 3600 * 1000);
      if (recent.length >= 20) return send(res, 429, { error: 'payment_rate_limited',
        message: 'Bahut payment try ho gaye. 1 ghante baad phir try karo.' });
      const body = await readJson(req);
      try {
        const order = await payments.createOrder(body);
        recent.push(now); paymentHits.set(ip, recent);
        return send(res, 200, order);
      } catch (e) {
        return send(res, e.status || 500, { error: e.message, message: e.message2 || e.message });
      }
    }
    if (req.method === 'POST' && path === '/api/payments/verify') {
      const body = await readJson(req);
      try {
        return send(res, 200, await payments.verifyPayment(body));
      } catch (e) {
        return send(res, e.status || 500, { error: e.message, message: e.message2 || e.message });
      }
    }


    // MEW LIVE creator payout: register, creators, wallet, gift, payout.
    if (req.method === 'POST' && path.startsWith('/api/mew/') && path !== '/api/mew/token') {
      const body = await readJson(req);
      try {
        if (path === '/api/mew/register') return send(res, 200, await mew.registerAccount(body));
        if (path === '/api/mew/wallet') return send(res, 200, await mew.wallet(body));
        if (path === '/api/mew/gift') return send(res, 200, await mew.sendGift(body));
        if (path === '/api/mew/payout') return send(res, 200, await mew.requestPayout(body));
      } catch (e) {
        return send(res, e.status || 500, { error: e.message, message: e.message2 || e.message });
      }
    }
    if (req.method === 'GET' && path === '/api/mew/creators') {
      return send(res, 200, await mew.listCreators());
    }

    const reportStatusMatch = path.match(/^\/api\/report\/([\w-]+)$/);
    if (req.method === 'GET' && reportStatusMatch) {
      const report = await store.getProblemReport(reportStatusMatch[1]);
      if (!report) return send(res, 404, { error: 'report_not_found', message: 'Ye report nahi mila. Confirmation link sahi se kholo.' });
      return send(res, 200, { ok: true, ...publicReport(report) });
    }

    // Owner admin: requires ADMIN_KEY env on the server. No key in code/browser.
    if (path.startsWith('/api/admin/')) {
      if (!config.adminKey) {
        return send(res, 503, { error: 'admin_not_configured',
          message: 'Server par ADMIN_KEY set karo (Render > Environment), phir admin panel khulega.' });
      }
      if (req.headers['x-admin-key'] !== config.adminKey) {
        return send(res, 401, { error: 'admin_unauthorized', message: 'Galat admin key.' });
      }
      if (req.method === 'GET' && path === '/api/admin/overview') {
        const [users, jobs, reports] = await Promise.all([store.listUsers(200),
          store.listJobs({ limit: 100 }), store.listProblemReports(100)]);
        const realJobs = jobs.filter((j) => !(j.payload && ['god_user','problem_report','payment','mew_account','mew_ledger','mew_payout'].includes(j.payload.kind)));
        return send(res, 200, { ok: true,
          counts: { users: users.length, activated: users.filter((u) => u.activated).length,
            jobs: realJobs.length, reports: reports.length,
            openReports: reports.filter((r) => r.reportStatus === 'open').length },
          users, jobs: realJobs, reports });
      }
      if (req.method === 'GET' && path === '/api/admin/reports') {
        return send(res, 200, { ok: true, reports: await store.listProblemReports(url.searchParams.get('limit') || 100) });
      }
      const reportMatch = path.match(/^\/api\/admin\/reports\/([\w-]+)$/);
      if (req.method === 'POST' && reportMatch) {
        const body = await readJson(req);
        if (!['open', 'working', 'resolved'].includes(body.status)) {
          return send(res, 400, { error: 'invalid_status', allowed: ['open', 'working', 'resolved'] });
        }
        const preset = body.status === 'resolved'
          ? '✅ Solve ho gaya! Ab phir try karo. Problem phir aaye toh naya report bhejo. / Solved — please try again.'
          : (body.status === 'working' ? '🛠️ Hum is par kaam kar rahe hain. Thoda time lagega — isi confirmation link par update milega.' : null);
        const report = await store.updateProblemReport(reportMatch[1], body.status,
          String(body.reply || '').trim().slice(0, 1000) || preset);
        if (!report) return send(res, 404, { error: 'report_not_found' });
        return send(res, 200, { ok: true, report });
      }
      if (req.method === 'POST' && path === '/api/admin/activate') {
        const body = await readJson(req);
        const email = String(body.email || '').trim().toLowerCase();
        if (!email) return send(res, 400, { error: 'email_required' });
        const user = await store.upsertUser({ email, activated: body.activated !== false,
          connections: body.connections || {} });
        return send(res, 200, { ok: true, user });
      }

      if (req.method === 'GET' && path === '/api/admin/mew/payouts') {
        return send(res, 200, await mew.adminListPayouts());
      }
      const payoutMatch = path.match(/^\/api\/admin\/mew\/payouts\/([\w-]+)$/);
      if (req.method === 'POST' && payoutMatch) {
        const body = await readJson(req);
        try { return send(res, 200, await mew.adminUpdatePayout(payoutMatch[1], body)); }
        catch (e) { return send(res, e.status || 500, { error: e.message, message: e.message2 || e.message }); }
      }
      return send(res, 404, { error: 'admin_route_not_found' });
    }

    // Everything below needs the API key when one is configured.
    if (config.apiKey && req.headers['x-api-key'] !== config.apiKey) {
      return send(res, 401, { error: 'unauthorized', message: 'Send header x-api-key.' });
    }

    // Connected accounts (masked — tokens never leave the server).
    if (req.method === 'GET' && path === '/api/accounts') {
      const accounts = await store.listAccounts(url.searchParams.get('email') || undefined);
      return send(res, 200, { accounts: accounts.filter((a) => !String(a.provider).startsWith('key:')).map((a) => ({
        email: a.email, provider: a.provider, accountId: a.accountId,
        displayName: a.displayName, status: a.status, tokenExpiresAt: a.tokenExpiresAt })) });
    }
    if (req.method === 'POST' && path === '/api/accounts/disconnect') {
      const body = await readJson(req);
      await store.deleteAccount(body.email || '', body.provider || '', body.accountId || '');
      return send(res, 200, { ok: true });
    }
    // Daily schedule per user (default 18:30 Asia/Kolkata).
    if (req.method === 'GET' && path === '/api/schedule') {
      const email = url.searchParams.get('email') || '';
      if (!email) return send(res, 400, { error: 'email_required' });
      return send(res, 200, { schedule: await store.getSchedule(email) });
    }
    if (req.method === 'POST' && path === '/api/schedule') {
      const body = await readJson(req);
      const email = String(body.email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return send(res, 400, { error: 'valid_email_required' });
      }
      const allowed = ['postTime', 'timezone', 'active', 'durationSeconds',
        'maxDurationSeconds', 'longVideoEveryDays', 'platforms', 'topics',
        'language', 'commentReply'];
      const patch = {};
      for (const k of allowed) if (body[k] !== undefined) patch[k] = body[k];
      if (patch.postTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(patch.postTime)) {
        return send(res, 400, { error: 'post_time_must_be_hh_mm_24h' });
      }
      if (patch.maxDurationSeconds) {
        patch.maxDurationSeconds = Math.min(180, Math.max(5, Number(patch.maxDurationSeconds)));
      }
      return send(res, 200, { ok: true, schedule: await store.saveSchedule(email, patch) });
    }

    if (req.method === 'POST' && path === '/api/jobs') {
      const body = await readJson(req);
      if (!JOB_TYPES.includes(body.type)) {
        return send(res, 400, { error: 'invalid_job_type', jobTypes: JOB_TYPES });
      }
      // Duplicate guard: manual + scheduler premake for same user/date
      // both rendered on 24 Dec and clogged the free queue. Return the
      // existing queued/running/done job instead of creating another.
      if (['premake_video', 'daily_autopilot'].includes(body.type) &&
          body.payload && body.payload.email && body.payload.date) {
        const email = String(body.payload.email).toLowerCase();
        const existing = (await store.listJobs({ limit: 200 }).catch(() => []))
          .find((j) => j.type === body.type &&
            ['queued', 'running', 'done'].includes(j.status) &&
            String((j.payload || {}).email || '').toLowerCase() === email &&
            (j.payload || {}).date === body.payload.date);
        if (existing) return send(res, 200, { job: existing, duplicatePrevented: true });
      }
      const job = await store.createJob({
        type: body.type,
        payload: body.payload && typeof body.payload === 'object' ? body.payload : {},
        userId: body.userId || null,
        runAt: body.runAt || null,
      });
      queue.enqueue(job.id, job.type);
      return send(res, 202, { job });
    }

    if (req.method === 'GET' && path === '/api/jobs') {
      const jobs = await store.listJobs({
        status: url.searchParams.get('status') || undefined,
        limit: url.searchParams.get('limit') || 50,
      });
      return send(res, 200, { jobs: jobs.filter((j) => !(j.payload && ['god_user','problem_report','payment','mew_account','mew_ledger','mew_payout'].includes(j.payload.kind))) });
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
        'GET /api/oauth/:provider/start', 'GET /api/oauth/:provider/callback',
        'POST /api/activate', 'GET /api/activate/status', 'POST /api/report', 'GET /api/report/:id', 'GET /api/admin/reports (x-admin-key)', 'POST /api/connect-key', 'GET /api/connect-key/status', 'GET /api/admin/overview (x-admin-key)',
        'GET /api/accounts?email=', 'GET|POST /api/schedule', 'POST /api/cron/tick (x-cron-secret)',
        'POST /api/payments/create-order', 'POST /api/payments/verify',
        'GET /media/:file.mp4', 'GET /privacy', 'GET /terms', 'GET /data-deletion', 'GET /api/cron/wake'],
    });
  } catch (err) {
    const code = err.message === 'invalid_json' || err.message === 'body_too_large' ? 400 : 500;
    return send(res, code, { error: err.message || 'server_error' });
  }
}

module.exports = { handler };
