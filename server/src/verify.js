'use strict';
/**
 * GOD AI ke 5 VERIFY agents (owner order 26 Dec 2026):
 * "video bane hone ke baad verify karna video thik se bana ki nahi —
 * sound hai ki nahi, voice hai ki nahi, visually kaisa hai, sab
 * kuch thik se bana ki nahi, video editing kaisi hai, logo ko pasand
 * ayega ki nahi — ye sab analysis kar pai, uske baad hi dusra agent
 * distribute karega."
 *
 * Pipeline ab: Planner -> Maker -> 5 VERIFY agents -> Distributor.
 * Verify panel approve kare tabhi Distributor upload karta hai.
 * Critical problem mile toh ek baar remake, phir bhi critical ho
 * toh distribution BLOCK — kharab video user ke channel par nahi
 * jayega, honest blocker report hoga (fake pass kabhi nahi).
 *
 * 5 verify agents (sab Normal + Premium dono par chalte hain):
 *  1) SOUND VERIFY   — audio stream, silence, volume, clipping, music
 *  2) VOICE VERIFY   — voiceover hai ya nahi, voice duration video se
 *                      match, captions voice ke saath synced hain ya nahi
 *  3) VISUAL VERIFY  — black screen, freeze, resolution, vertical,
 *                      bitrate, background, thumbnail
 *  4) EDITING VERIFY — editor preset, transitions, hook timing,
 *                      caption style/chunks, duration fit, no watermark
 *  5) AUDIENCE VERIFY— hook strength, script quality, title/thumbnail
 *                      text, trend fit, duration — logo ko pasand
 *                      aane ka analysis (score hai, guarantee nahi)
 *
 * Sach wali baat: sound/voice/visual/editing ke number asli ffmpeg
 * decode (editor.qcGate measured) + render metadata se aate hain.
 * Audience score script/hook/trend signals ka analysis hai — views
 * ki guarantee koi nahi de sakta, panel bhi nahi deta.
 * Free server safe: ek hi decode pass (editor QC) paancho share
 * karte hain, alag bhaari lane nahi.
 */
const editor = require('./editor');
const memory = require('./memory'); // 512MB profile 540 wide hai, warn/remake nahi
const sound = require('./sound'); // listen-back loudness/balance verdict

const VERIFY_AGENTS = [
  { id: 'verify_sound', name: 'Sound Verify Agent', emoji: '🔊',
    role: 'Video banne ke baad sound check karta hai — awaaz hai ya nahi, silence, volume, clipping, music',
    lane: 'maker', concurrency: 1, verifyAgent: true },
  { id: 'verify_voice', name: 'Voice Verify Agent', emoji: '🎙️',
    role: 'Voiceover hai ya nahi, voice video ki length se match hai ya nahi, captions voice ke saath hain ya nahi',
    lane: 'maker', concurrency: 1, verifyAgent: true },
  { id: 'verify_visual', name: 'Visual Verify Agent', emoji: '👁️',
    role: 'Video dikhne me kaisa hai — black screen, freeze, resolution, vertical, background, thumbnail',
    lane: 'maker', concurrency: 1, verifyAgent: true },
  { id: 'verify_editing', name: 'Editing Verify Agent', emoji: '✂️',
    role: 'Editing kaisi hai — preset, transitions, hook timing, captions, duration fit, watermark nahi',
    lane: 'maker', concurrency: 1, verifyAgent: true },
  { id: 'verify_audience', name: 'Audience Verify Agent', emoji: '❤️',
    role: 'Logo ko pasand ayega ya nahi — hook, script quality, title, thumbnail text, trend fit ka analysis',
    lane: 'maker', concurrency: 1, verifyAgent: true },
];
const VERIFY_IDS = VERIFY_AGENTS.map((a) => a.id);

