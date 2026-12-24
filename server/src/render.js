'use strict';
/**
 * Video render pipeline (free): REAL stock background on every render —
 * Pexels/Pixabay if the user connected a key, else Wikimedia Commons /
 * Openverse with NO key (search + category routes, several queries and
 * several candidates are tried, images get a Ken Burns zoom). Only if
 * every free source really fails does it fall back to the code-animated
 * gradient, and the result says so honestly (backgroundFallback).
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

const UA = { 'User-Agent': 'GOD-AI/1.0 (free stock search; contact via website)' };
async function fetchJson(url) {
  const res = await fetchImpl(url, { headers: UA,
    signal: AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined });
  if (!res.ok) throw new Error(`http_${res.status}`);
  const data = await res.json();
  if (data && data.error) throw new Error(`api_${data.error.code || 'error'}`);
  return data;
}
const stripHtml = (t) => t ? String(t).replace(/<[^>]*>/g, '').trim().slice(0, 80) : null;
const badTitle = (title) => /map|diagram|logo|icon|chart|flag|coat of arms|signature|poster|book cover/i.test(title || '');

/** Normalise the query list: pack queries first, then simpler fallbacks. */
function stockQueries(opts = {}) {
  const raw = [...(opts.stockQueries || []), opts.stockQuery].filter(Boolean);
  const out = [];
  for (const q of raw) {
    const clean = String(q).trim().toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ');
    if (clean) out.push(clean);
    const words = clean.split(' ').filter((w) => w.length > 2);
    if (words.length > 2) out.push(words.slice(0, 2).join(' '));
  }
  return [...new Set(out)].slice(0, 4);
}

async function pexelsCandidates(query, key) {
  const res = await fetchImpl(
    `https://api.pexels.com/videos/search?query=${encodeURIComponent(query)}&orientation=portrait&per_page=5&size=medium`,
    { headers: { Authorization: key } });
  if (!res.ok) return [];
  const data = await res.json();
  const out = [];
  for (const v of data.videos || []) {
    const file = (v.video_files || [])
      .filter((f) => f.height >= f.width && f.height <= 1920)
      .sort((a, b) => b.height - a.height)[0];
    if (file) out.push({ url: file.link, source: 'pexels', isImage: false,
      credit: v.user?.name || null, license: 'Pexels License', sourcePage: v.url || null });
  }
  return out;
}
async function pixabayCandidates(query, key) {
  const res = await fetchImpl(
    `https://pixabay.com/api/videos/?key=${encodeURIComponent(key)}` +
    `&q=${encodeURIComponent(query)}&safesearch=true&per_page=5`);
  if (!res.ok) return [];
  const data = await res.json();
  return (data.hits || []).map((hit) => {
    const file = hit?.videos?.medium || hit?.videos?.small;
    return file?.url ? { url: file.url, source: 'pixabay', isImage: false,
      credit: hit.user || null, license: 'Pixabay License', sourcePage: hit.pageURL || null } : null;
  }).filter(Boolean);
}

function wikiCandidate(page, wantVideo) {
  const info = page.imageinfo && page.imageinfo[0];
  if (!info || !info.url || badTitle(page.title)) return null;
  const mime = info.mime || '';
  const isVideo = mime.startsWith('video/');
  const isImage = mime.startsWith('image/') && !mime.includes('svg') && !mime.includes('tiff');
  if (wantVideo ? !isVideo : !isImage) return null;
  if (info.size && info.size > (isVideo ? 80 : 25) * 1024 * 1024) return null;
  if (isImage && info.width && info.width < 500) return null;
  const meta = info.extmetadata || {};
  return { url: isImage && info.thumburl ? info.thumburl : info.url,
    source: 'wikimedia', isImage, credit: stripHtml(meta.Artist?.value) || null,
    license: meta.LicenseShortName?.value || 'see source page',
    sourcePage: info.descriptionurl || null };
}
/** Wikimedia Commons search — no API key. Real video first, then image. */
async function wikimediaSearch(query, kind) {
  const url = 'https://commons.wikimedia.org/w/api.php?action=query&format=json' +
    '&generator=search&gsrnamespace=6&gsrlimit=10' +
    `&gsrsearch=${encodeURIComponent(`filetype:${kind} ${query}`)}` +
    '&prop=imageinfo&iiprop=url|mime|size|extmetadata&iiurlwidth=1080';
  const data = await fetchJson(url);
  // Relevance guard: Commons search also matches descriptions, which gave
  // e.g. a Biden video for "smartphone" — require a query word in the title.
  const stems = query.split(' ').filter((w) => w.length > 3).map((w) => w.slice(0, 5));
  return Object.values(data?.query?.pages || {})
    .filter((page) => !stems.length ||
      stems.some((s) => String(page.title || '').toLowerCase().includes(s)))
    .map((page) => wikiCandidate(page, kind === 'video')).filter(Boolean);
}
/** Keyword -> Commons category. Category listing keeps working even
 * when Commons search is "too busy" (seen live), so a real Wikimedia
 * photo background is still found instead of a plain gradient. */
