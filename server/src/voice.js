'use strict';
/**
 * GOD AI Human Voice Engine (owner rule 26 Dec 2026):
 * "voice model ko aur achha karna padega, human like nahi hua.
 *  Kuch aisa dalo jisse human jaisa sound kare, voice ke bohot saare
 *  model ElevenLabs jaisa hota hai, GOD AI khud decide karke laga dega."
 *
 * Pehle free voice = Google Translate TTS (robotic). Ab default free
 * voice = Microsoft Edge NEURAL voices (asli human-like, bina key,
 * bina paisa): Hindi Swara (female) / Madhur (male) + 20+ languages
 * me female+male pair. GOD khud decide karta hai:
 *  - niche/topic/script ka mood (bhakti, emotional, comedy, story,
 *    facts, horror, motivational, kids, news) -> speed + pitch
 *  - channel/user seed -> hamesha wahi awaaz us channel ki pehchan
 *    (alag user = alag awaaz, same user = same awaaz roz)
 * Chain: Premium+ElevenLabs key -> ElevenLabs; warna Edge Neural
 * (pehli pasand, dusri awaaz retry); phir ElevenLabs key ho toh;
 * phir Google TTS; phir espeak/flite (render.js me).
 * Sach: Edge neural awaaz human-like hai par asli insaan nahi;
 * service kabhi band ho toh chain khud neeche girti hai, video
 * bina voice kabhi nahi jata.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');

/* Har language: [female, male] neural voice (Microsoft Edge).
 * 'as' (Assamese) ka neural voice nahi hai — Bengali sabse paas hai,
 * bilkul Google wale fallback jaisa, aur result me sach likha jata hai. */
const VOICES = {
  hi: ['hi-IN-SwaraNeural', 'hi-IN-MadhurNeural'],
  en: ['en-IN-NeerjaNeural', 'en-IN-PrabhatNeural'],
  'en-us': ['en-US-AriaNeural', 'en-US-GuyNeural'],
  'en-gb': ['en-GB-SoniaNeural', 'en-GB-RyanNeural'],
  bn: ['bn-IN-TanishaaNeural', 'bn-IN-BashkarNeural'],
  as: ['bn-IN-TanishaaNeural', 'bn-IN-BashkarNeural'],
  ta: ['ta-IN-PallaviNeural', 'ta-IN-ValluvarNeural'],
  te: ['te-IN-ShrutiNeural', 'te-IN-MohanNeural'],
  mr: ['mr-IN-AarohiNeural', 'mr-IN-ManoharNeural'],
  gu: ['gu-IN-DhwaniNeural', 'gu-IN-NiranjanNeural'],
  kn: ['kn-IN-SapnaNeural', 'kn-IN-GaganNeural'],
  ml: ['ml-IN-SobhanaNeural', 'ml-IN-MidhunNeural'],
  ur: ['ur-IN-GulNeural', 'ur-IN-SalmanNeural'],
  es: ['es-ES-ElviraNeural', 'es-ES-AlvaroNeural'],
  fr: ['fr-FR-DeniseNeural', 'fr-FR-HenriNeural'],
  de: ['de-DE-KatjaNeural', 'de-DE-ConradNeural'],
  pt: ['pt-BR-FranciscaNeural', 'pt-BR-AntonioNeural'],
  ru: ['ru-RU-SvetlanaNeural', 'ru-RU-DmitryNeural'],
  ar: ['ar-EG-SalmaNeural', 'ar-EG-ShakirNeural'],
  ja: ['ja-JP-NanamiNeural', 'ja-JP-KeitaNeural'],
  ko: ['ko-KR-SunHiNeural', 'ko-KR-InJoonNeural'],
  it: ['it-IT-ElsaNeural', 'it-IT-DiegoNeural'],
  tr: ['tr-TR-EmelNeural', 'tr-TR-AhmetNeural'],
  id: ['id-ID-GadisNeural', 'id-ID-ArdiNeural'],
  nl: ['nl-NL-ColetteNeural', 'nl-NL-MaartenNeural'],
  pl: ['pl-PL-ZofiaNeural', 'pl-PL-MarekNeural'],
  vi: ['vi-VN-HoaiMyNeural', 'vi-VN-NamMinhNeural'],
  th: ['th-TH-PremwadeeNeural', 'th-TH-NiwatNeural'],
  fa: ['fa-IR-DilaraNeural', 'fa-IR-FaridNeural'],
};

