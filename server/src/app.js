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
const factory = require('./factory'); // 12-agent editing factory
const contentAgent = require('./content-agent'); // full automatic content loop
const style3d = require('./style3d'); // apna 3D style engine
const brandLib = require('./brand'); // fixed brand style per user
const mechanism = require('./mechanism'); // auto mechanism/growth/safety/promo
const world = require('./world'); // World Engine
const director = require('./director'); // Clean Director training
const heartbeat = require('./heartbeat'); // Lightning worker alive saboot
const voiceEngine = require('./voice'); // human-like neural voice
const vgraphics = require('./vgraphics'); // free virtual graphics
const storage = require('./storage'); // copy-first backup (Telegram/Supabase)
const longform = require('./longform'); // long video chapter engine (3-15 min)
const fresh = require('./fresh'); // fresh illustration (normal default)
const civilization = require('./civilization'); // AI Civilization: 25 agents + memory, isi free server par
const civilizationWorld = require('./civilization-world'); // 3D world sync (https, mixed-content fix)
const memory = require('./memory'); // 512MB guard + health me RAM report
const ratelimit = require('./ratelimit'); // token bucket + load shedding
const studioClips = require('./studio-clips'); // andar ka clips mode (website UI nahi)

/* Secret compare timing-safe: galat key kitni der me reject hua,
   isse key ka andaza nahi lag sakta. */
function secretEqual(given, want) {
  const a = Buffer.from(String(given || ''));
  const b = Buffer.from(String(want || ''));
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}
/* Public job shape (30 Dec 2026 security fix): payload/result me user
   email, schedule, file path hote hain — bahar sirf status + upload
   link jayega. Poora job sirf admin overview (x-admin-key) me. */
const SENSITIVE_KINDS = ['god_user','problem_report','payment',
  'mew_account','mew_ledger','mew_payout','civilization_world_backup'];
function publicJob(j) {
  if (!j) return null;
  const r = j.result || {};
  const scheduledUploads = Array.isArray(r.scheduledUploads) ? r.scheduledUploads.slice(0, 5).map((u) => ({
    platform: u.platform || null, id: u.id || null, url: u.url || null,
    ok: Boolean(u.ok), scheduled: Boolean(u.scheduled),
    publishAt: u.publishAt || null, error: u.error || null })) : [];
  const uploads = Array.isArray(r.uploads) ? r.uploads.slice(0, 5).map((u) => ({
    platform: u.platform || null, id: u.id || null, url: u.url || null,
    scheduled: Boolean(u.scheduled), publishAt: u.publishAt || null })) : [];
  return { id: j.id, type: j.type, status: j.status,
    attempts: j.attempts || 0,
    date: (j.payload && j.payload.date) || null,
    error: j.status === 'failed' ? 'job_failed' : null,
    createdAt: j.createdAt || null, updatedAt: j.updatedAt || null,
    result: { title: r.title || (r.pack && r.pack.title) || null, uploads,
      scheduledUploads, scheduledError: r.scheduledError || null, scheduled: Boolean(r.scheduled), publishAt: r.publishAt || null } };
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const adminFailHits = new Map(); // galat admin key: max 10/min/IP
function adminFailLimited(ip) {
  const now = Date.now();
  const list = (adminFailHits.get(ip) || []).filter((t) => now - t < 60 * 1000);
  adminFailHits.set(ip, list);
  if (adminFailHits.size > 2000) memory.pruneMap(adminFailHits, { max: 2000 });
  return list.length >= 10;
}
function noteAdminFail(ip) {
  const list = adminFailHits.get(ip) || [];
  list.push(Date.now());
  adminFailHits.set(ip, list);
}

/* Safety headers har response par: clickjacking, MIME-sniffing aur
   referrer leak band; API jawab cache me nahi rakha jata. */
function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  // Media website (dusri origin) se chalta hai, isliye CORP cross-origin.
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
}
function send(res, status, body, extraHeaders = {}) {
  const data = JSON.stringify(body);
  securityHeaders(res);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data), 'Cache-Control': 'no-store', ...extraHeaders });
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
    const bp = safeStatus(() => queue.backpressureStatus());
    return { ...healthCache.body, memory: memory.memoryStatus(),
      pressure: bp, backpressure: bp,
      time: new Date(now).toISOString() };
  }
  const lanes = safeStatus(() => queue.laneStats());
  const pub = publicStatus();
  const hb = safeStatus(() => heartbeat.status());
  // lightningWorker = fresh heartbeat (serving), sirf URL configured nahi.
  pub.freeServers = { ...pub.freeServers,
    lightningWorker: Boolean(hb && hb.alive) };
  const body = { ...pub, lightningHeartbeat: hb, jobTypes: JOB_TYPES,
    assistants: safeStatus(() => agents.agentsStatus(lanes)),
    guardian: safeStatus(() => guardian.guardianStatus()),
    editor: safeStatus(() => editor.editorStatus()),
    verify: safeStatus(() => verify.verifyStatus()),
    editingFactory: safeStatus(() => factory.factoryStatus()),
    clipsMode: safeStatus(() => studioClips.studioClipsStatus()),
    contentAgent: safeStatus(() => contentAgent.contentAgentStatus()),
    style3d: safeStatus(() => style3d.style3dStatus()),
    brandStyle: safeStatus(() => brandLib.brandStatus()),
    mechanism: safeStatus(() => mechanism.mechanismStatus()),
    world: safeStatus(() => world.worldStatus()),
    cleanDirector: safeStatus(() => director.directorStatus()),
    voice: safeStatus(() => voiceEngine.voiceStatus()),
    virtualGraphics: safeStatus(() => vgraphics.vgraphicsStatus()),
    instagramTrends: safeStatus(() => trends.instagramTrendStatus()),
    backup: safeStatus(() => storage.backupStatus()),
    longform: safeStatus(() => longform.longformStatus()),
    fresh: safeStatus(() => fresh.freshStatus()),
    civilization: safeStatus(() => civilization.civilizationStatus()),
    civilizationWorld: safeStatus(() => civilizationWorld.civilizationWorldStatus()),
    clones: safeStatus(() => clones.clonesStatus(lanes)),
    rateLimit: safeStatus(() => ratelimit.status()),
    // Synthetic monitoring: bahar ka uptime checker /health?synthetic=1
    // par ye fields padh kar alert kar sakta hai (koi secret nahi).
    synthetic: { ready: true, check: 'GET /health',
      expect: { ok: true, maxQueueAgeSec: 1800 },
      queueAgeSec: safeStatus(() => queue.queueAgeSec()) } };
  healthCache = { at: now, body };
  const bp = safeStatus(() => queue.backpressureStatus());
  return { ...body, memory: memory.memoryStatus(),
    pressure: bp, backpressure: bp,
    time: new Date(now).toISOString() };
}

