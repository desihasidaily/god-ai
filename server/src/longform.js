'use strict';
/**
 * GOD AI Long-Form Engine (27 Dec 2026) — apna original system.
 *
 * Seekha gaya idea (kisi ka code/text copy nahi): ek chhota cinematic
 * shot code se banta hai. GOD AI usse aage jata hai — unhi chhote
 * shots ko chapter-wise jod kar pura LONG video (3-15 minute, 16:9)
 * banata hai: hook, chapters, retention beats, recap, CTA, YouTube
 * chapter timestamps, voice + music + captions har segment me.
 *
 * Free-server sach: ek render 180s par capped hai, isliye long video
 * chhote segments (<=150s) me banta hai, har segment alag save hota
 * hai (fail ho toh sirf wahi segment dobara), fir ffmpeg se judta hai.
 * Ye stylised code 3D hai — camera-photoreal ya 4K ka jhootha dawa nahi.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const SHOT_TYPES = ['wide_establishing', 'medium', 'close_up', 'aerial_drone',
  'tracking', 'pov', 'low_angle', 'over_shoulder', 'slow_push_in', 'orbit'];
const CAMERA_MOVES = ['slow_push', 'pan_left', 'pan_right', 'tilt_up',
  'dolly_forward', 'orbit_slow', 'handheld_soft', 'static_breathing'];
const RETENTION_BEATS = ['open_loop_question', 'pattern_interrupt',
  'mini_reveal', 'viewer_question', 'progress_tease', 'contrast_moment'];
const AMBIENT_RE = /samundar|ocean|sea|nadi|river|baarish|rain|badal|cloud|aasmaan|sky|suraj|sunset|sunrise|hawa|wind|jungle|forest|pahaad|mountain|jheel|lake/i;
const ACTION_RE = /daud|run|bhag|ladai|fight|race|udaan|fly|jump|kood|nach|dance|train|car|bike|plane/i;
const WEATHER = [
  [/baarish|rain|boond/i, 'rain'], [/bijli|lightning|toofan|storm/i, 'lightning'],
  [/barf|snow/i, 'snow'], [/badal|cloud/i, 'clouds'],
  [/samundar|ocean|lehar|wave/i, 'ocean_waves'],
  [/raat|night|chaand|moon|taare|stars/i, 'night_stars'],
  [/subah|sunrise|savere/i, 'sunrise'], [/shaam|sunset/i, 'sunset'],
];
const words = (t) => String(t || '').trim().split(/\s+/).filter(Boolean);
const estSeconds = (line) => Math.max(4, Math.min(14,
  words(line).length / 2.3 + 1.2)); // bolne ki raftaar + saans
const fmtTime = (s) => {
  const m = Math.floor(s / 60); const sec = Math.floor(s % 60);
  return `${m}:${String(sec).padStart(2, '0')}`;
};
const hashSeed = (t) => Math.abs([...String(t || '')]
  .reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 11));

function splitLines(opts = {}) {
  let lines = (opts.scriptLines || []).map((l) => String(l || '').trim()).filter(Boolean);
  if (!lines.length && opts.story) {
    lines = String(opts.story).split(/(?<=[.!?।])\s+|\n+/)
      .map((l) => l.trim()).filter((l) => l.length > 3);
  }
  return lines;
}

/** Script chhota ho toh chapter outline banta hai — khaali filler nahi,
 *  har chapter ka kaam saaf likha hota hai taaki script wahi se bane. */
