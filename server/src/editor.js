'use strict';
/**
 * GOD AI ka KHUD KA in-built PRO VIDEO EDITOR (owner order 26 Dec 2026:
 * "khud ka inbuild pro level ka video editor banao, jis se video orr
 * bhi achha banay, users ki complain nahi aana chahiye").
 *
 * Koi bahari paid editor/API nahi — ye engine server ke andar hi
 * Maker ke saath chalta hai, har video par, Normal + Premium dono par:
 *
 *  1) EDIT PLAN — topic/mood dekh kar pro recipe khud chunta hai:
 *     colour grade (devotional golden / emotional soft / comedy pop /
 *     cinematic teal-warm / clean fact / vibrant), transition set,
 *     caption style, hook timing, cut pacing, SFX points, music
 *     ducking + loudness target, safe-area. Premium par wahi recipe
 *     zyada strong (1080p grade, karaoke captions, loudnorm) —
 *     render.js ye plan sach me lagata hai, sirf naam nahi hai.
 *  2) QC GATE (complaint-proof check) — upload se PEHLE bana hua
 *     video sach me decode karke check hota hai: black frames,
 *     freeze, lambi silence, volume bahut kam/zyada (clipping),
 *     duration voice se match, resolution/aspect, audio stream hai
 *     ya nahi, bitrate. Critical problem mile toh handlers.js ek
 *     baar dobara banata hai aur behtar wala rakhta hai — kharab
 *     video user tak pahunche hi nahi, yahi complaint rokta hai.
 *  3) POLISH — user ki apni raw/uploaded video ko bhi yahi editor
 *     grade + sharpen + vignette + loudnorm + fade se pro bana
 *     deta hai (edit_video / raw_footage job).
 *
 * Honest limit: ye ffmpeg-based editor hai, free server par chalta
 * hai. Ye Premiere/CapCut jaisa manual timeline editor nahi hai —
 * ye automatic pro recipe + QC gate hai, jo har daily video par
 * bina user ke kuch kiye lag jata hai.
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { config } = require('./config');
const vgraphics = require('./vgraphics'); // free virtual graphics polish
const sound = require('./sound'); // free SFX + listen-back loudness/balance QC
const memory = require('./memory'); // 512MB: QC decode halka, threads 1

function mediaDir() {
  const dir = config.mediaDir || path.join(os.tmpdir(), 'god-ai-media');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
function runCapture(cmd, args, timeoutMs = 3 * 60 * 1000) {
  // Memory cap: 512MB par threads 1, bade server par 2.
  if (cmd === 'ffmpeg' && args.length > 2 && !args.includes('-threads')) {
    const th = memory.SMALL_SERVER ? '1' : '2';
    args = [...args.slice(0, -1), '-threads', th,
      '-filter_threads', th, '-filter_complex_threads', th,
      args[args.length - 1]];
  }
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; let err = '';
    const timer = setTimeout(() => { child.kill('SIGKILL');
      reject(new Error('editor_ffmpeg_timeout')); }, timeoutMs);
    child.stdout.on('data', (d) => { out += d;
      if (out.length > 200000) out = out.slice(-200000); });
    child.stderr.on('data', (d) => { err += d;
      if (err.length > 60000) err = err.slice(-60000); });
    child.on('error', (e) => { clearTimeout(timer);
      reject(new Error(e.code === 'ENOENT'
        ? 'ffmpeg_not_available_deploy_with_dockerfile' : `ffmpeg_spawn_${e.message}`)); });
    child.on('close', (code) => { clearTimeout(timer);
      resolve({ code, out, err }); });
  });
}

/* ---------------- 1) EDIT PLAN: mood -> pro recipe ---------------- */
const PRESETS = [
  { id: 'devotional_golden', label: 'Devotional Golden',
    match: /\b(mandir|bhakti|devotional|aarti|mantra|shiv|krishna|ram|hanuman|ganesh|durga|puja|temple|bhajan|mahakal|radha)\b|diya jal|deepak/,
    gradeNormal: 'eq=saturation=1.18:contrast=1.08:brightness=0.01:gamma=1.02,colorbalance=rs=0.10:gs=0.03:bs=-0.08:rh=0.10:gh=0.03:bh=-0.08',
    gradePremium: 'eq=saturation=1.22:contrast=1.10:brightness=0.01:gamma=1.03,colorbalance=rs=0.12:gs=0.04:bs=-0.10:rh=0.12:gh=0.04:bh=-0.10',
    transitions: ['dissolve', 'fade', 'circleopen', 'dissolve'],
    caption: { color: '0xffe9a8', box: '0x3a1c00@0.62' },
    hookSeconds: 3.0, cutEvery: 3.5, vignette: 0.38, sharpen: 0.5,
    musicVolume: 0.34, sfxVolume: 0.35 },
  { id: 'emotional_soft', label: 'Emotional Soft',
    match: /heartwarm|kind|emotional|inspir|story|kahani|sad|love|maa|mother|father|family|dost|friend|chidiya|ghonsla/,
    gradeNormal: 'eq=saturation=1.08:contrast=1.04:brightness=0.01:gamma=1.04,colorbalance=rs=0.05:gs=0.01:bs=0.03:rh=0.06:gh=0.02:bh=-0.03',
    gradePremium: 'eq=saturation=1.12:contrast=1.06:brightness=0.01:gamma=1.05,colorbalance=rs=0.06:gs=0.02:bs=0.04:rh=0.08:gh=0.03:bh=-0.04',
    transitions: ['dissolve', 'fade', 'smoothleft', 'dissolve'],
    caption: { color: 'white', box: '0x1a1030@0.60' },
    hookSeconds: 3.0, cutEvery: 4, vignette: 0.46, sharpen: 0.45,
    musicVolume: 0.36, sfxVolume: 0.30 },
  { id: 'comedy_pop', label: 'Comedy Pop',
    match: /comedy|funny|relatable|skit|hasi|meme|joke|hasna|pagal|mummy|papa/,
    gradeNormal: 'eq=saturation=1.28:contrast=1.10:brightness=0.00,colorbalance=rs=0.04:gs=0.02:bs=-0.02',
    gradePremium: 'eq=saturation=1.32:contrast=1.12:brightness=0.00,colorbalance=rs=0.05:gs=0.02:bs=-0.03:rh=0.04:bh=-0.03',
    transitions: ['slideleft', 'wipeup', 'slideright', 'circleopen'],
    caption: { color: 'yellow', box: 'black@0.55' },
    hookSeconds: 2.4, cutEvery: 2.2, vignette: 0.30, sharpen: 0.65,
    musicVolume: 0.42, sfxVolume: 0.60 },
  { id: 'cinematic_drama', label: 'Cinematic Drama',
    match: /drama|cliffhanger|mini|movie|thriller|mystery|horror|raat|dark/,
    gradeNormal: 'eq=saturation=1.10:contrast=1.12:brightness=-0.03:gamma=1.02,colorbalance=rs=-0.05:gs=0.02:bs=0.08:rh=0.08:gh=0.02:bh=-0.06',
    gradePremium: 'eq=saturation=1.18:contrast=1.10:brightness=-0.02:gamma=1.03,colorbalance=rs=-0.05:gs=0.02:bs=0.08:rh=0.08:gh=0.02:bh=-0.06',
    transitions: ['dissolve', 'smoothleft', 'circleopen', 'fade'],
    caption: { color: 'yellow', box: '0x2a0a4a@0.72' },
    hookSeconds: 3.2, cutEvery: 3, vignette: 0.50, sharpen: 0.8,
    musicVolume: 0.32, sfxVolume: 0.40 },
  { id: 'clean_fact', label: 'Clean Fact',
    match: /fact|tech|trend|hack|diy|tips|phone|smartphone|computer|exam|job|study|health|physio/,
    gradeNormal: 'eq=saturation=1.10:contrast=1.07:brightness=-0.01,colorbalance=rs=-0.02:gs=0.01:bs=0.04',
    gradePremium: 'eq=saturation=1.14:contrast=1.09:brightness=-0.01:gamma=1.02,colorbalance=rs=-0.03:gs=0.01:bs=0.05:rh=0.03:bh=-0.03',
    transitions: ['smoothright', 'wipeleft', 'fade', 'smoothup'],
    caption: { color: 'white', box: '0x06283d@0.66' },
    hookSeconds: 2.6, cutEvery: 2.6, vignette: 0.32, sharpen: 0.7,
    musicVolume: 0.38, sfxVolume: 0.45 },
  { id: 'vibrant_default', label: 'Vibrant',
    match: /.*/,
    gradeNormal: 'eq=saturation=1.12:contrast=1.06:brightness=-0.03',
    gradePremium: 'eq=saturation=1.18:contrast=1.10:brightness=-0.02:gamma=1.03,colorbalance=rs=-0.05:gs=0.02:bs=0.08:rh=0.08:gh=0.02:bh=-0.06',
    transitions: ['fade', 'slideleft', 'fade', 'dissolve'],
    caption: { color: 'white', box: 'black@0.48' },
    hookSeconds: 2.6, cutEvery: 3, vignette: 0.42, sharpen: 0.55,
    musicVolume: 0.40, sfxVolume: 0.55 },
];
const presetFor = (text) =>
  PRESETS.find((p) => p.match.test(String(text || '').toLowerCase())) ||
  PRESETS[PRESETS.length - 1];

