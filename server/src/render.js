'use strict';
/**
 * Video render pipeline (free): stock clip (Pexels/Pixabay free licence)
 * OR code-animated background, + caption text, vertical 720x1280,
 * duration capped at 180s. Needs ffmpeg — Render native Node has none,
 * so deploy with the included Dockerfile (free Docker web service).
 * If ffmpeg is missing this throws honestly; it never fakes a video.
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { config } = require('./config');

let fetchImpl = (...a) => fetch(...a);
function _setFetch(fn) { fetchImpl = fn || ((...a) => fetch(...a)); }

function mediaDir() {
  const dir = config.mediaDir || path.join(os.tmpdir(), 'god-ai-media');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function run(cmd, args, timeoutMs = 10 * 60 * 1000) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('ffmpeg_timeout')); }, timeoutMs);
    child.stderr.on('data', (d) => { err += d; if (err.length > 8000) err = err.slice(-8000); });
    child.on('error', (e) => { clearTimeout(timer);
      reject(new Error(e.code === 'ENOENT'
        ? 'ffmpeg_not_available_deploy_with_dockerfile' : `ffmpeg_spawn_${e.message}`)); });
    child.on('close', (code) => { clearTimeout(timer);
      if (code === 0) resolve(); else reject(new Error(`ffmpeg_failed_${code}: ${err.slice(-400)}`)); });
  });
}

async function ffmpegAvailable() {
  try { await run('ffmpeg', ['-version'], 5000); return true; } catch { return false; }
}

/** Find one free-licence portrait stock clip. Returns {url,source,credit} or null. */
async function findStockClip(query) {
  if (config.keys.pexels) {
    try {
      const res = await fetchImpl(
        `https://api.pexels.com/videos/search?query=${encodeURIComponent(query)}&orientation=portrait&per_page=5&size=medium`,
        { headers: { Authorization: config.keys.pexels } });
      if (res.ok) {
        const data = await res.json();
        for (const v of data.videos || []) {
          const file = (v.video_files || [])
            .filter((f) => f.height >= f.width && f.height <= 1920)
            .sort((a, b) => b.height - a.height)[0];
          if (file) return { url: file.link, source: 'pexels', credit: v.user?.name || null,
            sourcePage: v.url || null, duration: v.duration || null };
        }
      }
    } catch { /* try next provider */ }
  }
  if (config.keys.pixabay) {
    try {
      const res = await fetchImpl(
        `https://pixabay.com/api/videos/?key=${encodeURIComponent(config.keys.pixabay)}` +
        `&q=${encodeURIComponent(query)}&safesearch=true&per_page=5`);
      if (res.ok) {
        const data = await res.json();
        const hit = (data.hits || [])[0];
        const file = hit?.videos?.medium || hit?.videos?.small;
        if (file?.url) return { url: file.url, source: 'pixabay', credit: hit.user || null,
          sourcePage: hit.pageURL || null, duration: hit.duration || null };
      }
    } catch { /* fall through to code animation */ }
  }
  return null;
}

async function download(url, dest) {
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`stock_download_${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 200 * 1024 * 1024) throw new Error('stock_clip_too_large');
  fs.writeFileSync(dest, buf);
  return dest;
}

const escText = (t) => String(t || '').replace(/\\/g, '\\\\').replace(/:/g, '\\:')
  .replace(/'/g, "\\'").replace(/%/g, '\\%').slice(0, 90);

function fontPath() {
  const candidates = [
    '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
  ];
  return candidates.find((f) => fs.existsSync(f)) || null;
}

/**
 * Render one vertical MP4.
 * opts: {seconds, title, scriptLines, stockQuery, stockUrl, audioPath, width, height}
 * Returns {filePath, fileName, seconds, source, credit, sourcePage, bytes}
 */
async function renderVideo(opts = {}) {
  const seconds = Math.max(5, Math.min(config.render.maxSeconds, Number(opts.seconds) || 45));
  const W = opts.width || config.render.width;
  const H = opts.height || config.render.height;
  const dir = mediaDir();
  const id = randomUUID();
  const out = path.join(dir, `${id}.mp4`);
  const lines = (opts.scriptLines && opts.scriptLines.length ? opts.scriptLines : [opts.title || 'GOD AI'])
    .slice(0, 6);

  let stock = null; let inputArgs; let source = 'code_animation';
  const clipPath = path.join(dir, `${id}-src.mp4`);
  if (opts.stockUrl || opts.stockQuery) {
    stock = opts.stockUrl
      ? { url: opts.stockUrl, source: opts.stockSource || 'provided', credit: null, sourcePage: null }
      : await findStockClip(opts.stockQuery);
    if (stock) {
      try {
        await download(stock.url, clipPath);
        inputArgs = ['-stream_loop', '-1', '-i', clipPath];
        source = stock.source;
      } catch { stock = null; }
    }
  }
  if (!stock) {
    // Code-animated gradient background (original, generated by ffmpeg).
    inputArgs = ['-f', 'lavfi', '-i',
      `gradients=s=${W}x${H}:c0=0x2a0a4a:c1=0xff2e88:c2=0xffb347:c3=0x12002b:speed=0.02:d=${seconds}`];
  }
  let voicePath = null;
  if (!opts.audioPath) {
    try {
      voicePath = path.join(dir, id + '-voice.wav');
      await run('espeak-ng', ['-v', 'hi', '-s', '145', '-w', voicePath, lines.join('. ')]);
      if (!fs.existsSync(voicePath)) voicePath = null;
    } catch { voicePath = null; }
  }
  const audioFile = (opts.audioPath && fs.existsSync(opts.audioPath)) ? opts.audioPath : voicePath;
  const audioArgs = audioFile
    ? ['-i', audioFile]
    : ['-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100'];
  // Original generated background music (soft sine tone, no copyright).
  const musicArgs = ['-f', 'lavfi', '-i', 'sine=frequency=261.63:sample_rate=44100'];

  const font = fontPath();
  let vf = `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=30,format=yuv420p`;
  if (font) {
    const per = seconds / lines.length;
    lines.forEach((line, i) => {
      const start = (i * per).toFixed(2); const end = ((i + 1) * per).toFixed(2);
      vf += `,drawtext=fontfile=${font}:text='${escText(line)}':fontcolor=white:fontsize=${Math.round(W / 16)}`
        + `:borderw=3:bordercolor=black@0.7:x=(w-text_w)/2:y=h*0.72:enable='between(t,${start},${end})'`;
    });
  }
  const filterComplex =
    `[0:v]${vf}[v];` +
    '[1:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=1[a1];' +
    '[2:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=0.06[a2];' +
    '[a1][a2]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[a]';
  await run('ffmpeg', ['-y', ...inputArgs, ...audioArgs, ...musicArgs,
    '-t', String(seconds), '-filter_complex', filterComplex,
    '-map', '[v]', '-map', '[a]', '-shortest',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
    '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', out]);
  try { fs.unlinkSync(clipPath); } catch {}
  const bytes = fs.statSync(out).size;
  if (!bytes) throw new Error('render_produced_empty_file');
  return { filePath: out, fileName: `${id}.mp4`, seconds, source,
    credit: stock?.credit || null, sourcePage: stock?.sourcePage || null, bytes };
}

/** Public URL for a rendered file (served from /media). */
function publicMediaUrl(fileName) {
  return `${config.publicBaseUrl}/media/${encodeURIComponent(fileName)}`;
}

module.exports = { renderVideo, findStockClip, ffmpegAvailable, mediaDir, publicMediaUrl, _setFetch };