function makeChecker() {
  const checks = [];
  const issues = [];
  return {
    check(name, ok, points, detail) {
      checks.push({ name, ok: !!ok, points: ok ? points : 0,
        maxPoints: points, ...(detail ? { detail } : {}) });
      return !!ok;
    },
    issue(code, severity, message, fix) {
      issues.push({ code, severity, message, fix: fix || 'remake_video' });
    },
    result(agent, extra = {}) {
      const score = checks.reduce((a, c) => a + c.points, 0);
      const max = checks.reduce((a, c) => a + c.maxPoints, 0) || 100;
      const pct = Math.round((score / max) * 100);
      const critical = issues.filter((i) => i.severity === 'critical');
      return { id: agent.id, name: agent.name, emoji: agent.emoji,
        score: pct, pass: critical.length === 0 && pct >= 60,
        checks, issues, ...extra };
    },
  };
}
const qcIssues = (qc, codes) => (qc?.issues || []).filter((i) => codes.includes(i.code));
const measured = (qc) => qc?.measured || {};

/* 1) SOUND — awaaz sach me hai, saaf hai, music hai */
function verifySound({ video, qc } = {}) {
  const c = makeChecker(); const m = measured(qc);
  const decoded = !!(qc && qc.ok);
  c.check('audio_stream', decoded && !qcIssues(qc, ['no_audio_stream']).length,
    30, decoded ? null : 'decode check nahi ho paya');
  if (decoded && qcIssues(qc, ['no_audio_stream']).length) {
    c.issue('no_audio_stream', 'critical', 'Video me sound hi nahi hai', 'remake_with_voice');
  }
  const silence = m.longestSilenceSeconds;
  c.check('no_long_silence', silence == null || silence <= 1.8, 20,
    silence != null ? `sabse lambi silence ${silence}s` : null);
  if (silence != null && silence > 3) {
    c.issue('long_silence', 'critical', `${silence}s silence hai — awaaz gayab hai`, 'remake_with_voice');
  } else if (silence != null && silence > 1.8) {
    c.issue('long_silence', 'warn', `${silence}s silence hai`, 'remake_with_voice');
  }
  const mean = m.meanVolumeDb;
  c.check('volume_ok', mean == null || mean >= -30, 20,
    mean != null ? `mean volume ${mean} dB` : null);
  if (mean != null && mean < -38) {
    c.issue('too_quiet', 'critical', `Volume bahut kam hai (${mean} dB) — sunai nahi dega`, 'remake_louder_mix');
  } else if (mean != null && mean < -30) {
    c.issue('too_quiet', 'warn', `Volume kam hai (${mean} dB)`, 'remake_louder_mix');
  }
  const max = m.maxVolumeDb;
  c.check('no_clipping', max == null || max <= -0.1, 10,
    max != null ? `max volume ${max} dB` : null);
  if (max != null && max > -0.1) {
    c.issue('clipping', 'warn', 'Volume clipping par hai — awaaz phat sakti hai', 'remake_louder_mix');
  }
  // Listen-back: LUFS loudness + voice-music balance (sound.js).
  const audioVerdict = sound.analyzeAudio({
    integratedLufs: m.integratedLufs ?? null, truePeakDb: m.truePeakDb ?? null,
    voiceMeanDb: video?.editing?.voiceMeanDb ?? null,
    musicMeanDb: video?.editing?.musicMeanDb ?? null });
  c.check('loudness_ok', audioVerdict.loudnessOk, 10,
    m.integratedLufs != null ? `${m.integratedLufs} LUFS` : 'loudness measure nahi hui');
  c.check('voice_music_balance', audioVerdict.balanceOk, 10,
    audioVerdict.balanceDb != null
      ? `voice-music farak ${audioVerdict.balanceDb} dB` : null);
  for (const i of audioVerdict.issues) {
    if (['too_loud', 'music_too_loud', 'music_too_quiet'].includes(i.code)) {
      c.issue(i.code, i.severity, i.message, i.fix);
    }
  }
  const musicSource = video?.music?.source || null;
  c.check('music_present', !!musicSource, 10, musicSource);
  if (!musicSource) c.issue('no_music', 'warn', 'Background music nahi hai', 'remake_real_music');
  else if (musicSource === 'generated_original') {
    c.issue('generated_music', 'warn', 'Music generated pad hai, real free music nahi mila', 'remake_real_music');
  }
  c.check('music_real', musicSource && musicSource !== 'generated_original', 10);
  return c.result(VERIFY_AGENTS[0]);
}

