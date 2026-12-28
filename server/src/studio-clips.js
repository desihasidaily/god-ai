'use strict';
/**
 * Internal clips mode (owner order 28 Dec 2026): request aaye toh
 * video ready clips se bane, ek-ek karke, zyada memory nahi.
 * Website par kuch nahi dikhta — koi UI change nahi, ye sirf andar
 * active hai. Bade system (live capture, HD, parallel scenes, lambi
 * video) feature-flag se band hain; bada server (zyada RAM + health
 * theek) aate hi khud active ho jayenge, code change nahi lagega.
 *
 * Sach: chhote server par headless 3D capture nahi chalta (Chrome hi
 * ~600MB-1GB leta hai), isliye abhi mode = pehle se bane hue clips
 * ki library se scene-wise clip chun kar ffmpeg se jodna + voice +
 * halka music + chhota subtitle. Clips na mile toh fake video nahi
 * banta — honest status milta hai.
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const memory = require('./memory');

/* Scene jagah (andar ka plan; user ko naam nahi dikhta). */
const LOCATIONS = {
  market: { label: 'Market Street' }, square: { label: 'Village Square' },
  school: { label: 'School' }, hospital: { label: 'Hospital' },
  farm: { label: 'Farm Fields' }, lake: { label: 'Lake' },
  temple: { label: 'Temple' }, home: { label: 'Home' },
  river: { label: 'River' }, road: { label: 'Road' },
};
const ACTIONS = ['walk', 'sit', 'gesture', 'talk', 'wave', 'look'];
const DEFAULT_CAST = ['Meera', 'Kabir', 'Priya'];

function pickLocation(line) {
  const s = String(line || '').toLowerCase();
  for (const k of Object.keys(LOCATIONS)) if (s.includes(k)) return k;
  if (/bazaar|dukaan|shop|market/.test(s)) return 'market';
  if (/padhai|class|school/.test(s)) return 'school';
  if (/doctor|dawai|hospital|bimar/.test(s)) return 'hospital';
  if (/khet|farm|fasal/.test(s)) return 'farm';
  if (/mandir|puja|temple|bhagwan/.test(s)) return 'temple';
  if (/nadi|river|pani/.test(s)) return 'river';
  if (/ghar|home|mummy|papa/.test(s)) return 'home';
  if (/sadak|road|gaadi|bus/.test(s)) return 'road';
  return 'square';
}

/** Director plan: script -> scenes (jagah, cast, action, camera,
 *  chhota subtitle, voice line, halka music). Pure function. */
function planStudioClips(input = {}) {
  const flags = studioFlags(input.env, input.mem);
  const maxSeconds = flags.longClips.enabled ? 900 : 120;
  const seconds = Math.max(10, Math.min(maxSeconds,
    Number(input.seconds) || 30));
  const lines = (Array.isArray(input.scriptLines) && input.scriptLines.length
    ? input.scriptLines
    : String(input.script || input.topic ||
      'Subah gaon jaaga. Bazaar me log mile. Shaam ko sab ghar laut aaye.')
      .split(/(?<=[.!?।])\s+|\n+/))
    .map((s) => String(s || '').trim()).filter(Boolean).slice(0, 24);
  const cast = (Array.isArray(input.cast) && input.cast.length
    ? input.cast : DEFAULT_CAST).slice(0, 6);
  const per = seconds / lines.length;
  let at = 0;
  const scenes = lines.map((line, i) => {
    const loc = pickLocation(line);
    const scene = {
      scene: i, start: +at.toFixed(2), end: +(at + per).toFixed(2),
      seconds: +per.toFixed(2), line,
      location: loc, locationLabel: LOCATIONS[loc].label,
      cast: [cast[i % cast.length]], action: ACTIONS[i % ACTIONS.length],
      camera: i === 0 ? 'close' : i === lines.length - 1 ? 'far'
        : ['medium', 'close', 'wide', 'switch'][i % 4],
      clipFile: `${loc}.mp4`,
      subtitle: line.length > 42 ? `${line.slice(0, 42)}…` : line,
      subtitleSize: 'small',
      voice: { language: input.language || 'hi', line },
      music: { mood: i === 0 ? 'soft_morning' : 'light_background',
        volume: 0.16, duckUnderVoice: true },
    };
    at += per;
    return scene;
  });
  return {
    mode: 'clips', internal: true, shownOnWebsite: false,
    seconds, cast, scenes, totalScenes: scenes.length,
    profile: renderProfile(flags),
    flags: flagSummary(flags),
  };
}