function outlineLines(title, topic, language, chaptersWanted) {
  const hi = language !== 'en';
  const subject = topic || title || (hi ? 'ye kahani' : 'this story');
  const beats = hi ? [
    `${subject} ki shuruaat yaha se hoti hai, aur pehla sawaal yahi khada hota hai.`,
    `Pehle samjho asal dikkat kya thi, bina iske aage ki baat samajh nahi ayegi.`,
    `Phir wo mod aaya jaha sab kuch badalne laga.`,
    `Yaha sabse badi galti hoti hai, aur yahi se seekh milti hai.`,
    `Ab wo tareeka dekho jo asal me kaam karta hai, step by step.`,
    `Ek chhota sa example is baat ko bilkul saaf kar dega.`,
    `Jo log yaha ruk jate hain, wahi peeche reh jate hain.`,
    `Ab natija dekho, mehnat ka phal saamne hai.`,
  ] : [
    `It starts here, and the first big question appears right away.`,
    `First, understand the real problem, or the rest will not make sense.`,
    `Then came the turning point where everything began to change.`,
    `This is where most people make the biggest mistake.`,
    `Now watch the method that actually works, step by step.`,
    `One small example will make this completely clear.`,
    `People who stop here are the ones who fall behind.`,
    `Now look at the result, the effort finally shows.`,
  ];
  // Har line alag — pehle ek hi chapter line baar-baar repeat hoti
  // thi, voice wahi baat dohrati thi (owner review 27 Dec).
  const connectors = hi ? [
    'Isi point par ek baat dhyaan se suno.',
    'Ab iska dusra pehlu bhi samjho.',
    'Yaha ek chhoti si chaal kaam aati hai.',
    'Bahut log yahi par atak jate hain.',
    'Isi liye ye hissa sabse zaroori hai.',
    'Ab aage badhne se pehle ye pakka kar lo.',
    'Ek aur baat jo aksar chhoot jati hai.',
    'Yahi se asli farak padna shuru hota hai.',
  ] : [
    'Listen carefully to this part.',
    'Now understand the other side of it.',
    'One small trick helps right here.',
    'Many people get stuck exactly here.',
    'That is why this part matters most.',
    'Lock this in before moving ahead.',
    'One more point people often miss.',
    'This is where the real difference begins.',
  ];
  return Array.from({ length: chaptersWanted }, (_, i) => {
    const beat = beats[i % beats.length];
    const round = Math.floor(i / beats.length);
    if (!round) return beat;
    return `${connectors[(i + round) % connectors.length]} ${beat
      .replace(subject, `${subject} ke is hisse`) }`;
  });
}

function planLongVideo(opts = {}) {
  const language = opts.language === 'en' ? 'en' : 'hi';
  const premium = opts.qualityTier === 'premium';
  const targetMinutes = Math.max(3, Math.min(15,
    Number(opts.targetMinutes) || Number(opts.minutes) || 8));
  const targetSeconds = targetMinutes * 60;
  const title = String(opts.title || opts.topic || 'GOD AI Long Video').trim();
  const seed = hashSeed(`${opts.email || ''}|${opts.niche || ''}|${title}`);
  let lines = splitLines(opts);
  const scriptSeconds = lines.reduce((a, l) => a + estSeconds(l), 0);
  const outlineUsed = scriptSeconds < targetSeconds * 0.5;
  if (outlineUsed) {
    const totalLines = Math.max(8, Math.ceil(targetSeconds / 8.5));
    lines = outlineLines(title, opts.topic, language, totalLines);
  }
  // Har line = ek cinematic shot (6-10s ke aas-paas), shot/camera
  // kabhi lagataar repeat nahi — pattern interrupt apne aap.
  let at = 0;
  const scenes = lines.map((line, i) => {
    const seconds = Math.round(estSeconds(line) * 10) / 10;
    const scene = {
      index: i, line, startSeconds: Math.round(at), seconds,
      shot: SHOT_TYPES[(seed + i * 3) % SHOT_TYPES.length],
      camera: CAMERA_MOVES[(seed + i * 5) % CAMERA_MOVES.length],
      weather: (WEATHER.find(([re]) => re.test(line)) || [null, 'clear'])[1],
      seamlessLoop: AMBIENT_RE.test(line),
      motionBlur: ACTION_RE.test(line),
      retentionBeat: (at > 45 && Math.floor(at / 75) !== Math.floor((at - seconds) / 75))
        ? RETENTION_BEATS[(seed + i) % RETENTION_BEATS.length] : null,
    };
    at += seconds;
    return scene;
  });
  // Chapters: hook pehle, fir ~90s ke chapter, aakhir recap + CTA.
  const chapters = [{ name: language === 'en' ? 'Hook' : 'Shuruaat (Hook)',
    startSeconds: 0, sceneFrom: 0 }];
  let chapterStart = 0;
  scenes.forEach((sc, i) => {
    if (i > 0 && sc.startSeconds - chapterStart >= 90
      && sc.startSeconds < at - 60) {
      chapters.push({ name: `${language === 'en' ? 'Part' : 'Hissa'} ${chapters.length}`,
        startSeconds: sc.startSeconds, sceneFrom: i });
      chapterStart = sc.startSeconds;
    }
  });
  chapters.push({ name: language === 'en' ? 'Recap & Next' : 'Saar aur Agla Kadam',
    startSeconds: Math.max(0, Math.round(at - 45)),
    sceneFrom: Math.max(0, scenes.length - 5) });
  // Render segments: <=150s aur <=20 lines — 180s cap ke andar safe.
  const segments = [];
  let cur = []; let curSeconds = 0;
  for (const sc of scenes) {
    if (cur.length && (curSeconds + sc.seconds > 150 || cur.length >= 20)) {
      segments.push(cur); cur = []; curSeconds = 0;
    }
    cur.push(sc); curSeconds += sc.seconds;
  }
  if (cur.length) segments.push(cur);
  const segPlans = segments.map((seg, i) => ({
    index: i,
    seconds: Math.round(seg.reduce((a, s) => a + s.seconds, 0) + 2.4),
    lines: seg.map((s) => s.line),
    scenes: seg,
    shotPlan: seg.map((s) => ({ shot: s.shot, camera: s.camera,
      weather: s.weather, retentionBeat: s.retentionBeat })),
    isLast: i === segments.length - 1,
    hook: i === 0 ? (opts.hook || seg[0].line) : null,
    cta: i === segments.length - 1
      ? (language === 'en' ? 'Subscribe for the next part!' : 'Agla hissa ke liye subscribe karo!')
      : null,
  }));
  return {
    engine: 'god_ai_longform_v1', title, language,
    qualityTier: premium ? 'premium' : 'normal',
    format: { width: premium ? 1920 : 1280, height: premium ? 1080 : 720,
      aspect: '16:9', nativeLandscape: true, note: 'Asli 16:9 landscape canvas par banta hai, vertical crop nahi. Stylised code 3D, not camera-photoreal, no 4K claim.' },
    targetMinutes, plannedSeconds: Math.round(at),
    plannedDuration: fmtTime(at), outlineUsed,
    sceneCount: scenes.length, scenes, chapters,
    youtubeChapters: chapters.map((c) => `${fmtTime(c.startSeconds)} ${c.name}`).join('\n'),
    segments: segPlans,
    thumbnailText: words(title).slice(0, 4).join(' ').toUpperCase(),
    retentionBeats: scenes.filter((s) => s.retentionBeat).length,
    seamlessLoops: scenes.filter((s) => s.seamlessLoop).length,
  };
}

