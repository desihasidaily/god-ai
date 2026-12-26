'use strict';
/**
 * Video render pipeline (free): Normal = original FLAT CARTOON animated
 * background code se (cartoon.js, theme topic se), Premium = usi theme
 * ka better animated version (light effects, zoom, particles, 1080p,
 * better voice/music). opts.backgroundStyle='stock' ya diye gaye
 * stockUrls par REAL stock background —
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
const { PLANS } = require('./plans');
const cartoon = require('./cartoon');
const emotional = require('./emotional');
const style3d = require('./style3d'); // GOD AI apna 3D style engine
const editor = require('./editor'); // khud ka in-built pro video editor + QC gate
const voiceEngine = require('./voice'); // human-like neural voice, GOD khud choose karta hai
const storage = require('./storage'); // copy-first Telegram transfer, fir server delete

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
      if (code === 0) resolve(); else reject(new Error(`ffmpeg_failed_${code}: ${err.slice(-2500)}`)); });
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
  return [...new Set(out)].slice(0, opts.qualityTier === 'premium' ? PLANS.premium.stockQueries : PLANS.free.stockQueries);
}

async function pexelsCandidates(query, key, premium = false) {
  const res = await fetchImpl(
    `https://api.pexels.com/videos/search?query=${encodeURIComponent(query)}&orientation=portrait&per_page=${premium ? 10 : 5}&size=${premium ? 'large' : 'medium'}`,
    { headers: { Authorization: key } });
  if (!res.ok) return [];
  const data = await res.json();
  const out = [];
  for (const v of data.videos || []) {
    const file = (v.video_files || [])
      .filter((f) => f.height >= f.width && f.height <= 2560 && (!premium || f.height >= 1280))
      .sort((a, b) => b.height - a.height)[0];
    if (file) out.push({ url: file.link, source: 'pexels', isImage: false,
      credit: v.user?.name || null, license: 'Pexels License', sourcePage: v.url || null });
  }
  return out;
}
async function pixabayCandidates(query, key, premium = false) {
  const res = await fetchImpl(
    `https://pixabay.com/api/videos/?key=${encodeURIComponent(key)}` +
    `&q=${encodeURIComponent(query)}&safesearch=true&per_page=5`);
  if (!res.ok) return [];
  const data = await res.json();
  return (data.hits || []).map((hit) => {
    const file = premium ? (hit?.videos?.large || hit?.videos?.medium || hit?.videos?.small)
      : (hit?.videos?.medium || hit?.videos?.small);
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
  return { url: isImage && info.thumburl ? info.thumburl : info.url, width: info.width || null, height: info.height || null,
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
async function findStockCandidates(queries, keys = {}, seedText, qualityTier) {
  const premium = qualityTier === 'premium';
  const list = Array.isArray(queries) ? queries : [queries];
  const pexelsKey = keys.pexels || config.keys.pexels;
  const pixabayKey = keys.pixabay || config.keys.pixabay;
  const buckets = { keyVideo: [], wikiVideo: [], openImage: [], wikiImage: [], category: [] };
  const jobs = [];
  if (pexelsKey) jobs.push(pexelsCandidates(list[0], pexelsKey, premium)
    .then((r) => buckets.keyVideo.push(...r)).catch(() => {}));
  if (pixabayKey) jobs.push(pixabayCandidates(list[0], pixabayKey, premium)
    .then((r) => buckets.keyVideo.push(...r)).catch(() => {}));
  for (const q of list.slice(0, premium ? 3 : 2)) {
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
  return ordered.filter((c) => c.url && !seen.has(c.url) && seen.add(c.url))
    .slice(0, premium ? PLANS.premium.stockCandidates : PLANS.free.stockCandidates);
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

async function download(url, dest, isImage, maxMb) {
  const maxBytes = (maxMb || (isImage ? 20 : 80)) * 1024 * 1024;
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

async function elevenLabsVoice(text, apiKey, voiceId, dest, premiumVoice = false) {
  const res = await fetchImpl(
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId || config.keys.elevenVoiceId)}`,
    { method: 'POST',
      headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({ text: text.slice(0, 900), model_id: 'eleven_multilingual_v2',
        voice_settings: premiumVoice
          ? { stability: 0.35, similarity_boost: 0.85, style: 0.45, use_speaker_boost: true }
          : { stability: 0.45, similarity_boost: 0.8, style: 0.35, use_speaker_boost: true } }),
      signal: AbortSignal.timeout ? AbortSignal.timeout(60000) : undefined });
  if (!res.ok) throw new Error(`elevenlabs_${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 1000) throw new Error('elevenlabs_empty_audio');
  fs.writeFileSync(dest, buf);
  return dest;
}
/** Spoken text: strip emoji/symbols TTS engines choke on, keep words. */
function speakableText(lines) {
  return lines.map((l) => String(l || '')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, ' ')
    .replace(/\s+/g, ' ').trim().replace(/[!?]+$/, '.')
    .replace(/([^.])$/, '$1.'))
    .filter(Boolean).join(' ... ');
}
/** Google Translate TTS language codes (free, no key). 'as' has no
 * Google voice; Bengali is the closest supported neighbour. */
const GTTS_LANG = { hi: 'hi', en: 'en', as: 'bn', bn: 'bn', ta: 'ta', te: 'te',
  mr: 'mr', gu: 'gu', pa: 'pa', ur: 'ur', kn: 'kn', ml: 'ml', es: 'es',
  fr: 'fr', ar: 'ar', de: 'de', pt: 'pt', ru: 'ru', ja: 'ja', ko: 'ko' };
/** Split into <=180-char chunks on sentence/word boundaries (endpoint cap). */
function ttsChunks(text, max = 180) {
  const chunks = []; let cur = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (cur && (cur.length + 1 + word.length) > max) { chunks.push(cur); cur = word; }
    else cur = cur ? `${cur} ${word}` : word;
    while (cur.length > max) { chunks.push(cur.slice(0, max)); cur = cur.slice(max); }
  }
  if (cur) chunks.push(cur);
  return chunks;
}
/** Free Hindi/regional voice, no key, no binary needed: Google Translate
 * TTS. This is the route that works on Render even when the service is
 * NOT running the Dockerfile (no espeak-ng binary — that is exactly why
 * voiceSource was 'none' on 24 Dec). Chunked, then joined with ffmpeg. */