/* ---------------- feature flags: bada server = khud active ------- */
/* Har bada system: env GOD_STUDIO_<NAME>=on|off|auto (default auto).
 * Auto me RAM limit + abhi ki health (pressure) dekh kar khulta hai.
 * 512MB par sirf base clips mode; baki sab band, crash ka risk nahi. */
const FLAG_DEFS = {
  clips: { env: 'GOD_STUDIO_CLIPS', minLimitMb: 0,
    note: 'ready clips se video (abhi active)' },
  liveCapture: { env: 'GOD_STUDIO_LIVE_CAPTURE', minLimitMb: 1024,
    note: 'headless 3D capture, scene wahi shoot hoga' },
  hd: { env: 'GOD_STUDIO_HD', minLimitMb: 1536,
    note: '1280x720 ki jagah 1920x1080' },
  parallelScenes: { env: 'GOD_STUDIO_PARALLEL', minLimitMb: 2048,
    note: 'scene clips parallel taiyaar (render phir bhi ek-ek)' },
  longClips: { env: 'GOD_STUDIO_LONG', minLimitMb: 2048,
    note: '120s se lambi clips video (15 min tak)' },
};

function studioFlags(env = process.env, mem = null) {
  const m = mem || memory.memoryStatus();
  const out = {};
  for (const [name, def] of Object.entries(FLAG_DEFS)) {
    const raw = String((env && env[def.env]) || 'auto').toLowerCase();
    let enabled; let reason;
    if (raw === 'on' || raw === '1' || raw === 'true') {
      enabled = true; reason = 'env_on';
    } else if (raw === 'off' || raw === '0' || raw === 'false') {
      enabled = false; reason = 'env_off';
    } else if (m.limitMb >= def.minLimitMb &&
        (def.minLimitMb === 0 || m.pressure !== 'critical')) {
      // Base clips mode hamesha active; memory bhari ho toh render
      // guard rokta hai, mode band nahi hota.
      enabled = true;
      reason = def.minLimitMb === 0 ? 'base_mode'
        : `auto_ram_${m.limitMb}mb`;
    } else {
      enabled = false;
      reason = m.pressure === 'critical' ? 'auto_health_critical'
        : `auto_waiting_ram_${def.minLimitMb}mb`;
    }
    out[name] = { enabled, reason, minLimitMb: def.minLimitMb,
      note: def.note };
  }
  return out;
}

function flagSummary(flags) {
  return Object.fromEntries(Object.entries(flags)
    .map(([k, v]) => [k, v.enabled]));
}

/** RAM ke hisaab se halka profile — chhota server, chhota frame. */
function renderProfile(flags) {
  if (flags.hd.enabled) return { width: 1920, height: 1080, fps: 24 };
  if (flags.liveCapture.enabled) {
    return { width: 1280, height: 720, fps: 24 };
  }
  return { width: 854, height: 480, fps: 12 };
}

function studioClipsStatus(env = process.env, mem = null) {
  const m = mem || memory.memoryStatus();
  const flags = studioFlags(env, m);
  return {
    active: flags.clips.enabled,
    mode: 'clips_one_at_a_time',
    shownOnWebsite: false,
    limitMb: m.limitMb, pressure: m.pressure,
    profile: renderProfile(flags),
    systems: Object.fromEntries(Object.entries(flags).map(([k, v]) =>
      [k, { enabled: v.enabled, reason: v.reason,
        needsRamMb: v.minLimitMb }])),
    queue: { active: activeCount, waiting: waitingCount, maxWorkers: 1 },
    note: 'Bada server aate hi bade system khud active honge; ' +
      'abhi clips mode ek-ek karke, memory guard ke saath.',
  };
}

/* ---------------- ek-ek karke: andar ka mutex -------------------- */
/* Job Maker lane (concurrency 1 + memory guard) se bhi aata hai,
 * ye mutex direct call par bhi dusra render saath nahi chalata. */