function run(cmd, args, timeoutMs = 10 * 60 * 1000) {
  if (cmd === 'ffmpeg' && args.length > 2 && !args.includes('-threads')) {
    args = [...args.slice(0, -1), '-threads', '2',
      '-filter_threads', '2', args[args.length - 1]];
  }
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    const timer = setTimeout(() => { child.kill('SIGKILL');
      reject(new Error('ffmpeg_timeout')); }, timeoutMs);
    // stderr cap: lambi encode ka progress log RAM me jama nahi hoga.
    child.stderr.on('data', (d) => { err += d;
      if (err.length > 8000) err = err.slice(-8000); });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => { clearTimeout(timer);
      code === 0 ? resolve() : reject(new Error(`ffmpeg_${code}:${err.slice(-300)}`)); });
  });
}

/** Segments jodo: pehle stream-copy (tez), fail ho toh re-encode. */
async function concatSegments(files, outPath, runner = run) {
  const listPath = `${outPath}.list.txt`;
  fs.writeFileSync(listPath,
    files.map((f) => `file '${String(f).replace(/'/g, "'\\''")}'`).join('\n'));
  try {
    await runner('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', listPath,
      '-c', 'copy', '-movflags', '+faststart', outPath]);
    return { mode: 'stream_copy' };
  } catch {
    await runner('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', listPath,
      '-vf', 'scale=854:480:force_original_aspect_ratio=decrease,pad=854:480:(ow-iw)/2:(oh-ih)/2,fps=20,setsar=1',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21',
      '-x264-params', 'threads=2:rc-lookahead=10:sync-lookahead=0:ref=2',
      '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', outPath]);
    return { mode: 'reencode' };
  } finally { try { fs.unlinkSync(listPath); } catch { /* ignore */ } }
}

/**
 * Pura long video banao. deps.renderSegment test me badla ja sakta hai;
 * asal me render.js ka renderVideo har segment banata hai (voice, music,
 * captions, script-match scenes sab usi ke andar). Segment file pehle se
 * ho aur resume=true ho toh dobara nahi banta.
 */