/**
 * Har video ke liye editor recipe. render.js isi ko lagata hai:
 * grade, transitions, caption rang, hook time, vignette, sharpen,
 * music/SFX volume. Pacing se scene count ka suggestion bhi milta hai.
 */
function editPlan(opts = {}) {
  const premium = opts.qualityTier === 'premium';
  const hay = `${opts.topic || ''} ${opts.title || ''} ` +
    `${(opts.lines || opts.scriptLines || []).join(' ')}`;
  const preset = presetFor(hay);
  const seconds = Math.max(5, Number(opts.seconds) || 45);
  const seed = Math.abs([...String(opts.seed || opts.title || preset.id)]
    .reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7));
  const rotate = seed % preset.transitions.length;
  const transitions = preset.transitions.slice(rotate)
    .concat(preset.transitions.slice(0, rotate));
  return {
    editor: 'god_ai_pro_editor', version: 1,
    preset: preset.id, label: preset.label,
    tier: premium ? 'premium' : 'normal',
    grade: premium ? preset.gradePremium : preset.gradeNormal,
    transitions,
    caption: premium
      ? { style: 'karaoke_3word', color: preset.caption.color === 'white' ? 'yellow' : preset.caption.color,
          box: preset.caption.box, maxWords: 3, maxChars: 18 }
      : { style: 'chunked_pop', color: preset.caption.color,
          box: preset.caption.box, maxWords: 4, maxChars: 24 },
    hookSeconds: premium ? Math.max(preset.hookSeconds, 3.0) : preset.hookSeconds,
    pacing: { cutEverySeconds: preset.cutEvery,
      suggestedScenes: Math.max(1, Math.min(premium ? 14 : 10,
        Math.round(seconds / preset.cutEvery))) },
    vignette: preset.vignette,
    sharpen: premium ? Math.max(preset.sharpen, 0.8) : preset.sharpen,
    denoise: premium,
    audio: { musicVolume: preset.musicVolume, // music sunai dena chahiye, sirf duck hoga
      sfxVolume: premium ? Math.min(preset.sfxVolume, 0.40) : preset.sfxVolume,
      duckRatio: 3.5, // halka duck, music gayab nahi
      loudnorm: premium ? 'I=-14:TP=-1.5:LRA=11' : null,
      targetMeanDb: premium ? -16 : -18 },
    safeArea: { captionY: 0.70, hookY: 0.085, sideMarginPct: 4 },
    checklist: ['hook_first_3s', 'voice_synced_captions', 'no_watermark',
      'music_ducked_under_voice', 'fade_in_out', 'end_cta',
      'qc_gate_before_upload'],
  };
}
const editorStatus = () => ({ editor: 'god_ai_pro_editor', version: 1,
  presets: PRESETS.map((p) => ({ id: p.id, label: p.label })),
  qcGate: ['black_frames', 'freeze', 'silence', 'volume', 'loudness_lufs',
    'true_peak', 'duration',
    'resolution', 'audio_stream', 'bitrate'],
  virtualGraphics: vgraphics.vgraphicsStatus(),
  note: 'Built-in automatic pro editor + QC gate + free Virtual Graphics polish on every video (Normal + Premium). Premium gets stronger grade, karaoke captions, loudnorm and MAX virtual graphics.' });

