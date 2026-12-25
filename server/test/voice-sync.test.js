'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const content = require('../src/content');
const render = require('../src/render');

test('voice-sync: script expands to target duration word count', () => {
  for (const seconds of [35, 45]) {
    const pack = content.templatePack(content.TOPICS[4],
      { seconds, seed: 'roni555singha@gmail.com', date: new Date('2026-12-26T12:00:00Z') });
    const target = content.targetWords(seconds);
    const got = content.scriptWords(pack.scriptLines);
    assert.ok(got >= target * 0.92, `${seconds}s: ${got} words < target ${target}`);
    // Estimated voice fills the slot minus outro, not half of it.
    assert.ok(content.estVoiceSeconds(pack.scriptLines) >= (seconds - 2.4) * 0.9);
    assert.equal(pack.scriptLines[pack.scriptLines.length - 2], pack.punchline);
    assert.match(pack.scriptLines[pack.scriptLines.length - 1], /\?/);
  }
});

test('voice-sync: captions follow voice timing, inside voice duration', () => {
  const pack = content.templatePack(content.TOPICS[0],
    { seconds: 40, seed: 'simantarahang95@gmail.com', date: new Date('2026-12-26T12:00:00Z') });
  const voiceSeconds = content.estVoiceSeconds(pack.scriptLines);
  const chunks = render.captionChunks(pack.scriptLines, voiceSeconds);
  assert.ok(chunks.length >= pack.scriptLines.length);
  assert.equal(chunks[0].start, 0);
  for (let i = 0; i < chunks.length; i++) {
    assert.ok(chunks[i].end > chunks[i].start, `chunk ${i} empty`);
    assert.ok(chunks[i].end <= voiceSeconds + 0.001, `chunk ${i} past voice`);
    if (i) assert.ok(Math.abs(chunks[i].start - chunks[i - 1].end) < 0.001,
      `chunk ${i} overlaps/gaps previous`);
  }
  // Last subtitle ends when voice ends — not stretched over video.
  assert.ok(Math.abs(chunks[chunks.length - 1].end - voiceSeconds) < 0.01);
  // Longer lines get more caption time than short lines.
  const byLine = {};
  for (const c of chunks) byLine[c.line] = (byLine[c.line] || 0) + (c.end - c.start);
  const lens = pack.scriptLines.map((l) => l.split(/\s+/).length);
  const longest = lens.indexOf(Math.max(...lens));
  const shortest = lens.indexOf(Math.min(...lens));
  assert.ok(byLine[longest] >= byLine[shortest]);
});

test('voice-sync: video trims to voice + outro, no silent tail', () => {
  assert.equal(render.fitSeconds(45, 20, 180), 22.4); // short voice -> trim
  assert.equal(render.fitSeconds(150, 36, 180), 38.4); // long slot, short script
  assert.equal(render.fitSeconds(35, 40, 180), 42.4); // long voice -> extend
  assert.equal(render.fitSeconds(45, null, 180), 45); // no voice -> requested
  assert.equal(render.fitSeconds(45, 300, 180), 180); // cap respected
});