/* 2) VOICE — voiceover hai, length match, captions synced */
function verifyVoice({ video, pack, qc } = {}) {
  const c = makeChecker(); const m = measured(qc);
  const voice = video?.voiceSource || null;
  c.check('voiceover_present', !!voice && voice !== 'none', 40, voice);
  if (!voice || voice === 'none') {
    c.issue('no_voice', 'critical',
      'Video me voiceover nahi hai — bina voice koi nahi dekhega', 'remake_with_voice');
  }
  const voiceSeconds = video?.editing?.voiceSeconds ?? null;
  const duration = m.duration || video?.seconds || null;
  const fit = voiceSeconds && duration
    ? Math.abs(duration - voiceSeconds) <= Math.max(4, duration * 0.35) : null;
  c.check('voice_length_fit', fit !== false, 20,
    voiceSeconds ? `voice ${voiceSeconds}s / video ${duration || '?'}s` : 'voice duration measure nahi hui');
  if (fit === false) {
    c.issue('voice_length_mismatch', 'warn',
      `Voice ${voiceSeconds}s hai, video ${duration}s — sync bigad sakta hai`, 'remake_fit_voice');
  }
  const chunks = video?.editing?.captionChunks || 0;
  c.check('captions_present', chunks > 0, 20, `${chunks} caption chunks`);
  if (!chunks) c.issue('no_captions', 'critical', 'Captions nahi hain', 'remake_with_captions');
  const lastEnd = video?.editing?.lastCaptionEnd ?? null;
  const syncOk = lastEnd == null || !duration ||
    Math.abs(lastEnd - Math.min(duration, voiceSeconds || duration)) <= 3.5;
  c.check('captions_synced', syncOk, 10,
    lastEnd != null ? `last caption ${lastEnd}s par khatam` : null);
  if (!syncOk) c.issue('caption_sync', 'warn', 'Captions voice se aage/peeche lagte hain', 'remake_with_captions');
  const lines = (pack?.scriptLines || []).filter(Boolean).length;
  c.check('script_lines', lines >= 3, 10, `${lines} script lines`);
  if (lines && lines < 3) c.issue('thin_script', 'warn', 'Script bahut chhoti hai', 'remake_better_script');
  return c.result(VERIFY_AGENTS[1]);
}

