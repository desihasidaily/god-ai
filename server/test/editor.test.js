'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const editor = require('../src/editor'); const hasFfmpeg=(()=>{try{execFileSync('ffmpeg',['-version']);return true;}catch{return false;}})();

test('editor: mood se sahi pro preset chunta hai', () => {
  assert.equal(editor.editPlan({ topic: 'mandir bhakti aarti' }).preset,
    'devotional_golden');
  assert.equal(editor.editPlan({ title: 'Funny mummy comedy skit' }).preset,
    'comedy_pop');
  assert.equal(editor.editPlan({ topic: 'heartwarming kahani' }).preset,
    'emotional_soft');
  assert.equal(editor.editPlan({ topic: 'smartphone fact tips' }).preset,
    'clean_fact');
  assert.equal(editor.editPlan({ topic: 'kuch bhi' }).preset, 'vibrant_default');
});

test('editor: premium recipe normal se strong hai', () => {
  const normal = editor.editPlan({ topic: 'drama', seconds: 45 });
  const premium = editor.editPlan({ topic: 'drama', seconds: 45,
    qualityTier: 'premium' });
  assert.equal(premium.caption.style, 'karaoke_3word');
  assert.equal(premium.caption.maxWords, 3);
  assert.ok(premium.audio.loudnorm);
  assert.equal(normal.audio.loudnorm, null);
  assert.ok(premium.hookSeconds >= normal.hookSeconds);
  assert.ok(premium.pacing.suggestedScenes >= normal.pacing.suggestedScenes);
  assert.ok(premium.grade.includes('colorbalance'));
  assert.ok(editor.editorStatus().presets.length >= 6);
});

test('editor: QC stderr parse — black, silence, volume', () => {
  const parsed = editor.parseQcStderr([
    '[blackdetect] black_start:0 black_end:2.5 black_duration:2.5',
    '[silencedetect] silence_start: 1.0',
    '[silencedetect] silence_end: 5.0 | silence_duration: 4.0',
    '[Parsed_volumedetect] mean_volume: -40.2 dB',
    '[Parsed_volumedetect] max_volume: -0.0 dB',
  ].join('\n'));
  assert.equal(parsed.black[0].duration, 2.5);
  assert.equal(parsed.silences[0].duration, 4.0);
  assert.equal(parsed.meanVolumeDb, -40.2);
  assert.equal(parsed.maxVolumeDb, -0.0);
});

test('editor: complaint guard — bina voice/caption critical', () => {
  const issues = editor.complaintGuard({ video: {
    voiceSource: 'none', editing: { captionChunks: 0 },
    source: 'code_animation', music: { source: 'generated_original' },
    thumbnail: null } });
  const codes = issues.map((i) => i.code);
  assert.ok(codes.includes('no_voice'));
  assert.ok(codes.includes('no_captions'));
  assert.equal(issues.find((i) => i.code === 'no_voice').severity, 'critical');
  assert.ok(issues.every((i) => i.fix));
});

function makeVideo(file, { color = '0x3366cc', audio = 'sine=frequency=440:sample_rate=44100',
  seconds = 6, size = '360x640' } = {}) {
  execFileSync('ffmpeg', ['-v', 'error', '-y',
    '-f', 'lavfi', '-i', `gradients=s=${size}:c0=${color}:c1=0xffaa33:speed=0.05:d=${seconds}:r=25`,
    '-f', 'lavfi', '-i', audio,
    '-t', String(seconds), '-c:v', 'libx264', '-preset', 'ultrafast',
    '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file]);
  return file;
}

test('editor: QC achhe video ko pass, black+silent ko critical deta hai', {skip:!hasFfmpeg}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'god-editor-'));
  try {
    const good = makeVideo(path.join(dir, 'good.mp4'));
    const goodQc = await editor.qcVideo(good, { seconds: 6, width: 360 });
    assert.equal(goodQc.ok, true);
    assert.equal(goodQc.pass, true, JSON.stringify(goodQc.issues));
    assert.ok(goodQc.score >= 70);
    assert.ok(goodQc.measured.meanVolumeDb > -38);

    const bad = makeVideo(path.join(dir, 'bad.mp4'),
      { color: '0x000000', audio: 'anullsrc=channel_layout=stereo:sample_rate=44100' });
    // c1 bhi kala karo taaki sach me black frame bane
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi',
      '-i', 'color=c=black:s=360x640:r=25:d=6', '-f', 'lavfi',
      '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
      '-t', '6', '-c:v', 'libx264', '-preset', 'ultrafast',
      '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', bad]);
    const badQc = await editor.qcVideo(bad, { seconds: 6, width: 360 });
    assert.equal(badQc.pass, false);
    assert.equal(badQc.retryable, true);
    const codes = badQc.issues.map((i) => i.code);
    assert.ok(codes.includes('black_frames'), codes.join(','));
    assert.ok(codes.includes('long_silence') || codes.includes('too_quiet'),
      codes.join(','));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('editor: polish raw video ko vertical pro bana kar QC deta hai', {skip:!hasFfmpeg}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'god-editor-'));
  try {
    const raw = makeVideo(path.join(dir, 'raw.mp4'), { size: '640x360' });
    const edited = await editor.polishVideo(raw, { topic: 'comedy funny' });
    assert.ok(fs.existsSync(edited.filePath));
    assert.equal(edited.editor.preset, 'comedy_pop');
    // 512MB memory-light profile: 540x960 (29 Dec OOM fix)
    assert.equal(edited.qc.measured.width, 540);
    assert.equal(edited.qc.measured.height, 960);
    fs.unlinkSync(edited.filePath);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