let chain = Promise.resolve();
let activeCount = 0;
let waitingCount = 0;
function oneAtATime(fn) {
  waitingCount += 1;
  const run = chain.then(async () => {
    waitingCount -= 1;
    activeCount += 1;
    try { return await fn(); }
    finally { activeCount -= 1; }
  });
  chain = run.catch(() => {});
  return run;
}

/* ---------------- clip library + assembly ------------------------ */
function clipsDir(env = process.env) {
  return (env && env.GOD_STUDIO_CLIPS_DIR) ||
    path.join(os.tmpdir(), 'god-ai-media', 'studio-clips');
}

function findClip(scene, env = process.env) {
  const dir = clipsDir(env);
  const tries = [scene.clipFile, `${scene.location}.mp4`,
    'square.mp4', 'default.mp4'];
  for (const name of tries) {
    const p = path.join(dir, name);
    try { if (fs.statSync(p).size > 0) return p; } catch { /* next */ }
  }
  return null;
}

function run(cmd, args, timeoutMs = 10 * 60 * 1000) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${cmd}_timeout`));
    }, timeoutMs);
    child.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`${cmd}_exit_${code}:${err.slice(-300)}`));
    });
  });
}

function srtTime(sec) {
  const ms = Math.round(sec * 1000);
  const h = String(Math.floor(ms / 3600000)).padStart(2, '0');
  const m = String(Math.floor(ms / 60000) % 60).padStart(2, '0');
  const s = String(Math.floor(ms / 1000) % 60).padStart(2, '0');
  return `${h}:${m}:${s},${String(ms % 1000).padStart(3, '0')}`;
}

function subtitleSrt(plan) {
  return plan.scenes.map((sc, i) =>
    `${i + 1}\n${srtTime(sc.start)} --> ${srtTime(sc.end)}\n` +
    `${sc.subtitle}\n`).join('\n');
}

/**
 * Clips jod kar video banao: har scene ka clip trim/scale, voice
 * upar, halka generated music neeche, chhota subtitle burn.
 * deps injectable hai test ke liye: { makeVoice, ffmpeg, findClip }.
 * Voice na bane toh bhi video music ke saath banta hai, par status
 * me sach likha jata hai (voiceSource).
 */
async function assembleClips(plan, opts = {}, deps = {}) {
  const profile = plan.profile;
  const outDir = opts.outDir || path.join(os.tmpdir(), 'god-ai-media');
  fs.mkdirSync(outDir, { recursive: true });
  const id = String(opts.id || Date.now()).replace(/[^\w-]/g, '');
  const fileName = `clips-${id}.mp4`;
  const outPath = path.join(outDir, fileName);
  const find = deps.findClip || ((sc) => findClip(sc, opts.env));
  const sceneClips = plan.scenes.map((sc) => ({ scene: sc, file: find(sc) }));
  const missing = sceneClips.filter((x) => !x.file)
    .map((x) => x.scene.location);
  if (missing.length) {
    return { status: 'clips_missing', video: null, plan,
      missingLocations: [...new Set(missing)],
      note: 'Clip library me scene clips nahi mile; fake video ' +
        'nahi banaya. Clips daalte hi ye mode chalega.' };
  }

  // Voice (halka, cache-first render.makeVoice) — fail ho toh sach.
  let voicePath = null; let voiceSource = 'none';
  if (deps.makeVoice) {
    try {
      const v = await deps.makeVoice(
        plan.scenes.map((s) => s.line),
        { language: opts.language || 'hi', niche: opts.niche,
          topic: opts.topic, title: opts.title,
          voiceSeed: opts.voiceSeed || '', voiceGender: opts.voiceGender,
          qualityTier: opts.qualityTier },
        outDir, `clips-voice-${id}`);
      if (v && v.path && fs.existsSync(v.path)) {
        voicePath = v.path; voiceSource = v.source || 'voice';
      }
    } catch { voiceSource = 'voice_failed'; }
  }

  const srtPath = path.join(outDir, `clips-${id}.srt`);
  fs.writeFileSync(srtPath, subtitleSrt(plan));

  const args = ['-y'];
  for (const { scene, file } of sceneClips) {
    args.push('-stream_loop', '-1', '-t', String(scene.seconds),
      '-i', file);
  }
  const n = sceneClips.length;
  args.push('-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=44100',
    '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=44100');
  if (voicePath) args.push('-i', voicePath);

  const vParts = sceneClips.map((_, i) =>
    `[${i}:v]scale=${profile.width}:${profile.height}:` +
    `force_original_aspect_ratio=increase,` +
    `crop=${profile.width}:${profile.height},fps=${profile.fps},` +
    `setsar=1[v${i}]`).join(';');
  const concatIn = sceneClips.map((_, i) => `[v${i}]`).join('');
  const sub = `subtitles='${srtPath.replace(/'/g, "'\\''")}'` +
    `:force_style='FontSize=13,Alignment=2,MarginV=18'`;
  let filter = `${vParts};${concatIn}concat=n=${n}:v=1:a=0[vc];` +
    `[vc]${sub}[vout];` +
    `[${n}:a]volume=0.05[m1];[${n + 1}:a]volume=0.035[m2];` +
    '[m1][m2]amix=inputs=2:duration=longest[music]';
  if (voicePath) {
    filter += `;[${n + 2}:a]volume=1.3[voice];` +
      '[music][voice]amix=inputs=2:duration=first:' +
      'dropout_transition=0,alimiter=limit=0.9[aout]';
  } else {
    filter += ';[music]alimiter=limit=0.9[aout]';
  }
  args.push('-filter_complex', filter,
    '-map', '[vout]', '-map', '[aout]', '-t', String(plan.seconds),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast',
    '-threads', '2', '-r', String(profile.fps), '-crf', '23',
    '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', outPath);

  const ffmpeg = deps.ffmpeg || ((a) => run('ffmpeg', a));
  await ffmpeg(args);
  try { fs.unlinkSync(srtPath); } catch { /* temp */ }
  const bytes = fs.existsSync(outPath) ? fs.statSync(outPath).size : 0;
  if (!bytes) throw new Error('clips_render_empty');
  return {
    status: 'rendered',
    video: { fileName, filePath: outPath, bytes,
      seconds: plan.seconds, source: 'clips',
      width: profile.width, height: profile.height, fps: profile.fps,
      voiceSource, musicSource: 'generated_pad',
      subtitle: 'small_burned' },
    plan,
  };
}

