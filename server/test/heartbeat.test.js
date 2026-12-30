'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const hb = require('../src/heartbeat');

test('no heartbeat yet = not alive', () => {
  hb._setLastSeen(0);
  assert.equal(hb.status().alive, false);
  assert.equal(hb.status().ageSec, null);
});

test('fresh heartbeat = alive, stale = not alive', () => {
  const now = Date.now();
  hb._setLastSeen(now - 60 * 1000);
  assert.equal(hb.status(now).alive, true);
  assert.equal(hb.status(now).ageSec, 60);
  hb._setLastSeen(now - 10 * 60 * 1000);
  assert.equal(hb.status(now).alive, false);
});