const CATEGORY_MAP = [
  [/family|home|mother|father|kids|children/, ['Families', 'Kitchens']],
  [/kitchen|cook|food|recipe|chai|tea/, ['Kitchens', 'Cooking', 'Food']],
  [/kind|help|volunteer|charity|donat/, ['Volunteering', 'Charity']],
  [/paint|art|pottery|craft|satisfy|process|draw/, ['Painting', 'Pottery']],
  [/city|street|people|drama|market|traffic/, ['Streets', 'Cities']],
  [/phone|smartphone|tech|computer|mobile/, ['Smartphones', 'Mobile phones']],
  [/cat/, ['Cats']], [/dog/, ['Dogs']],
  [/nature|mountain|river|forest|sunset|village|farm/, ['Landscapes', 'Nature']],
];
async function wikimediaCategory(query, seedText) {
  const cats = (CATEGORY_MAP.find(([re]) => re.test(query)) || [null, ['Landscapes']])[1];
  const out = [];
  // Vary the alphabetical start point so the same first photo is not reused daily.
  const letter = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[
    Math.abs([...String(seedText || query)].reduce((a, c) => a + c.charCodeAt(0), 0)) % 26];
  for (const cat of cats) {
    try {
      const url = 'https://commons.wikimedia.org/w/api.php?action=query&format=json' +
        '&generator=categorymembers&gcmtype=file&gcmlimit=25' +
        `&gcmtitle=${encodeURIComponent(`Category:${cat}`)}` +
        `&gcmstartsortkeyprefix=${letter}` +
        '&prop=imageinfo&iiprop=url|mime|size|extmetadata&iiurlwidth=1080';
      const data = await fetchJson(url);
      out.push(...Object.values(data?.query?.pages || {})
        .map((page) => wikiCandidate(page, false)).filter(Boolean));
      if (out.length >= 4) break;
    } catch { /* next category */ }
  }
  return out;
}
/** Openverse image search — no API key for anonymous use (rate-limited,
 * so it is one route among several, never the only one). */
async function openverseCandidates(query) {
  const url = 'https://api.openverse.org/v1/images/?page_size=10' +
    '&license=cc0,pdm,by,by-sa&filter_dead=false&mature=false' +
    `&q=${encodeURIComponent(query)}`;
  const data = await fetchJson(url);
  return (data.results || []).filter((r) => r.url && !badTitle(r.title) &&
    (!r.width || r.width >= 500)).map((r) => ({ url: r.url, source: 'openverse',
    isImage: true, credit: r.creator || null,
    license: (r.license || '').toUpperCase() || 'see source page',
    sourcePage: r.foreign_landing_url || null }));
}

/**
 * Collect real free-stock background candidates, best first:
 * connected Pexels/Pixabay video -> Wikimedia video -> Openverse image ->
 * Wikimedia image search -> Wikimedia category image. Every route is
 * tried with several queries; failures are skipped, never faked.
 */
