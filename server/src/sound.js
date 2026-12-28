'use strict';
/**
 * Sound system (reel lesson 28 Dec 2026): editor awaaz sun nahi
 * sakta, isliye teen cheezein code me pakki —
 *  1) Free SFX search: Openverse audio, licence allowlist har result
 *     par (CC0 / Public Domain / CC BY / CC BY-SA; NC/ND reject,
 *     kyunki video monetise + edit hota hai). Credit saath return.
 *  2) SFX placement: hook/cut/punch par sahi time, cut se halka
 *     pehle (lead-in), paas-paas points merge, volume voice se neeche.
 *  3) Listen-back QC: ffmpeg loudnorm measurement parse karke
 *     integrated loudness (LUFS), true peak, silence aur
 *     voice-music balance check — "sun kar" wala kaam numbers se.
 * Koi paid tool nahi, koi copyrighted sound nahi. Openverse na mile
 * toh generated SFX fallback rehta hai (render.js), fake claim nahi.
 */

const round2 = (n) => Math.round(n * 100) / 100;

/* ---------- 1) Licence allowlist (music jaisi hi sakhti) ---------- */
function allowedSoundLicense(raw) {
  const s = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
  if (!s || /\bnc\b|-nc|noncommercial|non-commercial|\bnd\b|-nd|no derivatives|sampling/.test(s)) return null;
  if (/^(cc0|cc-zero)(\s|$|-)/.test(s) || s === 'cc0') return 'CC0';
  if (/^(pdm|public domain|pd)(\s|$|-)/.test(s)) return 'Public Domain';
  const m = s.match(/^(?:cc\s*)?by(-sa)?(?:\s|-)?(\d\.\d)?$/);
  if (m) return `CC BY${m[1] ? '-SA' : ''}${m[2] ? ' ' + m[2] : ''}`;
  return null;
}

/* SFX type -> Openverse search words (chhoti, saaf awaaz). */
const SFX_QUERIES = {
  hook_pop: 'pop sound effect short',
  whoosh: 'whoosh transition sound effect',
  soft_whoosh: 'soft whoosh sound effect',
  punch_pop: 'cartoon pop sound effect',
  ding: 'ding notification sound effect',
  click: 'click sound effect short',
  sparkle: 'sparkle chime sound effect',
  thud: 'soft thud sound effect',
};
const sfxQuery = (type) => SFX_QUERIES[type] || `${String(type || 'pop').replace(/_/g, ' ')} sound effect`;

/** Ek Openverse result ko safe SFX candidate banao, warna null. */
function sfxCandidate(r, type) {
  if (!r || !r.url || r.mature === true) return null;
  const license = allowedSoundLicense(r.license);
  if (!license) return null;
  const durationMs = Number(r.duration || 0);
  // SFX chhota hota hai: 0.1s se 8s. Lamba track SFX nahi hai.
  if (durationMs && (durationMs < 100 || durationMs > 8000)) return null;
  if (!/mp3|ogg|wav|flac|m4a/i.test(`${r.filetype || ''} ${r.url}`)) return null;
  if (/song|music track|full song|podcast|lecture|speech/i.test(r.title || '')) return null;
  return { url: r.url, source: 'openverse', type: type || null,
    title: r.title || null, credit: r.creator || null, license,
    licenseUrl: r.license_url || null,
    sourcePage: r.foreign_landing_url || null,
    durationSeconds: durationMs ? round2(durationMs / 1000) : null };
}
const sfxRank = (c) => (c.license === 'CC0' || c.license === 'Public Domain' ? 0 : 1) +
  (/\.mp3($|\?)/i.test(c.url) ? 0 : 0.5) +
  (c.durationSeconds && c.durationSeconds > 3 ? 0.3 : 0);

/**
 * Openverse se ek type ke free SFX candidates. fetchImpl injectable
 * (test ke liye). Fail ho toh khaali list — caller generated SFX
 * fallback use karega, jhootha "real SFX mila" kabhi nahi.
 */
async function searchFreeSfx(type, fetchImpl) {
  const doFetch = fetchImpl || ((...a) => fetch(...a));
  const url = 'https://api.openverse.org/v1/audio/?page_size=20' +
    '&license=cc0,pdm,by,by-sa&filter_dead=false&mature=false' +
    `&q=${encodeURIComponent(sfxQuery(type))}`;
  try {
    const res = await doFetch(url, { headers: { 'User-Agent': 'GOD-AI/1.0 (free sfx search)' } });
    if (!res || !res.ok) return [];
    const data = await res.json();
    return (data.results || []).map((r) => sfxCandidate(r, type))
      .filter(Boolean).sort((a, b) => sfxRank(a) - sfxRank(b));
  } catch { return []; }
}

/* ---------- 2) SFX placement timing ---------- */
/**
 * Cut/hook/punch points ko saaf placement plan banao:
 * - whoosh cut se 0.06s pehle shuru (transition ke saath mile)
 * - 0.8s se paas wale points merge (shor nahi)
 * - video ke bahar / aakhri 0.3s ke points hatao
 * - zyada cuts = har SFX halka (volume scale)
 */