/* 3) VISUAL — dikhne me thik hai ya nahi */
function verifyVisual({ video, qc, qualityTier } = {}) {
  const c = makeChecker(); const m = measured(qc);
  const premium = qualityTier === 'premium';
  const decoded = !!(qc && qc.ok);
  c.check('video_stream', decoded && !qcIssues(qc, ['no_video_stream']).length, 20);
  if (decoded && qcIssues(qc, ['no_video_stream']).length) {
    c.issue('no_video_stream', 'critical', 'Video stream hi nahi hai', 'remake_video');
  }
  const black = m.blackSeconds;
  c.check('no_black_screen', black == null || black <= 0.8, 20,
    black != null ? `${black}s black` : null);
  if (black != null && m.duration && black > Math.max(1.5, m.duration * 0.15)) {
    c.issue('black_frames', 'critical', `${black}s black screen hai`, 'remake_new_background');
  } else if (black != null && black > 0.8) {
    c.issue('black_frames', 'warn', `${black}s black screen hai`, 'remake_new_background');
  }
  const freeze = m.freezeSeconds;
  const freezeRatio = freeze != null && m.duration ? freeze / m.duration : null;
  c.check('no_freeze', freezeRatio == null || freezeRatio <= 0.6, 15,
    freeze != null ? `${freeze}s freeze` : null);
  if (freezeRatio != null && m.duration > 6 && freezeRatio > 0.85) {
    c.issue('freeze', 'critical', 'Video lagbhag pura freeze hai', 'remake_new_background');
  } else if (freezeRatio != null && m.duration > 6 && freezeRatio > 0.6) {
    c.issue('freeze', 'warn', 'Video ka bada hissa freeze lagta hai', 'remake_new_background');
  }
  const w = m.width || video?.editing?.width || null;
  const h = m.height || video?.editing?.height || null;
  const wantW = memory.SMALL_SERVER ? 540 : premium ? 1080 : 720;
  c.check('resolution', !!w && w >= wantW * 0.9, 15,
    w ? `${w}x${h}` : 'resolution measure nahi hui');
  if (w && w < wantW * 0.9) {
    c.issue('low_resolution', 'warn', `Resolution ${w}x${h} expected ${wantW} wide se kam hai`,
      'remake_higher_resolution');
  }
  c.check('vertical', !!w && !!h && h >= w, 10, w ? `${w}x${h}` : null);
  if (w && h && h < w) c.issue('not_vertical', 'warn', 'Video vertical nahi hai', 'remake_vertical');
  const source = video?.source || null;
  c.check('real_background', !!source && source !== 'code_animation', 10, source);
  if (source === 'code_animation') {
    c.issue('gradient_background', 'warn', 'Background plain gradient fallback hai', 'remake_new_background');
  }
  c.check('thumbnail', !!video?.thumbnail, 10);
  if (!video?.thumbnail) c.issue('no_thumbnail', 'warn', 'Thumbnail nahi bana', 'make_thumbnail');
  // SCRIPT-MATCH (owner complaint: video script se match nahi, dono
  // user ka ek jaisa): har scene ka prop script line se aana chahiye
  // aur props alag-alag hone chahiye, ek hi world repeat nahi.
  const bgScenes = video?.background?.scenes || [];
  const propScenes = bgScenes.filter((sc) => sc.prop);
  if (propScenes.length) {
    const matched = propScenes.filter((sc) => sc.scriptMatched).length;
    const distinct = new Set(propScenes.map((sc) => sc.prop)).size;
    const ratio = matched / propScenes.length;
    c.check('script_match_props', ratio >= 0.5 && distinct >= Math.min(3, propScenes.length),
      15, `${matched}/${propScenes.length} scene script se matched, ${distinct} alag props: ${[...new Set(propScenes.map((sc) => sc.prop))].join(', ')}`);
    if (ratio < 0.5) {
      c.issue('script_visual_mismatch', 'warn',
        'Video script se match nahi ho raha — scene props script line se nahi aaye',
        'remake_script_matched_scenes');
    }
    if (propScenes.length >= 3 && distinct < 3) {
      c.issue('same_visual_repeat', 'warn',
        'Saare scene ek jaise lag rahe hain — props repeat ho rahe hain',
        'remake_varied_scenes');
    }
  }
  return c.result(VERIFY_AGENTS[2]);
}