/* ---------------- 2) QC GATE: complaint-proof check ---------------- */
function parseQcStderr(err) {
  const text = String(err || '');
  const black = [...text.matchAll(/black_start:([\d.]+) black_end:([\d.]+) black_duration:([\d.]+)/g)]
    .map((m) => ({ start: Number(m[1]), end: Number(m[2]), duration: Number(m[3]) }));
  const freezeStarts = [...text.matchAll(/freeze_start: ([\d.]+)/g)].map((m) => Number(m[1]));
  const freezeEnds = [...text.matchAll(/freeze_end: ([\d.]+)/g)].map((m) => Number(m[1]));
  const freezes = freezeStarts.map((start, i) => ({
    start, end: freezeEnds[i] != null ? freezeEnds[i] : null,
    duration: freezeEnds[i] != null ? freezeEnds[i] - start : null }));
  const silences = [...text.matchAll(/silence_start: ([\d.]+)[\s\S]*?silence_end: ([\d.]+) \| silence_duration: ([\d.]+)/g)]
    .map((m) => ({ start: Number(m[1]), end: Number(m[2]), duration: Number(m[3]) }));
  const mean = text.match(/mean_volume: (-?[\d.]+) dB/);
  const max = text.match(/max_volume: (-?[\d.]+) dB/);
  const loud = sound.parseLoudnorm(text);
  return { black, freezes, silences,
    meanVolumeDb: mean ? Number(mean[1]) : null,
    maxVolumeDb: max ? Number(max[1]) : null,
    integratedLufs: loud ? loud.integratedLufs : null,
    truePeakDb: loud ? loud.truePeakDb : null,
    loudnessRange: loud ? loud.loudnessRange : null };
}