function planSfxPlacement({ cuts = [], duration = 0, punchAt = null,
  baseVolume = 0.35, hook = true } = {}) {
  const raw = [];
  if (hook && duration > 1) raw.push({ at: 0.1, type: 'hook_pop', vol: 1 });
  cuts.forEach((at, i) => raw.push({
    at: Math.max(0, Number(at) - 0.06),
    type: i % 2 ? 'soft_whoosh' : 'whoosh', vol: 0.7 }));
  if (punchAt != null) raw.push({ at: Number(punchAt), type: 'punch_pop', vol: 1 });
  const scale = raw.length > 10 ? 0.5 : raw.length > 6 ? 0.7 : 1;
  const points = [];
  for (const p of raw.sort((a, b) => a.at - b.at)) {
    if (!Number.isFinite(p.at) || p.at < 0) continue;
    if (duration && p.at > duration - 0.3) continue;
    const prev = points[points.length - 1];
    if (prev && p.at - prev.at < 0.8) {
      // Paas wala point: zyada important (vol zyada) wala rakho.
      if (p.vol > prev.vol) points[points.length - 1] =
        { at: round2(p.at), type: p.type, vol: p.vol };
      continue;
    }
    points.push({ at: round2(p.at), type: p.type, vol: p.vol });
  }
  return points.map((p) => ({ at: p.at, type: p.type,
    volume: round2(baseVolume * p.vol * scale),
    query: sfxQuery(p.type) }));
}

/** Ek placed SFX clip ke liye ffmpeg filter tukda (adelay se timing). */
function sfxFilterChain(inputIdx, point, label) {
  const delayMs = Math.max(0, Math.round(point.at * 1000));
  return `[${inputIdx}:a]aresample=44100,highpass=f=300,lowpass=f=6500,` +
    `volume=${Number(point.volume || 0.3).toFixed(3)},` +
    `adelay=${delayMs}|${delayMs}[${label}]`;
}

/* ---------- 3) Listen-back QC: loudness / silence / balance ---------- */
/** ffmpeg loudnorm print_format=json wala block stderr se nikalo. */
function parseLoudnorm(stderr) {
  const text = String(stderr || '');
  const m = text.match(/\{\s*"input_i"[\s\S]*?\}/);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]);
    const num = (v) => (v == null || v === '-inf' ? null : Number(v));
    return { integratedLufs: num(j.input_i), truePeakDb: num(j.input_tp),
      loudnessRange: num(j.input_lra), thresholdLufs: num(j.input_thresh) };
  } catch { return null; }
}

/**
 * Measured numbers se sound verdict. Target: YouTube loudness
 * lagbhag -14 LUFS; -20 se neeche bahut dheema, -11 se upar
 * platform volume ghata dega. True peak -1 dB se upar clipping risk.
 * Voice-music balance: music voice se 8-25 dB neeche sahi hai;
 * 8 se kam = music voice ko dabayega, 25 se zyada = sunai nahi dega.
 */
function analyzeAudio({ integratedLufs = null, truePeakDb = null,
  meanVolumeDb = null, maxVolumeDb = null, longestSilenceSeconds = null,
  voiceMeanDb = null, musicMeanDb = null } = {}) {
  const issues = [];
  const add = (code, severity, message) =>
    issues.push({ code, severity, message, fix: 'remake_louder_mix' });
  if (integratedLufs != null) {
    if (integratedLufs < -24) add('too_quiet', 'critical',
      `Loudness bahut kam hai (${integratedLufs} LUFS) — sunai nahi dega`);
    else if (integratedLufs < -20) add('too_quiet', 'warn',
      `Loudness kam hai (${integratedLufs} LUFS, target lagbhag -14)`);
    else if (integratedLufs > -11) add('too_loud', 'warn',
      `Loudness zyada hai (${integratedLufs} LUFS) — platform volume ghata dega`);
  }
  const peak = truePeakDb != null ? truePeakDb : maxVolumeDb;
  if (peak != null && peak > -1) add('clipping', 'warn',
    `True peak ${peak} dB hai — awaaz phat sakti hai`);
  if (longestSilenceSeconds != null) {
    if (longestSilenceSeconds > 3) add('long_silence', 'critical',
      `${longestSilenceSeconds}s silence hai — awaaz gayab hai`);
    else if (longestSilenceSeconds > 1.8) add('long_silence', 'warn',
      `${longestSilenceSeconds}s silence hai`);
  }
  let balanceDb = null;
  if (voiceMeanDb != null && musicMeanDb != null) {
    balanceDb = round2(voiceMeanDb - musicMeanDb);
    if (balanceDb < 8) add('music_too_loud', 'warn',
      `Music voice ke bahut paas hai (farak ${balanceDb} dB) — voice dabegi`);
    else if (balanceDb > 25) add('music_too_quiet', 'warn',
      `Music bahut dheema hai (voice se ${balanceDb} dB neeche) — sunai nahi dega`);
  }
  void meanVolumeDb;
  return { issues, balanceDb,
    loudnessOk: integratedLufs == null ||
      (integratedLufs >= -20 && integratedLufs <= -11),
    balanceOk: balanceDb == null || (balanceDb >= 8 && balanceDb <= 25) };
}

const soundStatus = () => ({ sound: 'god_ai_sound_system', version: 1,
  freeSfxSearch: 'openverse_cc0_pdm_by_bysa_only',
  placement: 'hook_cut_lead_in_punch_merged_min_gap',
  listenBackQc: ['integrated_lufs', 'true_peak', 'silence',
    'voice_music_balance'],
  note: 'Free-license SFX hi; na mile toh generated fallback, ' +
    'copyrighted sound kabhi nahi' });

module.exports = { allowedSoundLicense, sfxQuery, sfxCandidate,
  searchFreeSfx, planSfxPlacement, sfxFilterChain, parseLoudnorm,
  analyzeAudio, soundStatus, SFX_QUERIES };