/* Mood -> bolne ka andaaz. rate/pitch chhota badlav hi awaaz ko
 * "padhi hui" se "boli hui" banata hai. gender: mood ki pasand,
 * null = channel seed decide karega. */
const MOODS = {
  devotional:   { rate: '-8%',  pitch: '-2Hz', gender: null,
    label: 'Calm devotional narrator' },
  emotional:    { rate: '-10%', pitch: '+1Hz', gender: 'female',
    label: 'Soft emotional storyteller' },
  comedy:       { rate: '+8%',  pitch: '+4Hz', gender: null,
    label: 'Energetic funny voice' },
  story:        { rate: '-3%',  pitch: '+0Hz', gender: null,
    label: 'Warm story narrator' },
  facts:        { rate: '+2%',  pitch: '+0Hz', gender: null,
    label: 'Clear facts voice' },
  horror:       { rate: '-12%', pitch: '-6Hz', gender: 'male',
    label: 'Slow deep horror voice' },
  motivational: { rate: '+4%',  pitch: '-2Hz', gender: 'male',
    label: 'Strong motivational voice' },
  kids:         { rate: '+5%',  pitch: '+6Hz', gender: 'female',
    label: 'Bright kids voice' },
  news:         { rate: '+0%',  pitch: '+0Hz', gender: null,
    label: 'Neutral news voice' },
};

const MOOD_WORDS = [
  ['horror', /horror|bhoot|chudail|daraw|scary|ghost|haunted|रात.*डर|भूत|चुड़ैल/i],
  ['devotional', /bhakti|bhagwan|mandir|devotional|katha|aarti|mantra|shiv|krishna|ram |hanuman|ganesh|durga|mahakal|भगवान|मंदिर|भक्ति|कथा|शिव|कृष्ण|हनुमान/i],
  ['comedy', /comedy|funny|hasi|joke|meme|hasna|मज़ाक|मजाक|हंसी|हँसी|कॉमेडी/i],
  ['kids', /kids|bachchon|bacchon|children|बच्चों|बच्चे/i],
  ['motivational', /motivat|success|safalta|mehnat|haar mat|प्रेरणा|सफलता|मेहनत/i],
  ['emotional', /emotional|dil |aansu|judai|maa |mother|pyaar|mohabbat|दिल|आँसू|माँ|प्यार|जुदाई/i],
  ['facts', /fact|gyan|jaankari|jankari|quiz|exam|तथ्य|जानकारी/i],
  ['news', /news|khabar|samachar|खबर|समाचार/i],
  ['story', /kahani|story|kissa|कहानी|किस्सा/i],
];