/* 4) EDITING — editing pro level ki hai ya nahi */
function verifyEditing({ video, qc, qualityTier } = {}) {
  const c = makeChecker(); const m = measured(qc);
  const premium = qualityTier === 'premium';
  const ed = video?.editing || {};
  const preset = ed.editor?.preset || null;
  c.check('editor_preset', !!preset, 20, preset);
  if (!preset) c.issue('no_editor_preset', 'warn', 'Pro editor preset nahi laga', 'remake_video');
  const transitions = Array.isArray(ed.transitions) ? ed.transitions : [];
  c.check('transitions', transitions.length >= 1, 15,
    transitions.length ? transitions.join(', ') : 'koi transition nahi');
  if (!transitions.length) c.issue('no_transitions', 'warn', 'Scene transitions nahi hain', 'remake_video');
  const hookSeconds = ed.editor?.hookSeconds ?? null;
  c.check('hook_timing', hookSeconds != null && hookSeconds >= 2 && hookSeconds <= 4, 15,
    hookSeconds != null ? `hook ${hookSeconds}s` : null);
  const captionStyle = ed.editor?.captionStyle || null;
  c.check('caption_style', !!captionStyle &&
    (!premium || /karaoke/.test(captionStyle)), 15, captionStyle);
  if (premium && captionStyle && !/karaoke/.test(captionStyle)) {
    c.issue('premium_caption_style', 'warn', 'Premium par karaoke captions nahi lage', 'remake_with_captions');
  }
  const duration = m.duration || video?.seconds || null;
  // Declared seconds = render ka final fit duration. requestedSeconds
  // sirf target hai — voice fit se video lamba hona normal hai,
  // use galti mat mano (warna achha video block ho jayega).
  const declared = video?.seconds || null;
  const durationFit = !duration || !declared || Math.abs(duration - declared) <= 5;
  c.check('duration_fit', durationFit, 15,
    duration ? `${duration}s (declared ${declared || '?'}s)` : null);
  if (!durationFit) {
    c.issue('duration_mismatch', 'critical',
      `Duration ${duration}s hai, declared ${declared}s tha`, 'remake_fit_voice');
  }
  const effects = Array.isArray(ed.effects) ? ed.effects : [];
  c.check('effects_applied', effects.length >= 3, 10, `${effects.length} effects`);
  // Owner rule: watermark kabhi nahi — render result me watermark
  // flag aaye toh critical (abhi render watermark lagata hi nahi).
  const watermark = video?.watermark === true || ed.watermark === true;
  c.check('no_watermark', !watermark, 10);
  if (watermark) c.issue('watermark', 'critical', 'Video par watermark hai — owner rule ke khilaf', 'remake_video');
  return c.result(VERIFY_AGENTS[3]);
}

/* 5) AUDIENCE — logo ko pasand ayega ya nahi (analysis, guarantee nahi) */
function verifyAudience({ video, pack, qualityTier } = {}) {
  const c = makeChecker();
  const premium = qualityTier === 'premium';
  const hook = String(pack?.hook || (pack?.scriptLines || [])[0] || '').trim();
  const hookWords = hook ? hook.split(/\s+/).length : 0;
  const hookStrong = hookWords >= 3 && hookWords <= 14;
  c.check('hook_strength', hookStrong, 25,
    hook ? `"${hook.slice(0, 60)}"` : 'hook nahi hai');
  if (!hook) c.issue('no_hook', 'warn', 'Pehli line (hook) nahi hai — log scroll kar denge', 'remake_better_script');
  else if (!hookStrong) c.issue('weak_hook', 'warn', 'Hook bahut chhota/lamba hai', 'remake_better_script');
  const scriptScore = pack?.quality?.score ?? null;
  const gate = premium ? 90 : 75;
  c.check('script_quality', scriptScore != null && scriptScore >= gate, 25,
    scriptScore != null ? `script score ${scriptScore}/${gate}` : 'script score nahi mila');
  if (scriptScore != null && scriptScore < gate - 15) {
    c.issue('weak_script', 'warn', `Script score ${scriptScore} kam hai`, 'remake_better_script');
  }
  const title = String(pack?.title || '').trim();
  c.check('title', title.length >= 8 && title.length <= 90, 15,
    title ? `${title.length} chars` : 'title nahi hai');
  if (!title) c.issue('no_title', 'warn', 'Title nahi hai', 'remake_better_script');
  const thumbText = String(pack?.thumbnailText || '').trim();
  const thumbWords = thumbText ? thumbText.split(/\s+/).length : 0;
  c.check('thumbnail_text', thumbWords >= 2 && thumbWords <= 6, 10,
    thumbText || 'thumbnail text nahi hai');
  const trendScore = pack?.trend?.score ?? null;
  c.check('trend_fit', trendScore == null || trendScore >= 0, 10,
    trendScore != null ? `trend score ${trendScore}` : 'trend data nahi');
  const seconds = video?.seconds || pack?.seconds || null;
  c.check('duration_sweet_spot', seconds == null || (seconds >= 12 && seconds <= 90), 15,
    seconds ? `${seconds}s` : null);
  if (seconds && (seconds < 8 || seconds > 180)) {
    c.issue('duration_audience', 'warn', `${seconds}s duration Shorts ke liye theek nahi`, 'remake_fit_voice');
  }
  const r = c.result(VERIFY_AGENTS[4]);
  r.prediction = r.score >= 80 ? 'logo ko pasand aane ke chance achhe hain'
    : r.score >= 60 ? 'theek-thaak hai, hook/script aur strong ho sakta hai'
    : 'kamzor hai — remake se better hoga';
  r.note = 'Ye analysis hai, views ki guarantee nahi.';
  return r;
}