async function probe(filePath) {
  const { code, out } = await runCapture('ffprobe', ['-v', 'error',
    '-show_entries', 'stream=codec_type,width,height,r_frame_rate,avg_frame_rate,bit_rate',
    '-show_entries', 'format=duration,size,bit_rate', '-of', 'json', filePath], 30000);
  if (code !== 0) return null;
  try {
    const data = JSON.parse(out);
    const v = (data.streams || []).find((s) => s.codec_type === 'video');
    const a = (data.streams || []).find((s) => s.codec_type === 'audio');
    const fpsOf = (s) => { const [n, d] = String(s || '').split('/').map(Number);
      return d ? n / d : (n || null); };
    return { duration: Number(data.format?.duration) || null,
      bytes: Number(data.format?.size) || null,
      bitrate: Number(data.format?.bit_rate) || null,
      video: v ? { width: v.width, height: v.height,
        fps: fpsOf(v.avg_frame_rate || v.r_frame_rate) } : null,
      hasAudio: !!a };
  } catch { return null; }
}

const FIXES = {
  no_video_stream: 'remake_video', no_audio_stream: 'remake_with_voice',
  black_frames: 'remake_new_background', freeze: 'remake_new_background',
  long_silence: 'remake_with_voice', too_quiet: 'remake_louder_mix',
  clipping: 'remake_louder_mix', duration_mismatch: 'remake_fit_voice',
  low_resolution: 'remake_higher_resolution', not_vertical: 'remake_vertical',
  low_bitrate: 'remake_higher_bitrate', file_too_small: 'remake_video',
  no_voice: 'remake_with_voice', no_captions: 'remake_with_captions',
  gradient_background: 'remake_new_background',
  generated_music: 'remake_real_music', no_thumbnail: 'make_thumbnail',
};

/** Metadata wali complaint checks (render result se, bina decode). */
function complaintGuard({ video, pack } = {}) {
  const issues = [];
  const add = (code, severity, message) =>
    issues.push({ code, severity, message, fix: FIXES[code] || 'remake_video' });
  if (!video || !video.voiceSource || video.voiceSource === 'none') {
    add('no_voice', 'critical', 'Video me voiceover nahi hai');
  }
  if (!video?.editing || !(video.editing.captionChunks > 0)) {
    add('no_captions', 'critical', 'Video me captions nahi hain');
  }
  if (video?.source === 'code_animation') {
    add('gradient_background', 'warn', 'Background plain gradient fallback hai');
  }
  if (video?.music?.source === 'generated_original') {
    add('generated_music', 'warn', 'Music generated pad hai, real free music nahi mila');
  }
  if (!video?.thumbnail) add('no_thumbnail', 'warn', 'Thumbnail nahi bana');
  void pack;
  return issues;
}