function readJson(req, limitBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooBig = false;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      // Limit se bada body drain karo (store nahi) taaki client ko
      // saaf 413/400 jawab mile, kata huwa connection nahi.
      if (size > limitBytes) { tooBig = true; return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (tooBig) return reject(new Error('body_too_large'));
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

async function providersSafeInstagramTrends(ig, niche, hashtags) {
  try {
    const providers = require('./providers');
    return await providers.instagramTrendSignals(ig, { niche, hashtags });
  } catch {
    return { status: 'instagram_trend_unavailable', mediaSeen: 0,
      categories: [], formats: [], weights: {},
      note: 'Instagram trend check could not run right now; reconnect Instagram and try again.' };
  }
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
  // AI Civilization world sync: page https://desihasidaily.github.io se
  // aata hai; is ek public route par CORS * hai (koi auth nahi, koi
  // secret nahi — sirf world snapshot, clock-monotonic rule ke saath).
  if (path.startsWith('/api/civilization-world')) {
    // CORS allowlist: sirf apni site ka origin echo, '*' nahi.
    if (origin && config.corsOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-world-token');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Max-Age', '86400');
  }
  securityHeaders(res);
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  // Health/keepalive ping kabhi rate-limit ya bhaari kaam ke peeche nahi.
  if (req.method === 'GET' && (path === '/' || path === '/health' || path === '/api/health')) {
    return send(res, 200, healthBody());
  }
  // Token bucket (per-IP, sensitive route sakht) + load shedding:
  // RAM critical ho toh non-essential 503, health/payment-verify/
  // oauth-callback hamesha chalenge (ratelimit.js).
  const gate = ratelimit.check(req, req.method, path,
    { pressure: memory.memoryStatus().pressure });
  if (!gate.allowed) {
    return send(res, gate.status,
      { error: gate.error, message: gate.message, retryAfterSec: gate.retryAfterSec },
      { 'Retry-After': String(gate.retryAfterSec) });
  }

  try {
    // Public (health upar fast-path me hai)
    if (req.method === 'GET' && path === '/api/status') return send(res, 200, publicStatus());
    if (req.method === 'GET' && path === '/api/backup/status') {
      return send(res, 200, { ok: true, backup: storage.backupStatus() });
    }
    // AI Civilization: 25 agents server par jeete hain, memory ke saath.
    // Page sirf display hai; duniya server par non-stop chalti hai.
    if (req.method === 'GET' && path === '/api/civilization') {
      return send(res, 200, await civilization.getState());
    }
    if (req.method === 'GET' && path === '/api/civilization/agent') {
      const mem = await civilization.getAgentMemory(url.searchParams.get('name') || '');
      return mem ? send(res, 200, mem)
        : send(res, 404, { error: 'agent_not_found', message: 'Ye agent nahi mila.' });
    }
    if (req.method === 'POST' && path === '/api/civilization/visit') {
      const body = await readJson(req).catch(() => ({}));
      return send(res, 200, await civilization.recordVisit(!!body.shared));
    }
    // AI Civilization 3D world sync (https): wahi ek world, hamesha
    // aage badhta hai. GET snapshot ya 404, POST max 2MB, purana/reset
    // clock 409. Koi delete/reset route hai hi nahi.
    if (req.method === 'GET' && path === '/api/civilization-world') {
      const r = await civilizationWorld.getWorld();
      return send(res, r.status, r.body);
    }
    if (req.method === 'GET' && path === '/api/civilization-world/backups') {
      const backups = await civilizationWorld.listBackups();
      return send(res, 200, { ok: true, count: backups.length, backups });
    }
    if (req.method === 'POST' && path === '/api/civilization-world/restore') {
      const r = await civilizationWorld.restoreFromBackup({ token: req.headers['x-world-token'] });
      return send(res, r.status, r.body);
    }
    if (req.method === 'POST' && path === '/api/civilization-world') {
      let body;
      try {
        body = await readJson(req, 2 * 1024 * 1024);
      } catch (e) {
        if (e.message === 'body_too_large') {
          return send(res, 413, { ok: false, error: 'snapshot too large (max 2MB)' });
        }
        return send(res, 400, { ok: false, error: 'body is not valid JSON' });
      }
      const r = await civilizationWorld.saveWorld(body, { token: req.headers['x-world-token'] });
      return send(res, r.status, r.body);
    }
    // Visitor agent ko asli chhota kaam de sakta hai (whitelist type hi).
    if (req.method === 'POST' && path === '/api/civilization/task') {
      const body = await readJson(req).catch(() => ({}));
      const result = await civilization.doVisitorTask(body.type, body.topic);
      return send(res, result.ok ? 200 : 400, result);
    }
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
    // Editing Factory: script do, 12 agent ka plan lo (render nahi).
    if (req.method === 'GET' && path === '/api/factory/plan') {
      const plan = factory.planFactory({
        topic: url.searchParams.get('topic') || '',
        title: url.searchParams.get('title') || '',
        script: url.searchParams.get('script') || '',
        seconds: Number(url.searchParams.get('seconds')) || 45,
        language: url.searchParams.get('language') || 'hi',
        qualityTier: url.searchParams.get('tier') === 'premium'
          ? 'premium' : 'normal' });
      return send(res, 200, { ok: true, ...factory.factoryStatus(),
        summary: factory.factorySummary(plan),
        weakScenes: plan.weakScenes,
        renderOpts: plan.renderOpts });
    }
    // 3D Style Engine: story do, top-3 style suggestion + scene plan lo.
    if (req.method === 'GET' && path === '/api/mechanism') {
      return send(res, 200, { ok: true, ...mechanism.mechanismStatus() });
    }
    if (req.method === 'GET' && path === '/api/mechanism/plan') {
      const plan = mechanism.mechanismPlan({
        title: url.searchParams.get('title') || '',
        lines: [url.searchParams.get('story') || ''].filter(Boolean),
        niche: url.searchParams.get('niche') || '',
        language: url.searchParams.get('language') || 'hi' });
      return send(res, 200, { ok: true, plan });
    }
    if (req.method === 'GET' && path === '/api/world') {
      const w = world.detectWorld(url.searchParams.get('story') || '',
        url.searchParams.get('niche') || '');
      return send(res, 200, { ok: true, ...world.worldStatus(), detected: w });
    }
    if (req.method === 'GET' && path === '/api/director') {
      const story = url.searchParams.get('story') || '';
      const plan = style3d.planStyle3d({ lines: [story].filter(Boolean),
        realistic: true });
      return send(res, 200, { ok: true, ...director.directorStatus(),
        scenePlan: plan.scenes.map((sc) => ({
          prop: sc.prop,
          director: director.directScene(sc, { pro: true }) })) });
    }
    // Long video plan: title/story do, chapters + segments + timestamps lo.
    if (req.method === 'GET' && path === '/api/longform/plan') {
      const plan = longform.planLongVideo({
        title: url.searchParams.get('title') || '',
        topic: url.searchParams.get('topic') || '',
        story: url.searchParams.get('story') || '',
        niche: url.searchParams.get('niche') || '',
        language: url.searchParams.get('language') === 'en' ? 'en' : 'hi',
        targetMinutes: Number(url.searchParams.get('minutes')) || 8,
        qualityTier: url.searchParams.get('tier') === 'premium'
          ? 'premium' : 'normal' });
      return send(res, 200, { ok: true, ...longform.longformStatus(), plan });
    }
    // Fresh illustration plan: script lines do, scene per line lo.
    if (req.method === 'GET' && path === '/api/fresh/plan') {
      const lines = String(url.searchParams.get('lines') || '')
        .split('|').map((x) => x.trim()).filter(Boolean).slice(0, 6);
      const plan = fresh.planFreshScenes({
        title: url.searchParams.get('title') || '', lines });
      return send(res, 200, { ok: true, ...fresh.freshStatus(), plan });
    }
    if (req.method === 'GET' && path === '/api/style3d/realistic') {
      return send(res, 200, { ok: true, ...style3d.realisticStatus() });
    }
    if (req.method === 'GET' && path === '/api/style3d/suggest') {
      const plan = style3d.planStyle3d({
        topic: url.searchParams.get('topic') || '',
        title: url.searchParams.get('title') || '',
        realistic: url.searchParams.get('realistic') !== '0',
        lines: [url.searchParams.get('story') || ''].filter(Boolean) });
      return send(res, 200, { ok: true, ...style3d.style3dStatus(),
        suggestions: plan.suggestions,
        chosen: { id: plan.style.id, label: plan.style.label },
        scenes: plan.scenes });
    }
    // Virtual Graphics: free layers ki list + tier plan.
    if (req.method === 'GET' && path === '/api/vgraphics') {
      return send(res, 200, { ok: true, ...vgraphics.vgraphicsStatus(),
        plan: vgraphics.vgraphicsPlan({
          premium: url.searchParams.get('tier') === 'premium' }) });
    }
    if (req.method === 'GET' && path === '/api/voice/choose') {
      const profile = voiceEngine.chooseVoice({
        language: url.searchParams.get('language') || 'hi',
        niche: url.searchParams.get('niche') || '',
        topic: url.searchParams.get('topic') || '',
        title: url.searchParams.get('title') || '',
        lines: [url.searchParams.get('story') || ''].filter(Boolean),
        voiceSeed: url.searchParams.get('seed') || 'god-ai' });
      return send(res, 200, { ok: true, ...voiceEngine.voiceStatus(),
        chosen: profile });
    }
    // Recent Instagram trend check: GET = status/how, POST {email,niche,
    // hashtags} = connected IG account se official Hashtag Search.
    // Sirf format/category/velocity — caption/audio copy kabhi nahi.
    if (req.method === 'GET' && path === '/api/trends/instagram') {
      return send(res, 200, { ok: true, ...trends.instagramTrendStatus(),
        how: 'POST {email, niche} with a connected Creator/Business Instagram account. GOD AI checks recent (24h) + top Reels by hashtag and uses only the format/category trend.' });
    }
    if (req.method === 'POST' && path === '/api/trends/instagram') {
      const body = await readJson(req).catch(() => ({}));
      const email = String(body.email || '').trim().toLowerCase();
      const niche = String(body.niche || '').slice(0, 120);
      const hashtags = Array.isArray(body.hashtags)
        ? body.hashtags.slice(0, 4) : body.hashtags;
      let instagram = null;
      if (email) {
        const accounts = await store.listAccounts(email).catch(() => []);
        const ig = accounts.find((a) => a.provider === 'instagram' &&
          a.status === 'connected');
        if (ig) instagram = await providersSafeInstagramTrends(ig, niche, hashtags);
      }
      if (!instagram) {
        instagram = await trends.fetchInstagramTrendSignals({ niche, hashtags });
      }
      const live = await trends.fetchLiveTrendSignals({}).catch(() => null);
      const pick = trends.pickTopic({ topics: content.TOPICS,
        seed: email || 'god-ai', niche: niche || undefined,
        liveSignals: live,
        instagramSignals: instagram.status === 'checked' ? instagram : null });
      return send(res, 200, { ok: true, instagram, pick,
        note: 'Instagram trend = format/category/engagement-velocity only. No caption, audio, creator or video is copied.' });
    }
    if (req.method === 'GET' && path === '/api/trends/today') {
      const live = await trends.fetchLiveTrendSignals({}).catch(() => null);
      const pick = trends.pickTopic({ topics: content.TOPICS,
        seed: url.searchParams.get('seed') || 'god-ai',
        niche: url.searchParams.get('niche') || undefined,
        liveSignals: live });
      return send(res, 200, { ok: true, date: new Date().toISOString().slice(0, 10),
        pick, note: 'Topic season/tyohar, weekday, niche, purane views, live trend aur recent Instagram Reels format signal se chuna jata hai. Headline/caption/audio kabhi copy nahi hota.' });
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
      // CORS: upar allowlist origin hi milega, '*' nahi (token route).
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
    const mediaMatch = path.match(/^\/media\/([\w-]+\.(mp4|mp3|wav|ogg))$/);
    if (req.method === 'GET' && mediaMatch) {
      const file = path.join(render.mediaDir(), mediaMatch[1]);
      if (!fs.existsSync(file)) return send(res, 404, { error: 'media_not_found_or_expired' });
      const stat = fs.statSync(file);
      const type = { mp4: 'video/mp4', mp3: 'audio/mpeg',
        wav: 'audio/wav', ogg: 'audio/ogg' }[mediaMatch[2]];
      // Chunk/stream: poori file RAM me kabhi nahi; Range par sirf
      // manga hua hissa stream hota hai (player seek / Instagram
      // fetch dono halke rehte hain).
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
      if (range && (range[1] || range[2])) {
        let start = range[1] ? Number(range[1]) : 0;
        let end = range[2] ? Number(range[2]) : stat.size - 1;
        if (!range[1]) { start = Math.max(0, stat.size - Number(range[2])); end = stat.size - 1; }
        if (start > end || start >= stat.size) {
          res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
          return res.end();
        }
        end = Math.min(end, stat.size - 1);
        res.writeHead(206, { 'Content-Type': type,
          'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes',
          'Content-Range': `bytes ${start}-${end}/${stat.size}` });
        return fs.createReadStream(file,
          { start, end, highWaterMark: 65536 }).pipe(res);
      }
      res.writeHead(200, { 'Content-Type': type,
        'Content-Length': stat.size, 'Accept-Ranges': 'bytes' });
      return fs.createReadStream(file, { highWaterMark: 65536 }).pipe(res);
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
      // report limit token bucket se upar lag chuka (5/ghanta/IP)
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
      // payment limit token bucket se upar lag chuka (20/ghanta/IP, attempt ginna jata hai)
      const body = await readJson(req);
      try {
        const order = await payments.createOrder(body);
        return send(res, 200, order);
      } catch (e) {
        // Andar ka error (function naam wagera) user ki screen par kabhi nahi.
        return send(res, e.status || 500, { error: e.status ? e.message : 'payment_failed',
          message: e.message2 || 'Payment abhi start nahi ho paya. Paisa nahi kata hai — thodi der baad phir try karo.' });
      }
    }
    // GOD AI live donation shoutouts (public, naam+amount sirf):
    // vertical-live encoder poll karta hai, paisa confirm hote hi
    // donor ka naam live par announce hota hai. Rate-limit normal
    // bucket (120/min/IP) + payments.js me 10s cache.
    if (req.method === 'GET' && path === '/api/donation-shoutouts') {
      return send(res, 200, await payments.listDonationShoutouts(null, {
        since: url.searchParams.get('since') || '',
        product: url.searchParams.get('product') || 'god_donation',
        limit: url.searchParams.get('limit') || 20 }));
    }
    if (req.method === 'POST' && path === '/api/payments/verify') {
      const body = await readJson(req);
      try {
        return send(res, 200, await payments.verifyPayment(body));
      } catch (e) {
        return send(res, e.status || 500, { error: e.status ? e.message : 'payment_verify_failed',
          message: e.message2 || 'Payment verify nahi ho paya. Paisa kata ho toh payment ID sambhal kar rakho aur report karo.' });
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
      const adminIp = ratelimit.clientIp(req);
      if (adminFailLimited(adminIp)) {
        return send(res, 429, { error: 'admin_rate_limited', message: 'Bahut galat try. Ek minute baad try karo.' });
      }
      if (!secretEqual(req.headers['x-admin-key'], config.adminKey)) {
        noteAdminFail(adminIp);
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
    if (config.apiKey && !secretEqual(req.headers['x-api-key'], config.apiKey)) {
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
        'language', 'commentReply', 'brandChangeRequest', 'channelName', 'niche'];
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
            (j.payload || {}).date === body.payload.date && !(body.type === 'premake_video' && j.status === 'done' && !(j.result || {}).scheduled));
        if (existing) return send(res, 200, { job: publicJob(existing), duplicatePrevented: true });
      }
      const job = await store.createJob({
        type: body.type,
        payload: body.payload && typeof body.payload === 'object' ? body.payload : {},
        userId: body.userId || null,
        runAt: body.runAt || null,
      });
      queue.enqueue(job.id, job.type);
      return send(res, 202, { job: publicJob(job) });
    }

    if (req.method === 'GET' && path === '/api/jobs') {
      // Security: pehle bina login poori job list (sab user ke email
      // samet, 12MB+) bahar jati thi. Ab sirf apne email ke job,
      // max 20, safe shape me. Poori list = admin overview only.
      const email = String(url.searchParams.get('email') || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return send(res, 400, { error: 'valid_email_required' });
      }
      const limit = Math.min(20, Math.max(1,
        Number(url.searchParams.get('limit')) || 20));
      const jobs = await store.listJobsByEmail(email, {
        status: url.searchParams.get('status') || undefined, limit: 200,
      });
      const mine = jobs.filter((j) =>
        !(j.payload && SENSITIVE_KINDS.includes(j.payload.kind)) &&
        String((j.payload || {}).email || '').toLowerCase() === email)
        .slice(0, limit).map(publicJob);
      return send(res, 200, { jobs: mine });
    }

    const jobMatch = path.match(/^\/api\/jobs\/([\w-]+)(\/cancel|\/retry)?$/);
    if (jobMatch) {
      const [, id, action] = jobMatch;
      // Galat id par Supabase ka raw error bahar jata tha — pehle format.
      if (!UUID_RE.test(id)) return send(res, 400, { error: 'invalid_job_id' });
      const job = await store.getJob(id);
      if (!job || (job.payload && SENSITIVE_KINDS.includes(job.payload.kind))) {
        return send(res, 404, { error: 'job_not_found' });
      }
      if (req.method === 'GET' && !action) {
        return send(res, 200, { job: publicJob(job) });
      }
      if (req.method === 'POST' && (action === '/cancel' || action === '/retry')) {
        // Cancel/retry owner-only: bina admin key koi dusre ka video
        // band/dobara nahi kar sakta.
        if (!config.adminKey) return send(res, 503, { error: 'admin_not_configured' });
        const ip = ratelimit.clientIp(req);
        if (adminFailLimited(ip)) return send(res, 429, { error: 'admin_rate_limited' });
        if (!secretEqual(req.headers['x-admin-key'], config.adminKey)) {
          noteAdminFail(ip);
          return send(res, 401, { error: 'admin_unauthorized' });
        }
        if (action === '/cancel') {
          if (['done', 'failed', 'cancelled'].includes(job.status)) {
            return send(res, 409, { error: 'job_already_finished', job: publicJob(job) });
          }
          return send(res, 200, { job: publicJob(await store.updateJob(id, { status: 'cancelled' })) });
        }
        const updated = await store.updateJob(id, { status: 'queued', attempts: 0, error: null, result: null });
        queue.enqueue(id, job.type);
        return send(res, 202, { job: publicJob(updated) });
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
        'GET /api/donation-shoutouts',
        'GET /media/:file.(mp4|mp3|wav|ogg) (Range stream)', 'GET /privacy', 'GET /terms', 'GET /data-deletion', 'GET /api/cron/wake'],
    });
  } catch (err) {
    const code = err.message === 'invalid_json' || err.message === 'body_too_large' ? 400 : 500;
    if (code === 500) console.error('api error:', String(err && err.message || err).slice(0, 300));
    return send(res, code, { error: code === 400 ? err.message : 'server_error' });
  }
}

module.exports = { handler };