const PANEL = [verifySound, verifyVoice, verifyVisual, verifyEditing, verifyAudience];

/**
 * Paancho verify agent ek saath analysis karte hain (ek hi decode
 * measured data share karke — free server par bhaari nahi).
 * Verdict: approved tabhi jab koi critical nahi aur overall score
 * pass line par hai. Approved nahi = Distributor ko video nahi milega.
 */
function verifyPanel({ video, pack, qc, qualityTier } = {}) {
  const premium = qualityTier === 'premium';
  const agents = PANEL.map((fn) => fn({ video, pack, qc, qualityTier }));
  const score = Math.round(agents.reduce((a, x) => a + x.score, 0) / agents.length);
  const issues = agents.flatMap((a) => a.issues.map((i) => ({ ...i, by: a.id })));
  const critical = issues.filter((i) => i.severity === 'critical');
  const passScore = premium ? 75 : 65;
  // Decode hi nahi ho paya toh fake approve kabhi nahi.
  const decoded = !!(qc && qc.ok);
  const approved = decoded && critical.length === 0 && score >= passScore;
  return {
    panel: 'god_ai_verify_panel', version: 1,
    agents, score, passScore,
    approved,
    verdict: approved ? 'approved_for_distribution'
      : !decoded ? 'blocked_qc_unavailable'
      : critical.length ? 'blocked_critical_issues' : 'blocked_low_score',
    critical: critical.map((i) => i.code),
    warnings: issues.filter((i) => i.severity === 'warn').map((i) => i.code),
    retryable: !approved && decoded,
    audience: agents[4].prediction,
    note: approved
      ? '5 verify agent approve kar chuke — ab Distributor upload karega.'
      : 'Verify panel ne roka hai — Distributor ko video nahi milega jab tak thik na ho.',
  };
}

/** Standalone: file decode karke panel chalao (analyse_video job). */
async function verifyVideoFile(filePath, { pack, qualityTier, seconds, videoMeta } = {}) {
  const video = { ...(videoMeta || {}), filePath, seconds };
  const qc = await editor.qcGate({ video, pack, qualityTier })
    .catch((e) => ({ editor: 'god_ai_pro_editor', ok: false, pass: false,
      score: 0, issues: [], retryable: false,
      skipped: String(e.message || e).slice(0, 160) }));
  return { qc, verify: verifyPanel({ video, pack, qc, qualityTier }) };
}

const verifyStatus = () => ({ panel: 'god_ai_verify_panel', version: 1,
  agents: VERIFY_AGENTS.map((a) => ({ id: a.id, name: a.name, emoji: a.emoji })),
  gate: 'Maker -> 5 Verify Agents -> Distributor (approve bina upload nahi)',
  note: 'Sound, voice, visual, editing aur audience — paancho check ke baad hi distribution hota hai. Critical problem par remake, phir bhi kharab ho toh upload block.' });

module.exports = { VERIFY_AGENTS, VERIFY_IDS, verifySound, verifyVoice,
  verifyVisual, verifyEditing, verifyAudience, verifyPanel,
  verifyVideoFile, verifyStatus };