async function findStockCandidates(queries, keys = {}, seedText) {
  const list = Array.isArray(queries) ? queries : [queries];
  const pexelsKey = keys.pexels || config.keys.pexels;
  const pixabayKey = keys.pixabay || config.keys.pixabay;
  const buckets = { keyVideo: [], wikiVideo: [], openImage: [], wikiImage: [], category: [] };
  const jobs = [];
  if (pexelsKey) jobs.push(pexelsCandidates(list[0], pexelsKey)
    .then((r) => buckets.keyVideo.push(...r)).catch(() => {}));
  if (pixabayKey) jobs.push(pixabayCandidates(list[0], pixabayKey)
    .then((r) => buckets.keyVideo.push(...r)).catch(() => {}));
  for (const q of list.slice(0, 2)) {
    jobs.push(wikimediaSearch(q, 'video').then((r) => buckets.wikiVideo.push(...r)).catch(() => {}));
    jobs.push(openverseCandidates(q).then((r) => buckets.openImage.push(...r)).catch(() => {}));
    jobs.push(wikimediaSearch(q, 'bitmap').then((r) => buckets.wikiImage.push(...r)).catch(() => {}));
  }
  jobs.push(wikimediaCategory(list.join(' '), seedText)
    .then((r) => buckets.category.push(...r)).catch(() => {}));
  await Promise.all(jobs);
  const ordered = [...buckets.keyVideo, ...buckets.wikiVideo, ...buckets.openImage,
    ...buckets.wikiImage, ...buckets.category];
  const seen = new Set();
  return ordered.filter((c) => c.url && !seen.has(c.url) && seen.add(c.url)).slice(0, 14);
}
/** Back-compat: first candidate or null. */
async function findStockClip(query, keys = {}) {
  const candidates = await findStockCandidates(stockQueries({ stockQuery: query }), keys, query);
  return candidates[0] || null;
}
const wikimediaMedia = async (query) =>
  (await wikimediaSearch(query, 'video').catch(() => []))[0] ||
  (await wikimediaSearch(query, 'bitmap').catch(() => []))[0] || null;
const openverseImage = async (query) =>
  (await openverseCandidates(query).catch(() => []))[0] || null;