async function googleTtsVoice(text, lang, dir, id) {
  const tl = GTTS_LANG[lang] || 'hi';
  const chunks = ttsChunks(text);
  if (!chunks.length) throw new Error('gtts_no_text');
  const parts = [];
  for (let i = 0; i < chunks.length; i++) {
    const url = 'https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob'
      + `&tl=${tl}&q=${encodeURIComponent(chunks[i])}`;
    const res = await fetchImpl(url, { headers: {
      'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36' },
      signal: AbortSignal.timeout ? AbortSignal.timeout(30000) : undefined });
    if (!res.ok) throw new Error(`gtts_${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 500) throw new Error('gtts_empty_audio');
    const p = path.join(dir, `${id}-gtts-${i}.mp3`);
    fs.writeFileSync(p, buf); parts.push(p);
  }
  if (parts.length === 1) return parts[0];
  const list = path.join(dir, `${id}-gtts.txt`);
  fs.writeFileSync(list, parts.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'));
  const dest = path.join(dir, `${id}-voice-gtts.wav`);
  await run('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', list,
    '-ar', '44100', '-ac', '1', dest], 60000);
  if (!fs.existsSync(dest) || fs.statSync(dest).size < 1000) throw new Error('gtts_join_failed');
  return dest;
}
/** ffmpeg's built-in flite synth — last resort, needs no binary/key.
 * English voice, so Roman-script lines only; Devanagari is skipped. */
async function fliteVoice(text, dir, id) {
  const ascii = text.replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim();
  if (ascii.replace(/[^a-zA-Z]/g, '').length < 10) throw new Error('flite_no_ascii_text');
  const safe = ascii.replace(/\\/g, ' ').replace(/'/g, ' ').replace(/:/g, ',');
  const dest = path.join(dir, `${id}-voice-flite.wav`);
  await run('ffmpeg', ['-y', '-f', 'lavfi',
    '-i', `flite=text='${safe}':voice=slt`, '-ar', '44100', dest], 60000);
  if (!fs.existsSync(dest) || fs.statSync(dest).size < 1000) throw new Error('flite_empty');
  return dest;
}
/** Voiceover, human-first chain (owner rule 26 Dec 2026 — robotic
 * Google awaaz ab sirf fallback hai):
 * Premium + ElevenLabs key -> ElevenLabs human voice;
 * warna GOD khud mood/channel se neural voice choose karke
 * Microsoft Edge human-like voice (Swara/Madhur Hindi, 20+ language);
 * phir ElevenLabs key ho toh; phir Google TTS; espeak; flite.
 * Returns {path, source, profile} or {path:null, source:'none', error}. */
async function makeVoice(lines, opts, dir, id) {
  const text = voiceEngine.humanSpeechText(lines) || speakableText(lines);
  const lang = /^[a-z]{2}$/.test(opts.language || '') ? opts.language : 'hi';
  const errors = [];
  const profile = voiceEngine.chooseVoice({ language: lang,
    niche: opts.niche, topic: opts.topic, title: opts.title, lines,
    voiceSeed: opts.voiceSeed || opts.email || opts.channelName,
    voiceGender: opts.voiceGender, voiceMood: opts.voiceMood });
  const tryEleven = async () => {
    const dest = path.join(dir, `${id}-voice.mp3`);
    await elevenLabsVoice(text, opts.elevenLabsKey, opts.elevenVoiceId,
      dest, opts.qualityTier === 'premium');
    return { path: dest, source: 'elevenlabs',
      profile: { ...profile, engine: 'elevenlabs',
        voice: opts.elevenVoiceId || 'elevenlabs_default' } };
  };
  if (opts.elevenLabsKey && opts.qualityTier === 'premium') {
    try { return await tryEleven(); }
    catch (e) { errors.push(`elevenlabs:${e.message}`); }
  }
  // Human neural voice: pehle chosen awaaz, fail ho toh dusri awaaz.
  for (const v of [profile.voice, profile.alternate]) {
    try {
      const dest = path.join(dir, `${id}-voice-neural.mp3`);
      await voiceEngine.edgeVoice(text, { ...profile, voice: v }, dest);
      return { path: dest, source: 'edge_neural',
        profile: { ...profile, voice: v } };
    } catch (e) { errors.push(`edge_neural_${v}:${e.message}`); }
  }
  if (opts.elevenLabsKey) {
    try { return await tryEleven(); }
    catch (e) { errors.push(`elevenlabs:${e.message}`); }
  }
  try {
    const dest = await googleTtsVoice(text, lang, dir, id);
    return { path: dest, source: 'google_tts', profile };
  } catch (e) { errors.push(`google_tts:${e.message}`); }
  for (const v of [...new Set([lang, 'en'])]) {
    try {
      const dest = path.join(dir, `${id}-voice.wav`);
      await run('espeak-ng', ['-v', v, '-s', '150', '-p', '45', '-a', '180', '-w', dest, text], 60000);
      if (fs.existsSync(dest) && fs.statSync(dest).size > 1000) return { path: dest, source: 'espeak' };
      errors.push(`espeak_${v}:empty`);
    } catch (e) { errors.push(`espeak_${v}:${e.message}`); }
  }
  try {
    const dest = await fliteVoice(text, dir, id);
    return { path: dest, source: 'flite' };
  } catch (e) { errors.push(`flite:${e.message}`); }
  return { path: null, source: 'none', error: errors.join(' | ').slice(0, 500) };
}

/** Free-licensed music only. Licence allowlist is enforced on EVERY
 * result (not just trusted from the query): CC0, Public Domain, CC BY
 * and CC BY-SA only — NC/ND tracks are rejected even if an API returns
 * them, because GOD AI videos may be monetised and edited. Sources, in
 * order: Openverse audio (several mood queries) -> Wikimedia Commons
 * audio search -> Wikimedia Commons music category (keeps working when
 * Commons search is "too busy" / Openverse anonymous is throttled, both
 * seen live). Credit + licence + source page are returned for the
 * description. YouTube Audio Library is deliberately NOT downloaded:
 * it has no API, is manual-download only, and its licence covers the
 * downloader's own channel, so automating it for other users would
 * break its terms. Last fallback is an original generated chord pad. */
function allowedMusicLicense(raw) {
  const s = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
  if (!s || /\bnc\b|-nc|noncommercial|non-commercial|\bnd\b|-nd|no derivatives|sampling/.test(s)) return null;
  if (/^(cc0|cc-zero)(\s|$|-)/.test(s) || s === 'cc0') return 'CC0';
  if (/^(pdm|public domain|pd)(\s|$|-)/.test(s)) return 'Public Domain';
  const m = s.match(/^(?:cc\s*)?by(-sa)?(?:\s|-)?(\d\.\d)?$/);
  if (m) return `CC BY${m[1] ? '-SA' : ''}${m[2] ? ' ' + m[2] : ''}`;
  return null;
}
const MUSIC_MOODS = [
  [/comedy|funny|relatable|skit|hasi/, ['upbeat instrumental background', 'happy ukulele instrumental', 'playful instrumental music']],
  [/heartwarm|kind|emotional|inspir|story|kahani/, ['calm piano instrumental', 'emotional piano background', 'gentle ambient instrumental']],
  [/satisfy|process|craft|paint|pottery/, ['lofi instrumental background', 'relaxing ambient instrumental', 'calm instrumental music']],
  [/drama|cliffhanger|mini/, ['cinematic instrumental background', 'dramatic piano instrumental', 'emotional cinematic music']],
  [/fact|tech|trend|hack|diy|tips/, ['electronic instrumental background', 'upbeat corporate instrumental', 'modern instrumental music']],
];
/** Mood queries from explicit option/topic/title, then safe generics. */
function musicQueries(opts = {}) {
  const explicit = [...(opts.musicQueries || []), opts.musicQuery].filter(Boolean)
    .map((q) => String(q).trim().toLowerCase()).filter(Boolean);
  const hay = `${opts.topic || ''} ${opts.title || ''}`.toLowerCase();
  const mood = (MUSIC_MOODS.find(([re]) => re.test(hay)) || [null, []])[1];
  return [...new Set([...explicit, ...mood,
    'instrumental background music', 'calm instrumental', 'ambient instrumental'])].slice(0, opts.qualityTier === 'premium' ? 8 : 5);
}
const badMusicTitle = (title) =>
  /speech|lecture|podcast|interview|spoken|sermon|anthem|national anthem|choir|sung by|vocals?\b|karaoke|ringtone|sound effect/i
    .test(title || '');
const musicRank = (c) => (c.license === 'CC0' || c.license === 'Public Domain' ? 0 : 1) +
  (/\.mp3($|\?)/i.test(c.url) ? 0 : 0.5) -
  (/instrumental|piano|ambient|lofi|melody|background|beat|theme|music/i.test(c.title || '') ? 0.7 : 0);

async function openverseMusicCandidates(query) {
  const url = 'https://api.openverse.org/v1/audio/?page_size=20' +
    '&license=cc0,pdm,by,by-sa&filter_dead=false&mature=false' +
    `&q=${encodeURIComponent(query)}`;
  const data = await fetchJson(url);
  return (data.results || []).map((r) => {
    const license = allowedMusicLicense(r.license);
    const durationMs = Number(r.duration || 0);
    if (!r.url || !license || r.mature === true || badMusicTitle(r.title)) return null;
    if (durationMs && (durationMs < 10000 || durationMs > 900000)) return null;
    if (!/mp3|ogg|wav|flac|m4a/i.test(`${r.filetype || ''} ${r.url}`)) return null;
    return { url: r.url, source: 'openverse', title: r.title || null,
      credit: r.creator || null, license,
      licenseUrl: r.license_url || null,
      sourcePage: r.foreign_landing_url || null, query };
  }).filter(Boolean).sort((a, b) => musicRank(a) - musicRank(b));
}

function wikiMusicCandidate(page, query) {
  const info = page.imageinfo && page.imageinfo[0];
  if (!info || !info.url || !(info.mime || '').startsWith('audio/')) return null;
  if (info.size && (info.size < 20000 || info.size > 25 * 1024 * 1024)) return null;
  const meta = info.extmetadata || {};
  const license = allowedMusicLicense(meta.LicenseShortName?.value);
  const title = String(page.title || '').replace(/^File:/, '').replace(/\.[a-z0-9]+$/i, '');
  if (!license || badMusicTitle(title)) return null;
  return { url: info.url, source: 'wikimedia', title,
    credit: stripHtml(meta.Artist?.value) || null, license,
    licenseUrl: meta.LicenseUrl?.value || null,
    sourcePage: info.descriptionurl || null, query: query || null };
}
async function wikimediaMusicSearch(query) {
  const url = 'https://commons.wikimedia.org/w/api.php?action=query&format=json' +
    '&generator=search&gsrnamespace=6&gsrlimit=20' +
    `&gsrsearch=${encodeURIComponent(`filetype:audio ${query}`)}` +
    '&prop=imageinfo&iiprop=url|mime|size|extmetadata';
  const data = await fetchJson(url);
  return Object.values(data?.query?.pages || {})
    .map((page) => wikiMusicCandidate(page, query)).filter(Boolean)
    .sort((a, b) => musicRank(a) - musicRank(b));
}
/** Category route: works when Commons search is busy. Vary the start
 * letter by seed so the same track is not reused every day. */
async function wikimediaMusicCategory(seedText) {
  const letter = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[
    Math.abs([...String(seedText || 'music')].reduce((a, c) => a + c.charCodeAt(0), 0)) % 26];
  const out = [];
  for (const cat of ['Audio files of music', 'Background music']) {
    try {
      const url = 'https://commons.wikimedia.org/w/api.php?action=query&format=json' +
        '&generator=categorymembers&gcmtype=file&gcmlimit=50' +
        `&gcmtitle=${encodeURIComponent(`Category:${cat}`)}` +
        `&gcmstartsortkeyprefix=${letter}` +
        '&prop=imageinfo&iiprop=url|mime|size|extmetadata';
      const data = await fetchJson(url);
      out.push(...Object.values(data?.query?.pages || {})
        .map((page) => wikiMusicCandidate(page, `category:${cat}`)).filter(Boolean));
      if (out.length >= 6) break;
    } catch { /* next category */ }
  }
  return out.sort((a, b) => musicRank(a) - musicRank(b));
}
/** Download + verify it is really audio (never an HTML error page). */
async function downloadMusic(candidate, dest) {
  const res = await fetchImpl(candidate.url, { headers: UA,
    signal: AbortSignal.timeout ? AbortSignal.timeout(30000) : undefined });
  if (!res.ok) throw new Error(`music_download_${res.status}`);
  const declared = Number(res.headers?.get?.('content-length') || 0);
  if (declared > 25 * 1024 * 1024) throw new Error('music_too_large');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 20000 || buf.length > 25 * 1024 * 1024) throw new Error('music_bad_size');
  const head = buf.subarray(0, 12);
  const isAudio = head.subarray(0, 3).toString() === 'ID3' ||
    (head[0] === 0xff && (head[1] & 0xe0) === 0xe0) || // mp3 frame sync
    head.subarray(0, 4).toString() === 'OggS' ||
    head.subarray(0, 4).toString() === 'RIFF' ||
    head.subarray(0, 4).toString() === 'fLaC' ||
    head.subarray(4, 8).toString() === 'ftyp';
  if (!isAudio) throw new Error('music_not_real_audio');
  fs.writeFileSync(dest, buf);
  return dest;
}
async function freeMusic(dir, id, opts = {}) {
  const queries = musicQueries(opts);
  const candidates = [];
  const seen = new Set();
  const add = (list) => { for (const c of list || []) {
    if (c.url && !seen.has(c.url)) { seen.add(c.url); candidates.push(c); } } };
  const reasons = [];
  for (const q of queries.slice(0, opts.qualityTier === 'premium' ? PLANS.premium.musicQueries : PLANS.free.musicQueries)) {
    try { add(await openverseMusicCandidates(q)); if (candidates.length >= 4) break; }
    catch (e) { reasons.push(`openverse_${e.message}`); if (/429/.test(e.message)) break; }
  }
  if (candidates.length < 4) {
    for (const q of queries.slice(0, 2)) {
      try { add(await wikimediaMusicSearch(q)); if (candidates.length >= 6) break; }
      catch (e) { reasons.push(`wikimedia_${e.message}`); break; }
    }
  }
  if (candidates.length < 4) {
    try { add(await wikimediaMusicCategory(`${opts.title || ''}|${queries[0]}`)); }
    catch (e) { reasons.push(`wikimedia_category_${e.message}`); }
  }
  for (const c of candidates.slice(0, 8)) {
    try {
      const dest = path.join(dir, `${id}-music.bin`);
      await downloadMusic(c, dest);
      return { path: dest, source: c.source, title: c.title || null,
        credit: c.credit || null, license: c.license,
        licenseUrl: c.licenseUrl || null, sourcePage: c.sourcePage || null,
        query: c.query || null };
    } catch (e) { reasons.push(String(e.message || e).slice(0, 80)); }
  }
  return { path: null, source: 'generated_original',
    fallbackReason: reasons.join(';').slice(0, 200) || 'no_free_music_candidate' };
}
/** Auto thumbnail: real frame from the rendered video + big hook text,
 * 1280x720 JPG. Best effort: failure returns null, upload still goes. */
async function makeThumbnail(videoPath, dir, id, text, premium = false) {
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
      '-q:v', premium ? '2' : '3', dest], 60000);
    if (fs.existsSync(dest) && fs.statSync(dest).size > 5000) {
      return { fileName: `${id}-thumb.jpg`, filePath: dest, bytes: fs.statSync(dest).size };
    }
  } catch { /* thumbnail optional */ }
  return null;
}
/** Probe media duration (seconds) or null — used to fit voice to length. */
function probeDuration(file) {
  return new Promise((resolve) => {
    const child = spawn('ffprobe', ['-v', 'error', '-show_entries', 'format=duration',
      '-of', 'csv=p=0', file], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('error', () => resolve(null));
    child.on('close', () => { const n = Number(out.trim()); resolve(n > 0 ? n : null); });
  });
}

const EDIT_FPS = 25; // 25fps: smooth Shorts, ~17% less CPU than 30 on free tier
/** Free-tier-safe encode profile. Long videos (>60s, e.g. the 150s
 * every-4-days premake) timed out at 720x1280/25fps/veryfast on
 * 25 Dec 2026 (ffmpeg_timeout, all attempts). Long = 540 wide,
 * 20fps, ultrafast; Shorts keep full quality. `light` forces the
 * lightest profile for the timeout fallback. */
function renderProfile(seconds, width, height, light = false, qualityTier = 'normal') {
  const plan = qualityTier === 'premium' ? PLANS.premium : PLANS.free;
  const long = light || seconds > 60;
  if (!long) return { width, height, fps: plan.fps, preset: plan.preset,
    crf: plan.crf, audioBitrate: plan.audioBitrate, qualityTier: plan.qualityTier,
    maxScenes: plan.maxScenes, timeoutMs: qualityTier === 'premium' ? 14*60*1000 : 10*60*1000 };
  // Long video: Premium phir bhi Normal se bada/saaf (720/CRF20 vs 540/CRF26).
  const targetW = light ? 540 : plan.longWidth;
  const scale = Math.min(1, targetW / Math.max(1, width));
  const even = (n) => Math.max(2, Math.round(n / 2) * 2);
  return { width: even(width * scale), height: even(height * scale),
    fps: light ? 20 : plan.longFps, preset: light ? 'ultrafast' : plan.longPreset,
    crf: light ? 28 : plan.longCrf, audioBitrate: plan.audioBitrate,
    qualityTier: plan.qualityTier,
    maxScenes: light ? 1 : 2, timeoutMs: 12*60*1000 };
}
const hashSeed = (t) => Math.abs([...String(t || '')]
  .reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7));
/** Scene timing: N scenes joined by short xfade transitions, total = seconds. */
function scenePlan(seconds, count, qualityTier = 'normal', maxOverride) {
  const plan = qualityTier === 'premium' ? PLANS.premium : PLANS.free;
  const cap = Number(maxOverride) > 0 ? Number(maxOverride) : plan.maxScenes;
  const n = Math.max(1, Math.min(cap, count || 1));
  const transition = n > 1 ? plan.transitionSeconds : 0;
  const sceneSeconds = (seconds + (n - 1) * transition) / n;
  return { count: n, transition, sceneSeconds,
    starts: Array.from({ length: n }, (_, i) => i * (sceneSeconds - transition)) };
}
/** Caption chunks synced to the VOICE, not the video length
 * (25 Dec fix: captions were spread evenly over fixed 35-150s while
 * voice was ~20s, so subtitles ran ahead/behind the voice).
 * Each line gets time proportional to its spoken weight (words +
 * sentence pause, matching speakableText's " ... " joins); chunks
 * inside a line split that line's exact span. Chunks are sequential,
 * never overlap, one line at a time, and the last chunk ends exactly
 * at voiceSeconds. `seconds` here MUST be the measured voice
 * duration (or estimated voice seconds when no voice file). */
function captionChunks(lines, seconds, opts = {}) {
  const maxWords = opts.maxWords || 4;
  const maxChars = opts.maxChars || 24;
  const total = Math.max(1, Number(seconds) || 1);
  const clean = (lines || []).map((l) => String(l || '').trim()).filter(Boolean);
  if (!clean.length) return [];
  const weight = (l) => l.split(/\s+/).filter(Boolean).length + 0.8; // + pause
  const totalWeight = clean.reduce((a, l) => a + weight(l), 0) || 1;
  const chunks = [];
  let lineStart = 0;
  clean.forEach((line, li) => {
    const lineDur = li === clean.length - 1
      ? total - lineStart : total * (weight(line) / totalWeight);
    const words = line.split(/\s+/).filter(Boolean);
    const groups = []; let cur = [];
    for (const w of words) {
      if (cur.length && (cur.join(' ').length + w.length > maxChars || cur.length >= maxWords)) {
        groups.push(cur.join(' ')); cur = [w];
      } else cur.push(w);
    }
    if (cur.length) groups.push(cur.join(' '));
    const gWeight = groups.map((g) => g.split(/\s+/).length);
    const gTotal = gWeight.reduce((a, n) => a + n, 0) || 1;
    let at = lineStart;
    groups.forEach((g, gi) => {
      const dur = gi === groups.length - 1
        ? (lineStart + lineDur) - at : lineDur * (gWeight[gi] / gTotal);
      chunks.push({ text: g, start: at, end: Math.min(total, at + dur), line: li });
      at += dur;
    });
    lineStart += lineDur;
  });
  return chunks.slice(0, opts.maxChunks || 60);
}
/** Effective video length from measured voice: voice + 2.4s outro
 * (end CTA). Short voice => video trimmed, no silent tail. Long
 * voice => video extends (up to cap) instead of squeezing voice. */
function fitSeconds(requested, voiceDur, maxSeconds) {
  const req = Math.max(5, Math.min(maxSeconds, Number(requested) || 45));
  if (!voiceDur || !(voiceDur > 0)) return req;
  return Math.max(8, Math.min(maxSeconds, voiceDur + 2.4));
}

/**
 * Render one vertical MP4, edited like a real Short, free-server safe:
 * up to 3 DIFFERENT real stock backgrounds with cuts + xfade transitions
 * (fade/slide/wipe/circle), zoom-in / zoom-out / pan moves on every
 * scene, colour grade + sharpen + vignette, popping hook text, chunked
 * animated captions, progress bar, end CTA, voice compression and music
 * that ducks under the voice (sidechain) + soft whoosh at each cut.
 * 720x1280 @25fps, x264 veryfast, capped downloads. If the multi-scene
 * encode ever fails it retries single-scene, then the honest gradient —
 * a post never stops because an effect failed.
 * opts: {seconds, title, scriptLines, stockQuery, stockQueries, stockUrl,
 *        stockUrls, maxScenes, hook, cta, audioPath, width, height,
 *        elevenLabsKey, elevenVoiceId, language, stockKeys:{pexels,pixabay}}
 * Returns {filePath, fileName, seconds, source, background:{...,scenes[]},
 *          editing:{scenes,transitions,fps,...}, credit, license,
 *          sourcePage, voiceSource, music, thumbnail, bytes}
 */
async function renderVideo(opts = {}) {
  const qualityTier = opts.qualityTier === 'premium' ? 'premium' : 'normal';
  const plan = qualityTier === 'premium' ? PLANS.premium : PLANS.free;
  opts = { ...opts, qualityTier };
  let seconds = Math.max(5, Math.min(config.render.maxSeconds, Number(opts.seconds) || 45));
  const requestedSeconds = seconds;
  let profile = renderProfile(seconds, opts.width || plan.width,
    opts.height || plan.height, false, qualityTier);
  let W = profile.width; let H = profile.height; let FPS = profile.fps;
  const dir = mediaDir();
  // COPY-FIRST (owner rule 26 Dec): purani renders pehle private
  // Telegram channel me copy + verify hoti hain, tabhi server se
  // delete hoti hain — bina copy ke kuch delete nahi, kisi ka data
  // nahi udta, aur disk khali hone se website nonstop chalta hai.
  // Transfer fail ho toh file server par hi rehti hai, agle sweep me
  // dobara try hoga. Sweep render ko kabhi block/fail nahi karta.
  try {
    await storage.transferDirectory(dir,
      { olderThanMs: 36 * 3600 * 1000, maxFiles: 10,
        caption: 'GOD AI old render transfer (copy-first)' });
  } catch { /* sweep best-effort; source files kept on any failure */ }
  const id = randomUUID();
  const out = path.join(dir, `${id}.mp4`);
  const lines = (opts.scriptLines && opts.scriptLines.length ? opts.scriptLines : [opts.title || 'GOD AI'])
    .slice(0, 20);
  const queries = stockQueries(opts);
  const seed = hashSeed(`${opts.title || ''}|${opts.hook || ''}|${queries[0] || ''}`);
  let maxScenes = Math.max(1, Math.min(profile.maxScenes,
    Number(opts.maxScenes) || (qualityTier === 'premium'
      ? (seconds >= 24 ? 4 : seconds >= 14 ? 3 : seconds >= 10 ? 2 : 1)
      : (seconds >= 20 ? 3 : seconds >= 12 ? 2 : 1))));

  const voice = (opts.audioPath && fs.existsSync(opts.audioPath))
    ? { path: opts.audioPath, source: 'provided' }
    : await makeVoice(lines, opts, dir, id);
  const hasVoice = !!(voice && voice.path);
  const voiceDur = hasVoice ? await probeDuration(voice.path) : null;
  // Trim/pad video to the actual voice (+outro): never a long silent
  // tail after voice ends, never squeeze a long voice into a short slot.
  seconds = fitSeconds(requestedSeconds, voiceDur, config.render.maxSeconds);
  profile = renderProfile(seconds, opts.width || plan.width,
    opts.height || plan.height, false, qualityTier);
  W = profile.width; H = profile.height; FPS = profile.fps;
  maxScenes = Math.max(1, Math.min(profile.maxScenes, maxScenes));
  const providedUrlsEarly = opts.stockUrls || (opts.stockUrl ? [opts.stockUrl] : null);
  const explicit3d = opts.style3d === true || ['3d','style3d','3d_style','film3d'].includes(String(opts.backgroundStyle || '').toLowerCase());
  const emotionalPlan = (!providedUrlsEarly && !explicit3d && opts.backgroundStyle !== 'stock' &&
    emotional.isEmotionalStory({ topic: opts.topic, title: opts.title,
      lines, backgroundStyle: opts.backgroundStyle,
      emotionalStory: opts.emotionalStory }))
    ? emotional.planEmotionalStory({ topic: opts.topic,
        title: opts.title, lines })
    : null;
  // 3D Style Engine: Premium par default (emotional story apna mode
  // rakhta hai), Normal par backgroundStyle='3d' / opts.style3d se.
  // Story se top-3 style suggest hote hain, best auto-use hota hai,
  // har script line scene ban kar camera/light/weather adapt karti hai.
  const want3d = !providedUrlsEarly && opts.backgroundStyle !== 'stock' &&
    !emotionalPlan &&
    (explicit3d || qualityTier === 'premium');
  const style3dPlan = want3d ? style3d.planStyle3d({ topic: opts.topic,
    title: opts.title, lines, styleId: opts.style3dId }) : null;
  const music = await freeMusic(dir, id, emotionalPlan
    ? { ...opts, musicQueries: [...(opts.musicQueries || []),
        'emotional piano instrumental', 'calm piano instrumental',
        'gentle ambient instrumental'] }
    : opts);
  const font = fontPath();
  // Subtitles follow voice timing; without voice, estimate from words.
  const captionSeconds = voiceDur || Math.max(5, seconds - 2.4);
  // PRO EDITOR recipe: topic/mood se grade, transitions, caption
  // style, hook time, pacing, SFX/music volume khud chunta hai.
  const edit = editor.editPlan({ topic: opts.topic, title: opts.title,
    lines, seconds, qualityTier, seed: opts.title || queries[0] });
  const chunks = captionChunks(lines, captionSeconds,
    { maxWords: edit.caption.maxWords, maxChars: edit.caption.maxChars,
      maxChunks: qualityTier === 'premium' ? 90 : 60 });

  const textFilters = (plan) => {
    if (!font) return '';
    const f2 = (n) => n.toFixed(2);
    let fx = '';
    const hookText = opts.hook || lines[0] || '';
    // Fit text to screen width (approx 0.58em per char) — never cut off.
    const fitFont = (text, maxSize) => Math.max(22, Math.min(maxSize,
      Math.floor(W * 0.92 / Math.max(1, String(text).length * 0.58))));
    if (hookText) {
      const words = String(hookText).split(/\s+/).filter(Boolean);
      const hookLines = []; let cur = '';
      for (const w of words) {
        if (cur && (cur + ' ' + w).length > 19) { hookLines.push(cur); cur = w; }
        else cur = cur ? cur + ' ' + w : w;
      }
      if (cur) hookLines.push(cur);
      hookLines.slice(0, 2).forEach((line, i) => {
        fx += `,drawtext=fontfile=${font}:text='${escText(line)}':fontcolor=yellow` +
          `:fontsize=${fitFont(line, Math.round(W / 10.5))}:borderw=5:bordercolor=black@0.9` +
          `:box=1:boxcolor=black@0.50:boxborderw=14:x=(w-text_w)/2` +
          `:y='h*0.085+${i * Math.round(W / 9)}+16*exp(-5*t)*sin(16*t)'` +
          `:alpha='if(lt(t,0.25),t/0.25,if(gt(t,${(edit.hookSeconds - 0.4).toFixed(2)}),max(0,(${edit.hookSeconds.toFixed(2)}-t)/0.4),1))'` +
          `:enable='between(t,0,${edit.hookSeconds.toFixed(2)})'`;
      });
    }
    for (const c of chunks) {
      fx += `,drawtext=fontfile=${font}:text='${escText(c.text)}':fontcolor=${edit.caption.color}` +
        `:fontsize=${Math.max(24, Math.min(Math.round(W / 13.5), Math.floor(W * 0.92 / Math.max(1, c.text.length * 0.58))))}:borderw=4:bordercolor=black@0.85` +
        `:box=1:boxcolor=${edit.caption.box}:boxborderw=${qualityTier === 'premium' ? 16 : 12}:x=(w-text_w)/2` +
        `:y='h*0.70+30*exp(-7*max(0,t-${f2(c.start)}))'` +
        `:alpha='if(lt(t-${f2(c.start)},0.20),max(0,(t-${f2(c.start)})/0.20),` +
        `if(gt(t-${f2(c.end - 0.15)},0),max(0,(${f2(c.end)}-t)/0.15),1))'` +
        `:enable='between(t,${f2(c.start)},${f2(c.end)})'`;
    }
    const cta = opts.cta || (seconds >= 15
      ? (opts.language === 'en' ? 'Follow for more!' : 'Follow karo, kal phir milenge!') : null);
    if (cta) {
      const cs = Math.max(0, seconds - 2.4);
      fx += `,drawtext=fontfile=${font}:text='${escText(cta)}':fontcolor=black` +
        `:fontsize=${Math.round(W / 17)}:box=1:boxcolor=yellow@0.95:boxborderw=14` +
        `:x=(w-text_w)/2:y='h*0.56+24*exp(-6*max(0,t-${f2(cs)}))'` +
        `:alpha='if(lt(t-${f2(cs)},0.25),max(0,(t-${f2(cs)})/0.25),1)'` +
        `:enable='between(t,${f2(cs)},${f2(seconds)})'`;
    }
    if (plan.count > 1) {
      plan.starts.forEach((st, i) => {
        fx += `,drawtext=fontfile=${font}:text='${i + 1}/${plan.count}'` +
          `:fontcolor=white@0.85:fontsize=${Math.round(W / 26)}:borderw=2` +
          `:bordercolor=black@0.6:x=w-text_w-22:y=24` +
          `:enable='between(t,${f2(st)},${f2(Math.min(seconds, st + (plan.durations ? plan.durations[i] : plan.sceneSeconds)))})'`;
      });
    }
    // Owner rule (26 Dec 2026): NO watermark for anyone — Normal ho ya
    // Premium, video par 'GOD AI' ya koi badge/logo nahi lagega.
    // Progress bar in 12 segments (drawbox size expressions are static).
    const segs = qualityTier === 'premium' ? 24 : 12;
    for (let i = 0; i < segs; i++) {
      fx += `,drawbox=x=${Math.floor(W * i / segs)}:y=in_h-9:w=${Math.ceil(W / segs)}:h=9` +
        `:color=${qualityTier === 'premium' ? '0xff2e88@0.95' : 'yellow@0.92'}:t=fill:enable='gte(t,${f2(seconds * i / segs)})'`;
    }
    return fx;
  };

  /** One scene's filter: move (zoom/pan) + trim to scene length. */
  const sceneFilter = (scene, i, plan) => {
    const D = plan.durations ? plan.durations[i] : plan.sceneSeconds;
    const frames = Math.max(2, Math.round(D * FPS));
    const variant = (seed + i) % 4;
    let move;
    if (scene.cartoon) {
      // Flat cartoon loop upscale: Normal 360->720, Pro 540->1080.
      move = `scale=${W}:${H}:flags=lanczos`;
    } else if (scene.gradient) {
      move = `scale=${W}:${H}`;
    } else if (scene.stock.isImage) {
      const iw = Math.round(W * 1.5 / 2) * 2; const ih = Math.round(H * 1.5 / 2) * 2;
      const zoomAmt = qualityTier === 'premium' ? 0.11 : 0.16;
      const z = [`min(1+${zoomAmt}*on/${frames},${1 + zoomAmt})`, `max(${1 + zoomAmt}-${zoomAmt}*on/${frames},1)`,
        String(1 + zoomAmt - 0.02), String(1 + zoomAmt - 0.02)][variant];
      const x = variant === 2 ? `(iw-iw/zoom)*on/${frames}`
        : variant === 3 ? `(iw-iw/zoom)*(1-on/${frames})` : 'iw/2-(iw/zoom/2)';
      const y = variant === 2 || variant === 3
        ? (variant === 2 ? `(ih-ih/zoom)*on/${frames}` : `(ih-ih/zoom)*(1-on/${frames})`)
        : 'ih/2-(ih/zoom/2)';
      move = `scale=${iw}:${ih}:force_original_aspect_ratio=increase,crop=${iw}:${ih},` +
        `zoompan=z='${z}':x='${x}':y='${y}':d=${frames}:s=${W}x${H}:fps=${FPS}`;
    } else {
      const sw = Math.round(W * 1.16 / 2) * 2; const sh = Math.round(H * 1.16 / 2) * 2;
      const p = `min(t/${D.toFixed(2)},1)`;
      const x = variant === 0 ? `(in_w-out_w)*${p}`
        : variant === 1 ? `(in_w-out_w)*(1-${p})`
        : variant === 3 ? `(in_w-out_w)*${p}` : '(in_w-out_w)/2';
      const y = variant === 2 ? `(in_h-out_h)*${p}`
        : variant === 3 ? `(in_h-out_h)*(1-${p})` : '(in_h-out_h)/2';
      move = `scale=${sw}:${sh}:force_original_aspect_ratio=increase,` +
        `crop=${W}:${H}:x='${x}':y='${y}'`;
    }
    return `[${i}:v]${move},trim=duration=${D.toFixed(3)},setpts=PTS-STARTPTS,` +
      `fps=${FPS},format=yuv420p[s${i}]`;
  };

  const TRANSITION_SETS = [edit.transitions]; // pro editor preset transitions
  const encodeScenes = async (scenes) => {
    const isEmotional = scenes.some((s) => s.cartoon && (s.cartoon.emotional || s.cartoon.style3d));
    let plan = scenePlan(seconds, scenes.length, qualityTier,
      isEmotional ? scenes.length : undefined);
    if (isEmotional && scenes.every((sc) => sc.cartoon && sc.cartoon.duration > 0)) {
      // Emotional beats follow the spoken script lines, not equal
      // slices: separation scene starts when separation line is spoken.
      const durations = scenes.map((sc) => sc.cartoon.duration);
      const starts = []; let at = 0;
      durations.forEach((d, i) => { starts.push(at); at += d - (i ? plan.transition : 0); });
      plan = { ...plan, durations, starts,
        sceneSeconds: Math.max(...durations) };
    }
    const transitions = TRANSITION_SETS[0]
      .slice(0, Math.max(0, scenes.length - 1));
    const inputArgs = [];
    scenes.forEach((scene, sceneIndex) => {
      const sceneDur = plan.durations ? plan.durations[sceneIndex] : plan.sceneSeconds;
      if (scene.cartoon) {
        inputArgs.push('-framerate', String(scene.cartoon.fps),
          '-stream_loop', '-1', '-t', sceneDur.toFixed(2),
          '-i', scene.cartoon.pattern);
      } else if (scene.gradient) {
        inputArgs.push('-f', 'lavfi', '-i',
          `gradients=s=${W}x${H}:c0=0x2a0a4a:c1=0xff2e88:c2=0xffb347:c3=0x12002b` +
          `:speed=0.03:d=${sceneDur.toFixed(2)}:r=${FPS}`);
      } else if (scene.stock.isImage) inputArgs.push('-i', scene.path);
      else inputArgs.push('-stream_loop', '-1', '-t', sceneDur.toFixed(2), '-i', scene.path);
    });
    const voiceIdx = scenes.length;
    const musicIdx = scenes.length + 1;
    const sfxIdx = scenes.length + 2;
    const cuts = plan.starts.slice(1);
    inputArgs.push(...(hasVoice ? ['-i', voice.path]
      : ['-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100']));
    inputArgs.push(...(music.path ? ['-stream_loop', '-1', '-i', music.path]
      : ['-f', 'lavfi', '-i',
        'aevalsrc=0.28*sin(2*PI*261.63*t)+0.20*sin(2*PI*329.63*t)' +
        '+0.20*sin(2*PI*392*t)+0.10*sin(2*PI*523.25*t):s=44100']));
    if (cuts.length) {
      const bursts = cuts.map((c) => `exp(-pow((t-${c.toFixed(2)})*5,2))`).join('+');
      inputArgs.push('-f', 'lavfi', '-i',
        `aevalsrc='0.10*(random(0)-0.5)*(${bursts})':s=44100`);
    }
    const parts = scenes.map((scene, i) => sceneFilter(scene, i, plan));
    let vLabel = 's0';
    transitions.forEach((tr, i) => {
      // xfade offset = current timeline length minus transition length.
      const offset = plan.durations
        ? plan.durations.slice(0, i + 1).reduce((a, d) => a + d, 0) -
          (i + 1) * plan.transition
        : (i + 1) * (plan.sceneSeconds - plan.transition);
      parts.push(`[${vLabel}][s${i + 1}]xfade=transition=${tr}` +
        `:duration=${plan.transition}:offset=${offset.toFixed(3)}[x${i}]`);
      vLabel = `x${i}`;
    });
    parts.push(`[${vLabel}]trim=duration=${seconds},setpts=PTS-STARTPTS,` +
      `${edit.grade},` +
      (edit.denoise ? `hqdn3d=2:1.5:3:2.25,` : '') +
      `unsharp=5:5:${edit.sharpen}:5:5:0,` +
      `vignette=angle=${edit.vignette},` +
      `fade=t=in:st=0:d=0.35,fade=t=out:st=${Math.max(0, seconds - 0.45).toFixed(2)}:d=0.45,` +
      `format=yuv420p${textFilters(plan)}[v]`);
    // Voice: fit to length, clean + compress; music ducks under voice.
    const tempo = voiceDur && voiceDur > seconds * 1.02
      ? Math.min(1.35, voiceDur / seconds) : 1;
    parts.push(`[${voiceIdx}:a]aresample=44100,` +
      `aformat=sample_fmts=fltp:channel_layouts=stereo,` +
      (tempo > 1 ? `atempo=${tempo.toFixed(3)},` : '') +
      `highpass=f=80,` +
      (qualityTier === 'premium'
        ? `afftdn=nf=-25,equalizer=f=120:t=q:w=1:g=-2,equalizer=f=3000:t=q:w=1:g=3,` +
          `equalizer=f=8000:t=q:w=1:g=2,` : '') +
      `acompressor=threshold=0.12:ratio=3:attack=5:release=140:makeup=1.6,` +
      `apad,atrim=0:${seconds},asplit=2[vmain][vside]`);
    parts.push(`[${musicIdx}:a]aresample=44100,` +
      `aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=0:${seconds},` +
      (qualityTier === 'premium'
        ? `extrastereo=m=1.4,equalizer=f=90:t=q:w=1:g=2,lowpass=f=12000[mus]`
        : `lowpass=f=8500[mus]`));
    parts.push(`[mus][vside]sidechaincompress=threshold=0.035:ratio=${edit.audio.duckRatio}:attack=25:` +
      `release=320,volume=${edit.audio.musicVolume},afade=t=in:st=0:d=0.8,` +
      `afade=t=out:st=${Math.max(0, seconds - 1.2).toFixed(2)}:d=1.2[duck]`);
    const mixIns = ['[vmain]', '[duck]'];
    if (cuts.length) {
      parts.push(`[${sfxIdx}:a]aresample=44100,highpass=f=350,lowpass=f=5200,` +
        `volume=${edit.audio.sfxVolume},atrim=0:${seconds}[sfx]`);
      mixIns.push('[sfx]');
    }
    parts.push(`${mixIns.join('')}amix=inputs=${mixIns.length}:duration=first:` +
      `dropout_transition=0:normalize=0,` +
      (qualityTier === 'premium' ? `loudnorm=I=-14:TP=-1.5:LRA=11,` : '') +
      `alimiter=limit=0.95[a]`);
    await run('ffmpeg', ['-y', ...inputArgs,
      '-filter_complex', parts.join(';'),
      '-map', '[v]', '-map', '[a]', '-t', String(seconds), '-r', String(FPS),
      '-c:v', 'libx264', '-preset', profile.preset, '-crf', String(profile.crf),
      '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-g', String(FPS * 2),
      '-c:a', 'aac', '-b:a', profile.audioBitrate || '128k', '-movflags', '+faststart', out], profile.timeoutMs);
    return { plan, transitions };
  };

  const finish = async (scenes, fallbackReason, editInfo) => {
    const bytes = fs.statSync(out).size;
    if (!bytes) throw new Error('render_produced_empty_file');
    const real = scenes.filter((s) => !s.gradient);
    const first = real[0] ? real[0].stock : null;
    const cartoonScene = scenes.find((s) => s.cartoon);
    const emotionalScene = scenes.find((s) => s.cartoon && s.cartoon.emotional);
    const style3dScene = scenes.find((s) => s.cartoon && s.cartoon.style3d);
    return { filePath: out, fileName: `${id}.mp4`, seconds,
      source: first ? first.source : 'code_animation',
      background: cartoonScene
        ? { source: first.source, isImage: false, query: queries[0] || null,
            theme: cartoonScene.cartoon.theme, pro: !!cartoonScene.cartoon.pro,
            emotional: !!emotionalScene,
            style3d: style3dScene ? { style: style3dScene.cartoon.style,
              label: style3dScene.cartoon.styleLabel,
              suggestions: style3dPlan ? style3dPlan.suggestions : [] } : null,
            motif: emotionalScene ? emotionalScene.cartoon.motif : null,
            beats: emotionalScene ? scenes.filter((x) => x.cartoon && x.cartoon.emotional)
              .map((x) => x.cartoon.beat) : null,
            credit: null, license: 'original_code_animation',
            sourcePage: null,
            scenes: scenes.filter((x) => x.cartoon).map((x) => ({
              source: x.stock.source, theme: x.cartoon.theme,
              pro: !!x.cartoon.pro, beat: x.cartoon.beat || null,
              mood: x.cartoon.mood || null, startsAt: x.cartoon.startsAt ?? null })) }
        : first
        ? { source: first.source, isImage: !!first.isImage, query: queries[0] || null,
            credit: first.credit || null, license: first.license || null,
            sourcePage: first.sourcePage || null,
            scenes: real.map((s) => ({ source: s.stock.source,
              isImage: !!s.stock.isImage, credit: s.stock.credit || null,
              license: s.stock.license || null,
              sourcePage: s.stock.sourcePage || null })) }
        : { source: 'code_animation', isImage: false, query: queries[0] || null,
            scenes: [], fallbackReason: fallbackReason || 'no_stock_candidate' },
      editing: { scenes: real.length || 1, backgroundStyle: style3dScene ? (style3dScene.cartoon.pro ? '3d_style_pro' : '3d_style') : emotionalScene ? (emotionalScene.cartoon.pro ? 'emotional_pro' : 'emotional') : cartoonScene ? (cartoonScene.cartoon.pro ? 'cartoon_pro' : 'cartoon') : (first ? 'stock' : 'gradient'), cartoonTheme: cartoonScene ? cartoonScene.cartoon.theme : null, fps: FPS, width: W, height: H,
        preset: profile.preset, crf: profile.crf,
        qualityTier, audioBitrate: profile.audioBitrate || '128k',
        quality: { tier: qualityTier, resolution: `${W}x${H}`, fps: FPS,
          crf: profile.crf, preset: profile.preset,
          audioBitrate: profile.audioBitrate || '128k',
          loudnorm: qualityTier === 'premium',
          scriptGate: plan.scriptGate, videosPerDay: plan.videosPerDay },
        transitions: editInfo?.transitions || [],
        editor: { name: 'god_ai_pro_editor', preset: edit.preset,
          label: edit.label, tier: edit.tier,
          captionStyle: edit.caption.style,
          hookSeconds: edit.hookSeconds, pacing: edit.pacing,
          qcGate: 'before_upload' },
        moves: style3dScene ? '3d_camera_move_light_weather' : emotionalScene ? (emotionalScene.cartoon.pro ? 'emotional_story_light_zoom_particles' : 'emotional_story_character_expressions') : cartoonScene ? (cartoonScene.cartoon.pro ? 'cartoon_animation_light_zoom_particles' : 'flat_cartoon_animation') : 'zoom_in_out_pan', captions: `voice_synced_${edit.caption.style}`,
        requestedSeconds, voiceSeconds: voiceDur ? Number(voiceDur.toFixed(2)) : null,
        captionChunks: chunks.length,
        lastCaptionEnd: chunks.length ? Number(chunks[chunks.length - 1].end.toFixed(2)) : null,
        effects: qualityTier === 'premium'
          ? [...(emotionalScene ? ['emotional_story_5_beats', 'character_expressions', 'weather_and_palette_arc', 'emotional_light_zoom_particles'] : cartoonScene ? ['cartoon_pro_light_effects', 'cartoon_zoom', 'golden_particles', 'sparkles'] : []),
             `pro_editor_${edit.preset}`, 'denoise', 'sharpen', 'vignette',
             'fade_in_out', 'hook_pop_long', 'karaoke_captions_3word',
             'smooth_transitions_0.65s', 'slow_cinematic_zoom',
             'progress_bar_24', 'end_cta', 'loudnorm']
          : [...(emotionalScene ? ['emotional_story_5_beats', 'character_expressions', 'weather_and_palette_arc'] : cartoonScene ? ['flat_cartoon_animation'] : []),
             `pro_editor_${edit.preset}`, 'colour_grade', 'sharpen', 'vignette', 'fade_in_out',
             'hook_pop', 'progress_bar', 'end_cta'],
        audio: qualityTier === 'premium'
          ? 'sound_assistant_denoise_presence_eq_stereo_music_loudnorm'
          : 'voice_compressed_music_ducking_whoosh_cuts',
        fallbackReason: editInfo?.fallbackReason || null },
      voiceSource: hasVoice ? voice.source : 'none',
      voiceProfile: voice?.profile || null,
      voiceError: hasVoice ? null : (voice?.error || 'voice_failed'),
      music: { source: music.source, title: music.title || null,
        credit: music.credit || null, license: music.license || null,
        licenseUrl: music.licenseUrl || null,
        sourcePage: music.sourcePage || null, query: music.query || null,
        fallbackReason: music.fallbackReason || null },
      thumbnail: await makeThumbnail(out, dir, id, opts.thumbnailText || opts.hook || lines[0], qualityTier === 'premium'),
      credit: first?.credit || null, license: first?.license || null,
      sourcePage: first?.sourcePage || null, bytes };
  };

  // Owner rule (26 Dec 2026): Normal = flat cartoon animation code se,
  // Premium = usi theme ka better animated version (light/zoom/
  // particles). Diye gaye stockUrls ya backgroundStyle='stock' par hi
  // real stock background chalega. Cartoon fail ho toh stock/gradient
  // fallback hai — post kabhi rukta nahi.
  const providedUrls = opts.stockUrls || (opts.stockUrl ? [opts.stockUrl] : null);
  const wantCartoon = !providedUrls && opts.backgroundStyle !== 'stock';
  // Emotional story mode: heartwarming/mini-drama aur strong emotional
  // script par poora video 5-beat code animation se banta hai —
  // character expressions, motif, mausam aur rang kahani ke saath
  // badalte hain. Fail ho toh neeche cartoon/stock fallback chalega.
  if (wantCartoon && emotionalPlan) {
    let generated = null;
    try {
      generated = await emotional.generateEmotionalScenes({ dir, id,
        plan: emotionalPlan, seed, pro: qualityTier === 'premium' });
      // Beat boundaries from voice-synced caption line starts.
      const lineStarts = [];
      for (const c of chunks) {
        if (lineStarts[c.line] === undefined) lineStarts[c.line] = c.start;
      }
      const boundaries = generated.scenes.map((_, i) => {
        if (i === 0) return 0;
        const lineIndex = Math.min(lines.length - 1,
          Math.floor(i * lines.length / generated.scenes.length));
        return Math.max(1.2 * i,
          Math.min(seconds - 1.2 * (generated.scenes.length - i),
            lineStarts[lineIndex] ?? (seconds * i / generated.scenes.length)));
      });
      generated.scenes.forEach((scene, i) => {
        const end = i + 1 < boundaries.length ? boundaries[i + 1] : seconds;
        scene.cartoon.duration = Math.max(1.2,
          end - boundaries[i] + (i + 1 < boundaries.length
            ? plan.transitionSeconds : 0));
        scene.cartoon.startsAt = Number(boundaries[i].toFixed(2));
      });
      const info = await encodeScenes(generated.scenes);
      const result = await finish(generated.scenes, null, info);
      fs.rmSync(generated.dir, { recursive: true, force: true });
      return result;
    } catch (err) {
      if (generated) fs.rmSync(generated.dir, { recursive: true, force: true });
      opts = { ...opts,
        emotionalError: String(err.message || err).slice(0, 160) };
    }
  }
  if (wantCartoon && style3dPlan) {
    let generated = null;
    try {
      generated = await style3d.generateStyle3dScenes({ dir, id,
        plan: style3dPlan, seed, pro: qualityTier === 'premium' });
      const lineStarts = [];
      for (const c of chunks) {
        if (lineStarts[c.line] === undefined) lineStarts[c.line] = c.start;
      }
      const boundaries = generated.scenes.map((_, i) => {
        if (i === 0) return 0;
        const lineIndex = Math.min(lines.length - 1,
          Math.floor(i * lines.length / generated.scenes.length));
        return Math.max(1.2 * i,
          Math.min(seconds - 1.2 * (generated.scenes.length - i),
            lineStarts[lineIndex] ?? (seconds * i / generated.scenes.length)));
      });
      generated.scenes.forEach((scene, i) => {
        const end = i + 1 < boundaries.length ? boundaries[i + 1] : seconds;
        scene.cartoon.duration = Math.max(1.2,
          end - boundaries[i] + (i + 1 < boundaries.length
            ? plan.transitionSeconds : 0));
        scene.cartoon.startsAt = Number(boundaries[i].toFixed(2));
      });
      const info = await encodeScenes(generated.scenes);
      const result = await finish(generated.scenes, null, info);
      fs.rmSync(generated.dir, { recursive: true, force: true });
      return result;
    } catch (err) {
      if (generated) fs.rmSync(generated.dir, { recursive: true, force: true });
      opts = { ...opts,
        style3dError: String(err.message || err).slice(0, 160) };
    }
  }
  if (wantCartoon) {
    try {
      const theme = cartoon.detectTheme(
        `${opts.title || ''} ${queries.join(' ')} ${lines.join(' ')}`);
      const loop = await cartoon.generateCartoonLoop({ dir, id, theme,
        seed, pro: qualityTier === 'premium' });
      const scenes = [{ cartoon: loop,
        stock: { source: qualityTier === 'premium'
            ? 'code_cartoon_animation_pro' : 'code_cartoon_animation',
          isImage: false, credit: null, license: 'original_code_animation',
          sourcePage: null },
        path: null }];
      try {
        const info = await encodeScenes(scenes);
        const result = await finish(scenes, null, info);
        fs.rmSync(loop.dir, { recursive: true, force: true });
        return result;
      } catch (err) {
        fs.rmSync(loop.dir, { recursive: true, force: true });
        throw err;
      }
    } catch (err) {
      // Cartoon route fail: neeche stock/gradient fallback chalega.
      opts = { ...opts, cartoonError: String(err.message || err).slice(0, 160) };
    }
  }
  let candidates = [];
  const provided = providedUrls;
  if (provided) {
    candidates = provided.map((url, i) => ({ url,
      source: opts.stockSource || 'provided',
      isImage: Array.isArray(opts.stockIsImage) ? !!opts.stockIsImage[i] : !!opts.stockIsImage,
      credit: null, license: null, sourcePage: null }));
  } else if (queries.length) {
    candidates = await findStockCandidates(queries, opts.stockKeys || {},
      `${opts.title || ''}|${queries[0]}`, qualityTier);
  }
  if (qualityTier === 'premium') {
    candidates = [...candidates].sort((a, b) =>
      ((b.height || 0) >= 1280 ? 1 : 0) - ((a.height || 0) >= 1280 ? 1 : 0));
  }
  // Spread picks (0,2,4,1,3...) so cuts show visibly different backgrounds.
  const order = candidates.map((_, i) => i)
    .sort((a, b) => (a % 2) - (b % 2) || a - b);
  const scenes = [];
  let lastError = candidates.length ? null : 'no_stock_candidate';
  for (const idx of order.slice(0, 8)) {
    if (scenes.length >= maxScenes) break;
    const stock = candidates[idx];
    const dest = path.join(dir, `${id}-src${scenes.length}.bin`);
    try {
      // Smaller caps per scene: 3 scenes must stay free-server friendly.
      await download(stock.url, dest, stock.isImage, stock.isImage ? 12 : 35);
      scenes.push({ stock, path: dest });
    } catch (err) {
      lastError = String(err.message || err).slice(0, 160);
      try { fs.unlinkSync(dest); } catch { /* ignore */ }
    }
  }
  const cleanup = () => scenes.forEach((s) => {
    try { fs.unlinkSync(s.path); } catch { /* ignore */ } });
  if (scenes.length) {
    try {
      const info = await encodeScenes(scenes);
      const result = await finish(scenes, null, info);
      cleanup();
      return result;
    } catch (err) {
      lastError = String(err.message || err).slice(0, 200);
      // Never repeat the same heavy encode scene-by-scene after a
      // timeout (that burned 10 min x scenes x job attempts on
      // 25 Dec). One LIGHT single-scene retry, then gradient light.
      profile = renderProfile(seconds, W, H, true, qualityTier);
      W = profile.width; H = profile.height; FPS = profile.fps;
      try {
        const info = await encodeScenes([scenes[0]]);
        const result = await finish([scenes[0]], null,
          { ...info, fallbackReason: `multi_scene_failed_light_retry:${lastError}` });
        cleanup();
        return result;
      } catch (e2) { lastError = String(e2.message || e2).slice(0, 200); }
      cleanup();
    }
  }
  // Honest last resort only: every free stock route really failed.
  const gradient = [{ gradient: true, stock: null, path: null }];
  if (seconds > 60) { profile = renderProfile(seconds, W, H, true, qualityTier);
    W = profile.width; H = profile.height; FPS = profile.fps; }
  const info = await encodeScenes(gradient);
  return finish(gradient, lastError, info);
}

/** Public URL for a rendered file (Instagram needs a reachable video_url). */
function publicMediaUrl(fileName) {
  return `${config.publicBaseUrl}/media/${encodeURIComponent(fileName)}`;
}

module.exports = { renderVideo, renderProfile, scenePlan, captionChunks, fitSeconds, probeDuration, freeMusic, musicQueries, allowedMusicLicense, openverseMusicCandidates, wikimediaMusicSearch, wikimediaMusicCategory, makeThumbnail, findStockClip, findStockCandidates, stockQueries, wikimediaMedia, openverseImage, makeVoice, speakableText, ttsChunks,
  ffmpegAvailable, mediaDir, publicMediaUrl, _setFetch };
