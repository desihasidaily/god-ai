'use strict';
const http = require('node:http');
const { config } = require('./config');
const { handler } = require('./app');
const queue = require('./queue');
const scheduler = require('./scheduler');
const civilization = require('./civilization');

const server = http.createServer(handler);
// Hang fix: aadha khula/slow connection hamesha ke liye socket na roke.
server.headersTimeout = 10000;
server.requestTimeout = 120000;
server.keepAliveTimeout = 5000;
server.listen(config.port, async () => {
  console.log(`god-ai-server listening on :${config.port} (${config.nodeEnv})`);
  console.log(`store: ${config.supabase.configured ? 'supabase' : 'memory (dev only)'}`);
  scheduler.start((queued) => queued.forEach((q) => queue.enqueue(q.jobId, q.type)));
  civilization.start(); // 25 agents isi free server par non-stop jeete hain
  const resumed = await queue.resumeQueued();
  if (resumed) console.log(`resumed ${resumed} queued job(s)`);
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
