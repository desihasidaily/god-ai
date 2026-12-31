'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.GOD_MEMORY_LIMIT_MB='512'; const { renderProfile } = require('../src/render');
test('short on 512MB uses memory-light 540x960 profile (29 Dec OOM)', () => {
  const p = renderProfile(45, 720, 1280);
  assert.equal(p.width, 540); assert.equal(p.height, 960);
  assert.equal(p.fps, 20); assert.equal(p.preset, 'ultrafast');
  assert.equal(p.crf, 25); assert.equal(p.maxScenes, 4);
  assert.equal(p.smallServer, true);
  assert.match(p.x264Params, /threads=1.*bframes=0/);
});
test('premium on 512MB capped 540 but cleaner than normal', () => {
  const p = renderProfile(45, 1080, 1920, false, 'premium');
  assert.equal(p.width, 540); assert.equal(p.height, 960);
  assert.equal(p.crf, 21); assert.equal(p.fps, 24);
  assert.equal(p.preset, 'ultrafast');
});
test('150s long premake uses light free-tier profile', () => {
  const p = renderProfile(150, 720, 1280);
  assert.equal(p.width, 540); assert.equal(p.height, 960);
  assert.equal(p.fps, 20); assert.equal(p.preset, 'ultrafast');
  assert.ok(p.maxScenes >= 3); // long me bhi multiple cuts (27 Dec)
});
test('light fallback is single scene', () => {
  assert.equal(renderProfile(150, 540, 960, true).maxScenes, 1);
});
test('no watermark for anyone (owner rule 26 Dec 2026)', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/render.js'), 'utf8');
  assert.ok(!/drawtext[^`]*text='GOD AI'/.test(src), 'video par GOD AI watermark nahi hona chahiye');
});