function hashSeed(s) {
  let h = 2166136261;
  for (const ch of String(s || 'god-ai')) {
    h ^= ch.codePointAt(0); h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Mood decide: niche sabse pehle, phir topic/title, phir script. */
function detectMood({ niche, topic, title, lines } = {}) {
  for (const text of [niche, topic, title, (lines || []).join(' ')]) {
    if (!text) continue;
    for (const [mood, re] of MOOD_WORDS) if (re.test(String(text))) return mood;
  }
  return 'story';
}

/**
 * GOD khud voice choose karta hai. seed = email/channel naam:
 * same channel ko roz wahi awaaz (pehchan), alag channel ko alag.
 * opts.voiceGender ('female'/'male') user ne chuna ho toh wahi.
 */
function chooseVoice(opts = {}) {
  const langRaw = String(opts.language || 'hi').toLowerCase();
  const lang = VOICES[langRaw] ? langRaw
    : VOICES[langRaw.slice(0, 2)] ? langRaw.slice(0, 2) : 'hi';
  const mood = MOODS[opts.voiceMood] ? opts.voiceMood : detectMood(opts);
  const style = MOODS[mood];
  const seed = hashSeed(opts.voiceSeed || opts.seed || opts.channelName ||
    opts.email || 'god-ai');
  const gender = ['female', 'male'].includes(opts.voiceGender)
    ? opts.voiceGender
    : style.gender || (seed % 2 ? 'male' : 'female');
  const pair = VOICES[lang];
  const voice = gender === 'male' ? pair[1] : pair[0];
  const alternate = gender === 'male' ? pair[0] : pair[1];
  return { engine: 'edge_neural', language: lang,
    languageFallback: lang !== langRaw.slice(0, 2) && langRaw !== 'as'
      ? `${langRaw}->${lang}` : (langRaw === 'as' ? 'as->bn (Assamese neural voice nahi hai)' : null),
    mood, label: style.label, gender, voice, alternate,
    rate: style.rate, pitch: style.pitch };
}

/** Script ko bolne layak human andaaz: hook ke baad chhota pause,
 * sawal par sawal wali lay (? rehne do), har line ke beech saans. */
function humanSpeechText(lines) {
  const clean = (lines || []).map((l) => String(l || '')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, ' ')
    .replace(/\s+/g, ' ').trim()).filter(Boolean);
  return clean.map((l, i) => {
    let t = l;
    if (!/[.!?…]$/.test(t)) t += '.';
    // Pehli line = hook, uske baad thoda lamba pause (dhyaan kheenchta hai)
    return i === 0 && clean.length > 1 ? `${t} ..` : t;
  }).join(' ');
}

let edgeLib = null;
function loadEdge() {
  if (!edgeLib) edgeLib = require('msedge-tts');
  return edgeLib;
}
function proxyAgent() {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  if (!proxy) return undefined;
  try {
    const { HttpsProxyAgent } = require('https-proxy-agent');
    return new HttpsProxyAgent(proxy);
  } catch { return undefined; }
}

/** Ek neural awaaz se MP3 banao. Timeout par saaf error, latka nahi. */
async function edgeVoice(text, profile, dest, timeoutMs = 45000) {
  const { MsEdgeTTS, OUTPUT_FORMAT } = loadEdge();
  const tts = new MsEdgeTTS({ agent: proxyAgent(),
    connectionTimeoutMs: 20000 });
  await tts.setMetadata(profile.voice,
    OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
  const { audioStream } = tts.toStream(text.slice(0, 3000),
    { rate: profile.rate, pitch: profile.pitch });
  // Stream seedha file me — poori awaaz RAM me buffer nahi hogi.
  const bytes = await new Promise((resolve, reject) => {
    const ws = fs.createWriteStream(dest);
    let total = 0; let settled = false;
    const fail = (e) => {
      if (settled) return; settled = true;
      clearTimeout(timer);
      try { audioStream.destroy?.(); } catch { /* ignore */ }
      ws.destroy();
      try { fs.unlinkSync(dest); } catch { /* ignore */ }
      reject(e);
    };
    const timer = setTimeout(() =>
      fail(new Error('edge_neural_timeout')), timeoutMs);
    audioStream.on('data', (d) => {
      total += d.length;
      if (total > 15 * 1024 * 1024) {
        fail(new Error('edge_neural_audio_too_large')); return;
      }
      if (!ws.write(d)) {
        audioStream.pause?.();
        ws.once('drain', () => audioStream.resume?.());
      }
    });
    audioStream.on('end', () => {
      if (settled) return; settled = true;
      clearTimeout(timer);
      ws.end(() => resolve(total));
    });
    audioStream.on('error', (e) =>
      fail(new Error(`edge_neural_${String(e.message || e).slice(0, 120)}`)));
    ws.on('error', fail);
  });
  if (bytes < 3000) throw new Error('edge_neural_empty_audio');
  return dest;
}

/* ---------------- voice disk cache (pressure reduction) ----------------
 * Roz ki repeated lines (hook/CTA/channel intro) har baar dobara
 * synthesize hoti thi — network + time + server pressure. Ab har line
 * disk cache me hai: key = sha256(engine|voice|language|rate|pitch|
 * normalized text). Cache hit = sirf stream-copy disk se, koi
 * re-synthesis nahi, poori file RAM me bhi nahi aati.
 * Cap: max files + max bytes + TTL, sabse purani (LRU mtime) pehle
 * bahar — cache khud disk/RAM pressure nahi banega. Env se badal
 * sakte ho: GOD_VOICE_CACHE_DIR / _MAX_FILES / _MAX_MB / _TTL_DAYS.
 * Sach: free server ki disk ephemeral hai, restart par cache khali —
 * phir pehli baar synthesis hoga, kaam rukega nahi. */
const cacheStats = { hits: 0, misses: 0, stores: 0, bytesServedFromCache: 0,
  pruned: 0 };
const cacheLimits = () => ({
  maxFiles: Math.max(10, Number(process.env.GOD_VOICE_CACHE_MAX_FILES) || 300),
  maxBytes: Math.max(4, Number(process.env.GOD_VOICE_CACHE_MAX_MB) || 64) * 1024 * 1024,
  ttlMs: Math.max(1, Number(process.env.GOD_VOICE_CACHE_TTL_DAYS) || 14) * 86400000,
});
function voiceCacheDir(override) {
  return override || process.env.GOD_VOICE_CACHE_DIR ||
    path.join(os.tmpdir(), 'god-ai-media', 'voice-cache');
}
function normalizeVoiceText(text) {
  return String(text || '').normalize('NFC').replace(/\s+/g, ' ').trim();
}
function voiceCacheKey({ text, voice, language, engine, rate, pitch } = {}) {
  const raw = [engine || 'edge_neural', voice || '', language || 'hi',
    rate || '', pitch || '', normalizeVoiceText(text)].join('|');
  return crypto.createHash('sha256').update(raw).digest('hex');
}
const cacheFileFor = (dir, key, ext) =>
  path.join(dir, `${key}.${String(ext || 'mp3').replace(/[^a-z0-9]/gi, '') || 'mp3'}`);

/** Cache ko cap ke andar rakho: TTL se purani + LRU extra files bahar. */
async function pruneVoiceCache(dir = voiceCacheDir(), now = Date.now()) {
  const { maxFiles, maxBytes, ttlMs } = cacheLimits();
  let names = [];
  try { names = await fs.promises.readdir(dir); } catch { return { removed: 0 }; }
  const entries = [];
  for (const name of names) {
    if (name.endsWith('.part')) { // aadhi synthesis wali file, purani ho toh saaf
      const st = await fs.promises.stat(path.join(dir, name)).catch(() => null);
      if (st && now - st.mtimeMs > 3600000) {
        await fs.promises.unlink(path.join(dir, name)).catch(() => {});
        cacheStats.pruned++;
      }
      continue;
    }
    const st = await fs.promises.stat(path.join(dir, name)).catch(() => null);
    if (st && st.isFile()) entries.push({ name, size: st.size, mtimeMs: st.mtimeMs });
  }
  entries.sort((a, b) => a.mtimeMs - b.mtimeMs); // purani pehle
  let total = entries.reduce((a, e) => a + e.size, 0);
  let removed = 0;
  for (const e of entries) {
    const expired = now - e.mtimeMs > ttlMs;
    const overCap = entries.length - removed > maxFiles || total > maxBytes;
    if (!expired && !overCap) break; // bachi hui sab nayi + cap ke andar
    await fs.promises.unlink(path.join(dir, e.name)).catch(() => {});
    total -= e.size; removed++; cacheStats.pruned++;
  }
  return { removed, files: entries.length - removed, bytes: total };
}

/**
 * Cache-first synthesis. synthFn(tmpPath) ko file banani hai; hit par
 * synthFn chalta hi nahi. Result hamesha dest par stream-copy hota hai
 * (cache file khud caller ko nahi di jati — render cleanup use delete
 * kar deta hai, cache bachna chahiye).
 */
async function withVoiceCache(keyParts, dest, synthFn, opts = {}) {
  const dir = voiceCacheDir(opts.cacheDir);
  const key = voiceCacheKey(keyParts);
  const cached = cacheFileFor(dir, key, opts.ext);
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.mkdir(path.dirname(dest), { recursive: true });
  const st = await fs.promises.stat(cached).catch(() => null);
  if (st && st.size >= (opts.minBytes || 1000)) {
    cacheStats.hits++;
    cacheStats.bytesServedFromCache += st.size;
    // LRU: hit wali line nayi mani jayegi, prune me bachegi.
    const now = new Date();
    await fs.promises.utimes(cached, now, now).catch(() => {});
    await pipeline(fs.createReadStream(cached, { highWaterMark: 65536 }),
      fs.createWriteStream(dest));
    return { path: dest, cache: 'hit', key, bytes: st.size };
  }
  cacheStats.misses++;
  // Pehle .part me banao, poori hone par rename — aadhi file kabhi
  // cache hit nahi banegi (crash/timeout par bhi nahi).
  const part = `${cached}.${process.pid}-${Date.now()}.part`;
  try {
    await synthFn(part);
    const made = await fs.promises.stat(part).catch(() => null);
    if (!made || made.size < (opts.minBytes || 1000)) {
      throw new Error('voice_cache_synth_empty');
    }
    await fs.promises.rename(part, cached);
    cacheStats.stores++;
    await pipeline(fs.createReadStream(cached, { highWaterMark: 65536 }),
      fs.createWriteStream(dest));
    pruneVoiceCache(dir).catch(() => {}); // background, job nahi rukega
    return { path: dest, cache: 'miss', key, bytes: made.size };
  } catch (err) {
    await fs.promises.unlink(part).catch(() => {});
    throw err;
  }
}

function voiceCacheStatus() {
  const { maxFiles, maxBytes, ttlMs } = cacheLimits();
  const total = cacheStats.hits + cacheStats.misses;
  return { ...cacheStats,
    hitRate: total ? Math.round((cacheStats.hits / total) * 100) : null,
    maxFiles, maxMb: Math.round(maxBytes / 1048576),
    ttlDays: Math.round(ttlMs / 86400000),
    key: 'sha256(engine|voice|language|rate|pitch|normalized text), per line',
    note: 'Hit par re-synthesis nahi, sirf disk stream-copy. Disk ephemeral hai: restart par cache khali, pehli line dobara banegi.' };
}

function voiceStatus() {
  const langs = Object.keys(VOICES);
  return { ok: true, engine: 'edge_neural_human_voice',
    languages: langs.length,
    voices: langs.length * 2,
    hindi: VOICES.hi, moods: Object.keys(MOODS),
    cache: voiceCacheStatus(),
    lightPath: 'make_voice job alag voice lane me (render se alag, parallel 2); cache hit par synthesis skip',
    autoDecide: 'niche/topic/script mood + channel seed se GOD khud voice choose karta hai',
    chain: 'premium+ElevenLabs key -> ElevenLabs; warna Edge Neural human voice; phir Google TTS; phir espeak/flite',
    note: 'Human-like neural voice hai, asli insaan nahi. Assamese ka neural voice nahi hai, Bengali awaaz use hoti hai.' };
}

module.exports = { VOICES, MOODS, detectMood, chooseVoice,
  humanSpeechText, edgeVoice, voiceStatus, hashSeed,
  voiceCacheDir, voiceCacheKey, normalizeVoiceText, withVoiceCache,
  pruneVoiceCache, voiceCacheStatus, _cacheStats: cacheStats };
