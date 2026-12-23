'use strict';
/**
 * Video render pipeline (free): stock clip (Pexels/Pixabay with key, or
 * Wikimedia Commons / Openverse with NO key) OR code-animated background,
 * + voiceover (user's ElevenLabs key, else free espeak-ng) + generated
 * background music + caption text, vertical 720x1280,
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
async function findStockClip(query, keys = {}) {
  const pexelsKey = keys.pexels || config.keys.pexels;
  const pixabayKey = keys.pixabay || config.keys.pixabay;
  if (pexelsKey) {
    try {
      const res = await fetchImpl(
        `https://api.pexels.com/videos/search?query=${encodeURIComponent(query)}&orientation=portrait&per_page=5&size=medium`,
        { headers: { Authorization: pexelsKey } });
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
  if (pixabayKey) {
    try {
      const res = await fetchImpl(
        `https://pixabay.com/api/videos/?key=${encodeURIComponent(pixabayKey)}` +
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
  // No-key free sources: Wikimedia Commons (video, then image) + Openverse.
  const wiki = await wikimediaMedia(query).catch(() => null);
  if (wiki) return wiki;
  const open = await openverseImage(query).catch(() => null);
  if (open) return open;
  return null;
}

const UA = { 'User-Agent': 'GOD-AI/1.0 (free stock search; contact via website)' };
async function fetchJson(url) {
  const res = await fetchImpl(url, { headers: UA,
    signal: AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined });
  if (!res.ok) throw new Error(`http_${res.status}`);
  return res.json();
}
/** Wikimedia Commons search — no API key. Prefers a real video file. */
async function wikimediaMedia(query) {
  for (const kind of ['video', 'bitmap']) {
    const url = 'https://commons.wikimedia.org/w/api.php?action=query&format=json' +
      '&generator=search&gsrnamespace=6&gsrlimit=8' +
      `&gsrsearch=${encodeURIComponent(`filetype:${kind} ${query}`)}` +
      '&prop=imageinfo&iiprop=url|mime|extmetadata&iiurlwidth=720';
    const data = await fetchJson(url);
    const pages = Object.values(data?.query?.pages || {});
    for (const page of pages) {
      const info = page.imageinfo && page.imageinfo[0];
      if (!info || !info.url) continue;
      const mime = info.mime || '';
      const isVideo = mime.startsWith('video/');
      const isImage = mime.startsWith('image/') && !mime.includes('svg');
      if (kind === 'video' && !isVideo) continue;
      if (kind === 'bitmap' && !isImage) continue;
      const meta = info.extmetadata || {};
      const license = meta.LicenseShortName?.value || 'see source page';
      return { url: isImage && info.thumburl ? info.thumburl : info.url,
        source: 'wikimedia', isImage, credit: stripHtml(meta.Artist?.value) || null,
        license, sourcePage: info.descriptionurl || null };
    }
  }
  return null;
}
/** Openverse image search — no API key for anonymous use (rate-limited). */
async function openverseImage(query) {
  const url = 'https://api.openverse.org/v1/images/?page_size=8' +
    '&license=cc0,pdm,by,by-sa&filter_dead=false' +
    `&q=${encodeURIComponent(query)}`;
  const data = await fetchJson(url);
  for (const r of data.results || []) {
    if (!r.url) continue;
    return { url: r.url, source: 'openverse', isImage: true,
      credit: r.creator || null, license: (r.license || '').toUpperCase() || 'see source page',
      sourcePage: r.foreign_landing_url || null };
  }
  return null;
}
const stripHtml = (t) => t ? String(t).replace(/<[^>]*>/g, '').trim().slice(0, 80) : null;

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

