'use strict';
require('./redact').installConsoleRedaction(); // secret/password log me kabhi nahi
const http = require('node:http');
const { config, envFileStatus } = require('./config');
const { handler } = require('./app');
const queue = require('./queue');
const scheduler = require('./scheduler');
const civilization = require('./civilization');
const memory = require('./memory');
const voiceEngine = require('./voice');
const heartbeat = require('./heartbeat');
const os = require('node:os');
const path = require('node:path');

const server = http.createServer(handler);
// Hang fix: aadha khula/slow connection hamesha ke liye socket na roke.
server.headersTimeout = 10000;
server.requestTimeout = 120000;
server.keepAliveTimeout = 5000;
server.listen(config.port, async () => {
  console.log(`god-ai-server listening on :${config.port} (${config.nodeEnv})`);
  console.log(`store: ${config.supabase.configured ? 'supabase' : 'memory (dev only)'}`);
  if (envFileStatus.loaded) console.log(
    `env file: ${envFileStatus.keysLoaded} value(s) loaded (host env wins)`);
  // Startup temp cleanup: crash/OOM hue job ke bache frame folder +
  // music/voice temp saaf. Render .mp4 kabhi nahi udta (copy-first).
  memory.cleanupTemp(config.mediaDir || path.join(os.tmpdir(), 'god-ai-media'),
    { maxAgeMs: 2 * 3600 * 1000 })
    .then((r) => { if (r.removed) console.log(
      `temp cleanup: ${r.removed} item, ${Math.round(r.bytesFreed / 1048576)}MB freed`); })
    .catch(() => {});
  // Har 30 min: purana intermediate temp saaf + voice cache cap/TTL
  // prune. Render .mp4 kabhi nahi udta (copy-first rule memory.js).
  const mediaPath = config.mediaDir || path.join(os.tmpdir(), 'god-ai-media');
  setInterval(() => {
    memory.cleanupTemp(mediaPath, { maxAgeMs: 2 * 3600 * 1000 }).catch(() => {});
    voiceEngine.pruneVoiceCache(path.join(mediaPath, 'voice-cache'))
      .catch(() => {});
  }, 30 * 60 * 1000).unref?.();
  voiceEngine.pruneVoiceCache(path.join(mediaPath, 'voice-cache'))
    .catch(() => {});
  heartbeat.start({ role: config.workerRole,
    memoryLimitMb: Number(process.env.GOD_MEMORY_LIMIT_MB) || 512 });
  if (config.workerRole === 'premake') {
    // Lightning 16GB premake worker: scheduler + civilization Render
    // par hi rahenge (ek hi scheduler = duplicate job nahi banta).
    // Ye server sirf queued premake/daily render claim karke chalata hai.
    console.log('worker role: premake-only (scheduler/civilization off)');
    setInterval(() => { queue.resumeQueued().catch(() => {}); },
      2 * 60 * 1000).unref?.(); // naye premake job ke liye halki poll
  } else {
    scheduler.start((queued) => queued.forEach((q) => queue.enqueue(q.jobId, q.type)));
    civilization.start(); // 25 agents isi free server par non-stop jeete hain
  }
  const resumed = await queue.resumeQueued();
  if (resumed) console.log(`resumed ${resumed} queued job(s)`);
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