async function download(url, dest, isImage) {
  const maxBytes = (isImage ? 20 : 80) * 1024 * 1024;
  const res = await fetchImpl(url, { headers: UA,
    signal: AbortSignal.timeout ? AbortSignal.timeout(45000) : undefined });
  if (!res.ok) throw new Error(`stock_download_${res.status}`);
  const declared = Number(res.headers?.get?.('content-length') || 0);
  if (declared > maxBytes) throw new Error('stock_clip_too_large');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 8000) throw new Error('stock_file_too_small');
  if (buf.length > maxBytes) throw new Error('stock_clip_too_large');
  const head = buf.subarray(0, 16);
  const looksImage = head[0] === 0xff && head[1] === 0xd8 || // jpeg
    head.subarray(1, 4).toString() === 'PNG' ||
    head.subarray(0, 4).toString() === 'RIFF' || head.subarray(0, 3).toString() === 'GIF';
  const looksVideo = head.subarray(4, 8).toString() === 'ftyp' ||
    head[0] === 0x1a && head[1] === 0x45 || head.subarray(0, 4).toString() === 'OggS';
  if (isImage ? !looksImage : !looksVideo) throw new Error('stock_file_not_real_media');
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
        voice_settings: { stability: 0.45, similarity_boost: 0.8, style: 0.35, use_speaker_boost: true } }),
      signal: AbortSignal.timeout ? AbortSignal.timeout(60000) : undefined });
  if (!res.ok) throw new Error(`elevenlabs_${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 1000) throw new Error('elevenlabs_empty_audio');
  fs.writeFileSync(dest, buf);
  return dest;
}
/** Voiceover: user's ElevenLabs key first, free espeak-ng fallback, else null. */
async function makeVoice(lines, opts, dir, id) {
  const text = lines.map((l) => l.replace(/[!?]+$/,'.')).join(' ... ');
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
    await run('espeak-ng', ['-v', lang, '-s', '150', '-p', '45', '-a', '180', '-w', dest, text], 60000);
    if (fs.existsSync(dest) && fs.statSync(dest).size > 1000) return { path: dest, source: 'espeak' };
  } catch { /* espeak missing (non-Docker) -> silent + music */ }
  return null;
}

/** Free-licensed music only: Openverse audio filtered to CC0 / Public
 * Domain / CC BY / CC BY-SA, credit returned for the description.
 * YouTube Audio Library is deliberately NOT downloaded: it has no API,
 * is manual-download only, and its licence covers the downloader's own
 * channel, so automating it for other users would break its terms.
 * Fallback is an original generated chord pad (no copyright). */
async function freeMusic(dir, id, opts = {}) {
  try {
    const q = encodeURIComponent(opts.musicQuery || 'calm instrumental background');
    const data = await fetchJson('https://api.openverse.org/v1/audio/?page_size=8' +
      `&license=cc0,pdm,by,by-sa&filter_dead=false&q=${q}`);
    for (const r of data.results || []) {
      if (!r.url || !/mp3|ogg|wav/i.test(r.url)) continue;
      try {
        const dest = path.join(dir, `${id}-music.bin`);
        const res = await fetchImpl(r.url, { headers: UA,
          signal: AbortSignal.timeout ? AbortSignal.timeout(30000) : undefined });
        if (!res.ok) continue;
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length < 20000 || buf.length > 25 * 1024 * 1024) continue;
        fs.writeFileSync(dest, buf);
        return { path: dest, source: 'openverse', credit: r.creator || r.title || null,
          license: (r.license || '').toUpperCase() || null,
          sourcePage: r.foreign_landing_url || null };
      } catch { /* next track */ }
    }
  } catch { /* throttled/offline -> generated pad */ }
  return { path: null, source: 'generated_original' };
}
/** Auto thumbnail: real frame from the rendered video + big hook text,
 * 1280x720 JPG. Best effort: failure returns null, upload still goes. */
async function makeThumbnail(videoPath, dir, id, text) {
  try {
    const font = fontPath(); if (!font) return null;
    const dest = path.join(dir, `${id}-thumb.jpg`);
    const words = String(text || 'Dekho!').replace(/[^\p{L}\p{N} !?]/gu, '').trim().split(/\s+/);
    const lines = []; let cur = '';
    for (const w of words) { if ((cur + ' ' + w).trim().length > 14) { lines.push(cur.trim()); cur = w; } else cur += ' ' + w; }
    if (cur.trim()) lines.push(cur.trim());
    const draw = lines.slice(0, 3).map((l, i) =>
      `drawtext=fontfile=${font}:text='${escText(l)}':fontcolor=yellow:fontsize=92` +
      `:borderw=5:bordercolor=black@0.9:box=1:boxcolor=black@0.45:boxborderw=16` +
      `:x=(w-text_w)/2:y=${120 + i * 130}`).join(',');
    await run('ffmpeg', ['-y', '-ss', '1.2', '-i', videoPath, '-frames:v', '1',
      '-vf', `scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,eq=saturation=1.15,${draw}`,
      '-q:v', '3', dest], 60000);
    if (fs.existsSync(dest) && fs.statSync(dest).size > 5000) {
      return { fileName: `${id}-thumb.jpg`, filePath: dest, bytes: fs.statSync(dest).size };
    }
  } catch { /* thumbnail optional */ }
  return null;
}
/**
 * Render one vertical MP4 with a REAL stock background whenever any free
 * source answers (see findStockCandidates). Image backgrounds move with
 * a slow Ken Burns zoom so the video never looks like a still slide.
 * opts: {seconds, title, scriptLines, stockQuery, stockQueries, stockUrl,
 *        audioPath, width, height, elevenLabsKey, elevenVoiceId, language,
 *        stockKeys:{pexels,pixabay}}
 * Returns {filePath, fileName, seconds, source, background:{...}, credit,
 *          license, sourcePage, voiceSource, bytes}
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
  const queries = stockQueries(opts);

  const voice = (opts.audioPath && fs.existsSync(opts.audioPath))
    ? { path: opts.audioPath, source: 'provided' }
    : await makeVoice(lines, opts, dir, id);
  const audioArgs = voice
    ? ['-i', voice.path]
    : ['-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100'];
  const music = await freeMusic(dir, id, opts);
  const musicArgs = music.path
    ? ['-stream_loop', '-1', '-i', music.path]
    : ['-f', 'lavfi', '-i',
      'aevalsrc=0.28*sin(2*PI*261.63*t)+0.20*sin(2*PI*329.63*t)+0.20*sin(2*PI*392*t)+0.10*sin(2*PI*523.25*t):s=44100'];
  const font = fontPath();
  const textFilters = () => {
    if (!font) return '';
    const per = seconds / lines.length;
    const hookText = opts.hook || lines[0] || '';
    const hookFilter = hookText
      ? `,drawtext=fontfile=${font}:text='${escText(hookText)}':fontcolor=yellow:fontsize=${Math.round(W / 11)}` +
        `:borderw=4:bordercolor=black@0.85:box=1:boxcolor=black@0.45:boxborderw=14` +
        `:x=(w-text_w)/2:y=h*0.10:enable='between(t,0,2.5)'`
      : '';
    return hookFilter + lines.map((line, i) => {
      const start = (i * per).toFixed(2); const end = ((i + 1) * per).toFixed(2);
      return `,drawtext=fontfile=${font}:text='${escText(line)}':fontcolor=white:fontsize=${Math.round(W / 16)}` +
        `:borderw=3:bordercolor=black@0.7:box=1:boxcolor=black@0.40:boxborderw=10:x=(w-text_w)/2:y=h*0.72:enable='between(t,${start},${end})'`;
    }).join('');
  };
  const encode = async (inputArgs, vf) => {
    const fc = `[0:v]${vf}[v];[1:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=1[a1];` +
      '[2:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=0.08,afade=t=in:st=0:d=1[a2];' +
      '[a1][a2]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[a]';
    await run('ffmpeg', ['-y', ...inputArgs, ...audioArgs, ...musicArgs,
      '-t', String(seconds), '-filter_complex', fc,
      '-map', '[v]', '-map', '[a]', '-shortest',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
      '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', out]);
  };
  const finish = async (stock, fallbackReason) => {
    const bytes = fs.statSync(out).size;
    if (!bytes) throw new Error('render_produced_empty_file');
    return { filePath: out, fileName: `${id}.mp4`, seconds,
      source: stock ? stock.source : 'code_animation',
      background: stock
        ? { source: stock.source, isImage: !!stock.isImage, query: queries[0] || null,
            credit: stock.credit || null, license: stock.license || null,
            sourcePage: stock.sourcePage || null }
        : { source: 'code_animation', isImage: false, query: queries[0] || null,
            fallbackReason: fallbackReason || 'no_stock_candidate' },
      voiceSource: voice ? voice.source : 'none',
      music: { source: music.source, credit: music.credit || null,
        license: music.license || null, sourcePage: music.sourcePage || null },
      thumbnail: await makeThumbnail(out, dir, id, opts.thumbnailText || opts.hook || lines[0]),
      credit: stock?.credit || null, license: stock?.license || null,
      sourcePage: stock?.sourcePage || null, bytes };
  };

  let candidates = [];
  if (opts.stockUrl) {
    candidates = [{ url: opts.stockUrl, source: opts.stockSource || 'provided',
      isImage: !!opts.stockIsImage, credit: null, license: null, sourcePage: null }];
  } else if (queries.length) {
    candidates = await findStockCandidates(queries, opts.stockKeys || {},
      `${opts.title || ''}|${queries[0]}`);
  }
  const clipPath = path.join(dir, `${id}-src.bin`);
  let lastError = candidates.length ? null : 'no_stock_candidate';
  for (const stock of candidates.slice(0, 6)) {
    try {
      await download(stock.url, clipPath, stock.isImage);
      const frames = Math.round(seconds * 30);
      const vf = stock.isImage
        ? `scale=${W * 2}:${H * 2}:force_original_aspect_ratio=increase,crop=${W * 2}:${H * 2},` +
          `zoompan=z='min(zoom+0.0012,1.18)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${W}x${H}:fps=30,` +
          `eq=saturation=1.08:brightness=-0.04,format=yuv420p${textFilters()}`
        : `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=30,` +
          `eq=saturation=1.08:brightness=-0.04,format=yuv420p${textFilters()}`;
      await encode(stock.isImage ? ['-i', clipPath] : ['-stream_loop', '-1', '-i', clipPath], vf);
      try { fs.unlinkSync(clipPath); } catch { /* ignore */ }
      return finish(stock);
    } catch (err) {
      lastError = String(err.message || err).slice(0, 160);
      try { fs.unlinkSync(clipPath); } catch { /* ignore */ }
    }
  }
  // Honest last resort only: every free stock route really failed.
  await encode(['-f', 'lavfi', '-i',
    `gradients=s=${W}x${H}:c0=0x2a0a4a:c1=0xff2e88:c2=0xffb347:c3=0x12002b:speed=0.02:d=${seconds}`],
    `scale=${W}:${H},fps=30,format=yuv420p${textFilters()}`);
  return finish(null, lastError);
}

/** Public URL for a rendered file (Instagram needs a reachable video_url). */
function publicMediaUrl(fileName) {
  return `${config.publicBaseUrl}/media/${encodeURIComponent(fileName)}`;
}

module.exports = { renderVideo, freeMusic, makeThumbnail, findStockClip, findStockCandidates, stockQueries, wikimediaMedia, openverseImage, makeVoice,
  ffmpegAvailable, mediaDir, publicMediaUrl, _setFetch };
