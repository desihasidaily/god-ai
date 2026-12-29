'use strict';
// 29 Dec 2026 OOM loop regression: 45s premake render 512MB me fit ho.
const test = require('node:test');
const assert = require('node:assert/strict');
const memory = require('../src/memory');
const { renderProfile, expandPunchCuts } = require('../src/render');

test('small server flag default 512MB par on hai', () => {
  assert.equal(memory.SMALL_SERVER, memory.LIMIT_MB <= 640);
});

test('45s profile 540x960, shots cap 6 (19 shots = ~750MB peak tha)', () => {
  const p = renderProfile(45, 720, 1280);
  assert.equal(p.width, 540); assert.equal(p.height, 960);
  const scenes = Array.from({ length: 6 }, (_, i) => ({
    cartoon: { duration: 7.5, fresh: true }, duration: 7.5, shotVariant: i,
  }));
  const shots = expandPunchCuts(scenes, 45, 'normal', 0.22);
  assert.ok(shots.length <= 6, `shots ${shots.length} > 6`);
});

test('render active counter nested-safe hai (civilization pause)', () => {
  assert.equal(memory.isRenderActive(), false);
  memory.beginRender(); memory.beginRender();
  assert.equal(memory.isRenderActive(), true);
  memory.endRender();
  assert.equal(memory.isRenderActive(), true);
  memory.endRender();
  assert.equal(memory.isRenderActive(), false);
});

test('queue: maker chalte time dusri lane band (512MB serial)', () => {
  const queue = require('../src/queue');
  const lanes = queue._test.lanes;
  lanes.maker.active = 1;
  lanes.distributor.pending.push('memory-light-fake');
  queue._test.drain('distributor');
  assert.equal(lanes.distributor.active, 0);
  assert.ok(lanes.distributor.pending.includes('memory-light-fake'));
  lanes.distributor.pending = lanes.distributor.pending
    .filter((x) => x !== 'memory-light-fake');
  lanes.maker.active = 0;
});