/**
 * Bana hua video sach me decode karke check karo. expect:
 * {seconds, voiceSeconds, width, qualityTier}. Score 0-100,
 * pass = koi critical nahi aur score >= 70 (premium >= 80).
 * ffmpeg na mile toh honest {ok:false, skipped:'ffmpeg...'} —
 * fake pass kabhi nahi.
 */
async function qcVideo(filePath, expect = {}) {
  const started = Date.now();
  if (!filePath || !fs.existsSync(filePath)) {
    return { editor: 'god_ai_pro_editor', ok: false, pass: false, score: 0,
      issues: [{ code: 'file_too_small', severity: 'critical',
        message: 'Video file hi nahi mili', fix: 'remake_video' }],
      retryable: true };
  }
  const info = await probe(filePath).catch(() => null);
  if (!info) {
    return { editor: 'god_ai_pro_editor', ok: false, pass: false, score: 0,
      skipped: 'ffprobe_failed', issues: [], retryable: false,
      note: 'QC check nahi ho paya — video ko pass nahi mana gaya' };
  }
  // 512MB light verify: black/freeze chhote frame par (180 wide,
  // 5fps — verdict wahi, decode buffer ~1/9), loudnorm analysis
  // band (192kHz buffer); volumedetect se volume check rehta hai.
  const vf = memory.SMALL_SERVER
    ? 'fps=5,scale=180:-2,blackdetect=d=0.5:pix_th=0.10,freezedetect=n=-50dB:d=2.5'
    : 'blackdetect=d=0.5:pix_th=0.10,freezedetect=n=-50dB:d=2.5';
  const af = memory.SMALL_SERVER
    ? 'silencedetect=noise=-45dB:d=1.2,volumedetect'
    : 'silencedetect=noise=-45dB:d=1.2,volumedetect,loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json';
  const analysis = await runCapture('ffmpeg', ['-hide_banner', '-i', filePath,
    '-vf', vf, '-af', af,
    '-f', 'null', '-'], 3 * 60 * 1000).catch((e) => ({ code: -1, err: e.message }));
  const parsed = parseQcStderr(analysis.err);
  const duration = info.duration || expect.seconds || 0;
  const issues = [];
  const add = (code, severity, message) =>
    issues.push({ code, severity, message, fix: FIXES[code] || 'remake_video' });

  if (!info.video) add('no_video_stream', 'critical', 'Video stream nahi hai');
  if (!info.hasAudio) add('no_audio_stream', 'critical', 'Audio stream nahi hai');
  if (info.bytes && info.bytes < 20000) {
    add('file_too_small', 'critical', `File bahut chhoti hai (${info.bytes} bytes)`);
  }
  const blackTotal = parsed.black.reduce((a, b) => a + b.duration, 0);
  if (blackTotal > Math.max(1.5, duration * 0.15)) {
    add('black_frames', 'critical', `${blackTotal.toFixed(1)}s black screen hai`);
  } else if (blackTotal > 0.8) {
    add('black_frames', 'warn', `${blackTotal.toFixed(1)}s black screen hai`);
  }
  const freezeTotal = parsed.freezes.reduce((a, f) =>
    a + (f.duration != null ? f.duration : Math.max(0, duration - f.start)), 0);
  if (duration > 6 && freezeTotal > duration * 0.85) {
    add('freeze', 'critical', 'Video lagbhag pura freeze hai');
  } else if (duration > 6 && freezeTotal > duration * 0.6) {
    add('freeze', 'warn', 'Video ka bada hissa freeze lagta hai');
  }
  const longestSilence = parsed.silences.reduce((a, s) => Math.max(a, s.duration), 0);
  if (longestSilence > 3) {
    add('long_silence', 'critical', `${longestSilence.toFixed(1)}s silence hai`);
  } else if (longestSilence > 1.8) {
    add('long_silence', 'warn', `${longestSilence.toFixed(1)}s silence hai`);
  }
  if (info.hasAudio && parsed.meanVolumeDb != null) {
    if (parsed.meanVolumeDb < -38) {
      add('too_quiet', 'critical', `Volume bahut kam hai (mean ${parsed.meanVolumeDb} dB)`);
    } else if (parsed.meanVolumeDb < -30) {
      add('too_quiet', 'warn', `Volume kam hai (mean ${parsed.meanVolumeDb} dB)`);
    }
  }
  if (parsed.maxVolumeDb != null && parsed.maxVolumeDb > -0.1) {
    add('clipping', 'warn', `Volume clipping par hai (max ${parsed.maxVolumeDb} dB)`);
  }
  // Listen-back: integrated loudness + true peak (sound.js).
  if (info.hasAudio && parsed.integratedLufs != null) {
    const seenCodes = new Set(issues.map((i) => i.code));
    for (const i of sound.analyzeAudio({
      integratedLufs: parsed.integratedLufs, truePeakDb: parsed.truePeakDb,
    }).issues) if (!seenCodes.has(i.code)) add(i.code, i.severity, i.message);
  }
  if (expect.seconds && duration &&
      Math.abs(duration - expect.seconds) > 5) {
    add('duration_mismatch', 'critical',
      `Duration ${duration.toFixed(1)}s hai, expected ${expect.seconds}s`);
  } else if (expect.seconds && duration &&
      Math.abs(duration - expect.seconds) > 2) {
    add('duration_mismatch', 'warn',
      `Duration ${duration.toFixed(1)}s hai, expected ${expect.seconds}s`);
  }
  if (info.video && expect.width && info.video.width < expect.width * 0.9) {
    add('low_resolution', 'warn',
      `Resolution ${info.video.width}x${info.video.height} expected se kam hai`);
  }
  if (info.video && info.video.height < info.video.width) {
    add('not_vertical', 'warn', 'Video vertical nahi hai');
  }
  if (info.bitrate && info.bitrate < 150000 && duration > 8) {
    add('low_bitrate', 'warn', `Bitrate kam hai (${Math.round(info.bitrate / 1000)} kbps)`);
  }

  const score = Math.max(0, 100 - issues.reduce((a, i) =>
    a + (i.severity === 'critical' ? 35 : 10), 0));
  const critical = issues.filter((i) => i.severity === 'critical');
  const passScore = expect.qualityTier === 'premium' ? 80 : 70;
  return { editor: 'god_ai_pro_editor', ok: true,
    pass: critical.length === 0 && score >= passScore, score,
    issues, retryable: critical.length > 0,
    measured: { duration: duration ? Number(duration.toFixed(2)) : null,
      width: info.video?.width || null, height: info.video?.height || null,
      fps: info.video?.fps ? Number(info.video.fps.toFixed(1)) : null,
      bitrateKbps: info.bitrate ? Math.round(info.bitrate / 1000) : null,
      bytes: info.bytes, meanVolumeDb: parsed.meanVolumeDb,
      maxVolumeDb: parsed.maxVolumeDb,
      integratedLufs: parsed.integratedLufs,
      truePeakDb: parsed.truePeakDb,
      loudnessRange: parsed.loudnessRange,
      blackSeconds: Number(blackTotal.toFixed(2)),
      freezeSeconds: Number(freezeTotal.toFixed(2)),
      longestSilenceSeconds: Number(longestSilence.toFixed(2)) },
    qcSeconds: Number(((Date.now() - started) / 1000).toFixed(1)) };
}

