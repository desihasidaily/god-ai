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

function voiceStatus() {
  const langs = Object.keys(VOICES);
  return { ok: true, engine: 'edge_neural_human_voice',
    languages: langs.length,
    voices: langs.length * 2,
    hindi: VOICES.hi, moods: Object.keys(MOODS),
    autoDecide: 'niche/topic/script mood + channel seed se GOD khud voice choose karta hai',
    chain: 'premium+ElevenLabs key -> ElevenLabs; warna Edge Neural human voice; phir Google TTS; phir espeak/flite',
    note: 'Human-like neural voice hai, asli insaan nahi. Assamese ka neural voice nahi hai, Bengali awaaz use hoti hai.' };
}

module.exports = { VOICES, MOODS, detectMood, chooseVoice,
  humanSpeechText, edgeVoice, voiceStatus, hashSeed };