async function renderLongVideo(opts = {}, deps = {}) {
  const plan = planLongVideo(opts);
  const outDir = deps.outDir || opts.outDir
    || path.join(require('node:os').tmpdir(), 'god-ai-longform');
  fs.mkdirSync(outDir, { recursive: true });
  const renderSegment = deps.renderSegment || (async (seg) => {
    const render = require('./render');
    return render.renderVideo({
      seconds: seg.seconds, title: plan.title, topic: opts.topic,
      scriptLines: seg.lines, hook: seg.hook || undefined,
      cta: seg.cta || undefined, language: plan.language,
      voiceGender: opts.voiceGender, voiceMood: opts.voiceMood,
      niche: opts.niche, email: opts.email, channelName: opts.channelName,
      qualityTier: plan.qualityTier, width: plan.format.width,
      height: plan.format.height,
      // Asli landscape: 3D/cartoon/stock teeno 16:9 canvas par.
      backgroundStyle: opts.backgroundStyle || '3d',
      stockQueries: render.lineStockQueries
        ? render.lineStockQueries(seg.lines, opts.stockQueries || [])
        : opts.stockQueries,
      shotPlan: seg.shotPlan,
      outroSeconds: seg.isLast ? 2.4 : 0.6, longForm: true,
      maxScenes: 6, brand: opts.brand,
      brandChangeRequest: opts.brandChangeRequest,
    });
  });
  const files = []; const segmentResults = [];
  for (const seg of plan.segments) {
    const segPath = path.join(outDir, `segment-${seg.index}.mp4`);
    if (opts.resume && fs.existsSync(segPath) && fs.statSync(segPath).size > 10000) {
      files.push(segPath);
      segmentResults.push({ index: seg.index, resumed: true, filePath: segPath });
      continue;
    }
    const r = await renderSegment(seg, plan);
    const src = r.filePath || r.path;
    if (!src || !fs.existsSync(src)) throw new Error(`segment_${seg.index}_missing`);
    fs.copyFileSync(src, segPath);
    files.push(segPath);
    segmentResults.push({ index: seg.index, resumed: false, filePath: segPath,
      seconds: r.seconds || seg.seconds, source: r.source || null,
      voiceSource: r.voiceSource || null });
  }
  const outPath = path.join(outDir, 'long-video.mp4');
  const joined = files.length === 1
    ? (fs.copyFileSync(files[0], outPath), { mode: 'single_segment' })
    : await concatSegments(files, outPath, deps.runner);
  // Chapter timestamps asli segment durations se — planned nahi.
  const segActual = plan.segments.map((seg, i) =>
    (segmentResults[i] && segmentResults[i].seconds) || seg.seconds);
  const segStarts = []; let acc = 0;
  segActual.forEach((d) => { segStarts.push(acc); acc += d; });
  const sceneSeg = [];
  plan.segments.forEach((seg, si) =>
    seg.scenes.forEach(() => sceneSeg.push(si)));
  const actualChapters = plan.chapters.map((c) => {
    const si = sceneSeg[Math.min(c.sceneFrom, sceneSeg.length - 1)] || 0;
    const seg = plan.segments[si];
    const within = seg && seg.scenes.length
      ? Math.max(0, c.startSeconds - seg.scenes[0].startSeconds) : 0;
    return { ...c, startSeconds: Math.round((segStarts[si] || 0) + within) };
  });
  return { ok: true, filePath: outPath, bytes: fs.statSync(outPath).size,
    plan, segments: segmentResults, joinMode: joined.mode,
    actualSeconds: Math.round(acc),
    youtubeChapters: actualChapters
      .map((c) => `${fmtTime(c.startSeconds)} ${c.name}`).join('\n'),
    honestNote: 'Stylised code 3D long video. Views/earning guarantee nahi.' };
}

const longformStatus = () => ({
  engine: 'god_ai_longform_v1', maxMinutes: 15, minMinutes: 3,
  format: '16:9', shotTypes: SHOT_TYPES.length,
  cameraMoves: CAMERA_MOVES.length, segmentSecondsCap: 150,
  features: ['chapters', 'retention_beats', 'seamless_ambient_loops',
    'motion_blur_action_shots', 'youtube_chapter_timestamps',
    'resume_segments', 'voice_music_captions_per_segment',
    'native_16_9_landscape_no_crop', 'multiple_cuts_per_segment',
    'unique_outline_lines', 'actual_chapter_timestamps'],
  honestNote: 'Stylised code 3D; not photoreal, no 4K claim.',
});

module.exports = { planLongVideo, renderLongVideo, concatSegments,
  longformStatus, estSeconds, fmtTime, SHOT_TYPES, CAMERA_MOVES };