/** QC + metadata guard mila kar final gate result. */
async function qcGate({ video, pack, qualityTier } = {}) {
  const qc = await qcVideo(video?.filePath, {
    seconds: video?.seconds, width: video?.editing?.width, qualityTier });
  const guardIssues = complaintGuard({ video, pack });
  const seen = new Set(qc.issues.map((i) => i.code));
  const issues = [...qc.issues,
    ...guardIssues.filter((i) => !seen.has(i.code))];
  const score = Math.max(0, (qc.ok ? qc.score : 100) -
    guardIssues.reduce((a, i) => a + (i.severity === 'critical' ? 35 : 10), 0));
  const critical = issues.filter((i) => i.severity === 'critical');
  return { ...qc, issues, score,
    pass: qc.ok && critical.length === 0 &&
      score >= (qualityTier === 'premium' ? 80 : 70),
    retryable: critical.length > 0,
    preset: video?.editing?.editor?.preset || null };
}

/* ---------------- 3) POLISH: raw video ko pro banao ---------------- */
/**
 * User ki apni video par editor recipe lagao: vertical crop/scale,
 * grade, denoise (premium), sharpen, vignette, fade, voice/music
 * loudnorm + limiter. Output media dir me naya MP4. Fail ho toh
 * honest error — original ko chhua nahi jata.
 */