/**
 * Request entry: plan -> memory guard -> ek-ek render.
 * Memory bhari ho toh render shuru nahi hota; plan ke saath honest
 * blocked status milta hai (Maker lane job queue me ruk kar phir
 * chalega, ye direct-call safety hai).
 */
async function runStudioClips(input = {}, deps = {}) {
  const env = input.env || process.env;
  const mem = input.mem || memory.memoryStatus();
  const flags = studioFlags(env, mem);
  const plan = planStudioClips({ ...input, env, mem });
  if (!flags.clips.enabled) {
    return { status: 'clips_mode_off', video: null, plan,
      flags: flagSummary(flags) };
  }
  if (!mem.makerAllowed && !input.force) {
    return { status: 'blocked_memory', video: null, plan,
      memory: { rssMb: mem.rssMb, limitMb: mem.limitMb,
        pressure: mem.pressure },
      note: 'Memory bhari hai, render queue me rukega; ' +
        'crash risk nahi liya.' };
  }
  return oneAtATime(async () => {
    // Live capture bada system hai: flag on + capture command mile
    // tabhi; warna clips assembly hi chalega (sach status me).
    if (flags.liveCapture.enabled && deps.captureRender) {
      const captured = await deps.captureRender(plan, input);
      if (captured && captured.video) {
        return { ...captured, plan, captureUsed: true };
      }
    }
    const result = await assembleClips(plan,
      { ...input, env }, deps);
    return { ...result, captureUsed: false,
      flags: flagSummary(flags) };
  });
}

module.exports = {
  LOCATIONS, ACTIONS, FLAG_DEFS,
  planStudioClips, studioFlags, flagSummary, renderProfile,
  studioClipsStatus, runStudioClips, assembleClips,
  clipsDir, findClip, subtitleSrt, pickLocation,
  _test: { oneAtATime,
    counts: () => ({ active: activeCount, waiting: waitingCount }) },
};