async function elevenLabsVoice(text, apiKey, voiceId, dest) {
  const res = await fetchImpl(
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId || config.keys.elevenVoiceId)}`,
    { method: 'POST',
      headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({ text: text.slice(0, 900), model_id: 'eleven_multilingual_v2',
        voice_settings: { stability: 0.5, similarity_boost: 0.75 } }),
      signal: AbortSignal.timeout ? AbortSignal.timeout(60000) : undefined });
  if (!res.ok) throw new Error(`elevenlabs_${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 1000) throw new Error('elevenlabs_empty_audio');
  fs.writeFileSync(dest, buf);
  return dest;
}
/** Voiceover: user's ElevenLabs key first, free espeak-ng fallback, else null. */
async function makeVoice(lines, opts, dir, id) {
  const text = lines.join('. ');
  if (opts.elevenLabsKey) {
    try {
      const dest = path.join(dir, `${id}-voice.mp3`);
      await elevenLabsVoice(text, opts.elevenLabsKey, opts.elevenVoiceId, dest);
      return { path: dest, source: 'elevenlabs' };
    } catch { /* quota/key problem -> free voice, post never stops */ }
  }
  try {
    const dest = path.join(dir, `${id}-voice.wav`);
    const lang = /^[a-z]{2}$/.test(opts.language || '') ? opts.language : 'hi';
    await run('espeak-ng', ['-v', lang, '-s', '145', '-w', dest, text], 60000);
    if (fs.existsSync(dest) && fs.statSync(dest).size > 1000) return { path: dest, source: 'espeak' };
  } catch { /* espeak missing (non-Docker) -> silent + music */ }
  return null;
}

/**
 * Render one vertical MP4.
 * opts: {seconds, title, scriptLines, stockQuery, stockUrl, audioPath, width, height,
 *        elevenLabsKey, elevenVoiceId, language, stockKeys:{pexels,pixabay}}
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
      : await findStockClip(opts.stockQuery, opts.stockKeys || {});
    if (stock) {
      try {
        await download(stock.url, clipPath);
        inputArgs = stock.isImage
          ? ['-loop', '1', '-framerate', '30', '-i', clipPath]
          : ['-stream_loop', '-1', '-i', clipPath];
        source = stock.source;
      } catch { stock = null; }
    }
  }
  if (!stock) {
    // Code-animated gradient background (no AI video limit, no copyright).
    inputArgs = ['-f', 'lavfi', '-i',
      `gradients=s=${W}x${H}:c0=0x2a0a4a:c1=0xff2e88:c2=0xffb347:c3=0x12002b:speed=0.02:d=${seconds}`];
  }
  const voice = (opts.audioPath && fs.existsSync(opts.audioPath))
    ? { path: opts.audioPath, source: 'provided' }
    : await makeVoice(lines, opts, dir, id);
  const audioArgs = voice
    ? ['-i', voice.path]
    : ['-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100'];
  // Original generated background music (no copyright), kept very low.
  const musicArgs = ['-f', 'lavfi', '-i', 'sine=frequency=261.63:sample_rate=44100'];

  const font = fontPath();
  let vf = `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=30,format=yuv420p`;
  if (font) {
    const per = seconds / lines.length;
    lines.forEach((line, i) => {
      const start = (i * per).toFixed(2); const end = ((i + 1) * per).toFixed(2);
      vf += `,drawtext=fontfile=${font}:text='${escText(line)}':fontcolor=white:fontsize=${Math.round(W / 16)}` +
        `:borderw=3:bordercolor=black@0.7:x=(w-text_w)/2:y=h*0.72:enable='between(t,${start},${end})'`;
    });
  }
  const fc = `[0:v]${vf}[v];[1:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=1[a1];` +
    '[2:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=0.06[a2];' +
    '[a1][a2]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[a]';
  await run('ffmpeg', ['-y', ...inputArgs, ...audioArgs, ...musicArgs,
    '-t', String(seconds), '-filter_complex', fc,
    '-map', '[v]', '-map', '[a]', '-shortest',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
    '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', out]);
  try { fs.unlinkSync(clipPath); } catch { /* ignore */ }
  const bytes = fs.statSync(out).size;
  if (!bytes) throw new Error('render_produced_empty_file');
  return { filePath: out, fileName: `${id}.mp4`, seconds, source,
    voiceSource: voice ? voice.source : 'none',
    credit: stock?.credit || null, license: stock?.license || null,
    sourcePage: stock?.sourcePage || null, bytes };
}

/** Public URL for a rendered file (Instagram needs a reachable video_url). */
function publicMediaUrl(fileName) {
  return `${config.publicBaseUrl}/media/${encodeURIComponent(fileName)}`;
}

module.exports = { renderVideo, findStockClip, wikimediaMedia, openverseImage, makeVoice,
  ffmpegAvailable, mediaDir, publicMediaUrl, _setFetch };