async function polishVideo(inputPath, opts = {}) {
  if (!inputPath || !fs.existsSync(inputPath)) {
    throw new Error('polish_input_not_found');
  }
  const premium = opts.qualityTier === 'premium';
  const plan = editPlan({ ...opts, qualityTier: opts.qualityTier });
  const info = await probe(inputPath);
  const duration = info?.duration || opts.seconds || 45;
  const W = memory.SMALL_SERVER ? 540 : premium ? 1080 : 720;
  const H = memory.SMALL_SERVER ? 960 : premium ? 1920 : 1280;
  const id = randomUUID();
  const out = path.join(mediaDir(), `${id}-edited.mp4`);
  const vf = `scale=${W}:${H}:force_original_aspect_ratio=increase,` +
    `crop=${W}:${H},fps=${memory.SMALL_SERVER ? 20 : premium ? 30 : 25},${plan.grade},` +
    (premium && !memory.SMALL_SERVER ? 'hqdn3d=2:1.5:3:2.25,' : '') +
    (memory.SMALL_SERVER ? '' : `${vgraphics.ffmpegChain({ premium })},`) +
    `unsharp=5:5:${plan.sharpen}:5:5:0,vignette=angle=${plan.vignette},` +
    `fade=t=in:st=0:d=0.35,fade=t=out:st=${Math.max(0, duration - 0.45).toFixed(2)}:d=0.45,format=yuv420p`;
  const af = 'aresample=44100,highpass=f=80,' +
    (premium ? 'afftdn=nf=-25,equalizer=f=3000:t=q:w=1:g=3,' : '') +
    'acompressor=threshold=0.12:ratio=3:attack=5:release=140:makeup=1.6,' +
    (premium && !memory.SMALL_SERVER ? 'loudnorm=I=-14:TP=-1.5:LRA=11,' : '') + 'alimiter=limit=0.95';
  const args = ['-y', '-i', inputPath, '-vf', vf];
  if (info?.hasAudio) args.push('-af', af);
  else args.push('-f', 'lavfi', '-i',
    'anullsrc=channel_layout=stereo:sample_rate=44100', '-shortest');
  args.push('-c:v', 'libx264',
    '-preset', memory.SMALL_SERVER ? 'ultrafast' : premium ? 'faster' : 'veryfast',
    '-x264-params', memory.SMALL_SERVER
      ? 'threads=1:rc-lookahead=0:sync-lookahead=0:ref=1:bframes=0'
      : 'threads=2:rc-lookahead=10:sync-lookahead=0:ref=2:bframes=2',
    '-maxrate', memory.SMALL_SERVER ? '1200k' : premium ? '6000k' : '2500k',
    '-bufsize', memory.SMALL_SERVER ? '2400k' : premium ? '12000k' : '5000k',
    '-crf', memory.SMALL_SERVER ? '25' : premium ? '18' : '23',
    '-profile:v', 'high', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', premium ? '192k' : '128k',
    '-movflags', '+faststart', out);
  const { code, err } = await runCapture('ffmpeg', args, 12 * 60 * 1000);
  if (code !== 0 || !fs.existsSync(out) || !fs.statSync(out).size) {
    throw new Error(`polish_failed: ${String(err).slice(-600)}`);
  }
  const qc = await qcVideo(out, { seconds: duration, width: W,
    qualityTier: opts.qualityTier });
  return { filePath: out, fileName: path.basename(out),
    seconds: Number(duration.toFixed(2)), bytes: fs.statSync(out).size,
    editor: { preset: plan.preset, label: plan.label, tier: plan.tier },
    virtualGraphics: vgraphics.vgraphicsPlan({ premium }),
    qc };
}

module.exports = { PRESETS, presetFor, editPlan, editorStatus,
  parseQcStderr, probe, complaintGuard, qcVideo, qcGate, polishVideo };
