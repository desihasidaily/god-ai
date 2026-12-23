'use strict';
const http = require('node:http');
const { config } = require('./config');
const { handler } = require('./app');
const queue = require('./queue');

const server = http.createServer(handler);
server.listen(config.port, async () => {
  console.log(`god-ai-server listening on :${config.port} (${config.nodeEnv})`);
  console.log(`store: ${config.supabase.configured ? 'supabase' : 'memory (dev only)'}`);
  const resumed = await queue.resumeQueued();
  if (resumed) console.log(`resumed ${resumed} queued job(s)`);
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
