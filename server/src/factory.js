'use strict';
/**
 * GOD AI MULTI-AGENT EDITING FACTORY (owner order 27 Dec 2026:
 * "aisa editing skill de sakti ho kya god ai ko... toh or agent
 * sahiye toh bana dena").
 *
 * Concept sirf itna liya gaya hai: ek script/clip do, kai specialist
 * agent milkar cuts, captions aur sound sambhalte hain. Koi bahari
 * code, prompt, script ya content copy nahi hai — ye GOD AI ke apne
 * editor.js (pro recipe + QC gate), verify.js (5 verify agents),
 * director.js (clean composition rules) aur render.js ke upar bani
 * apni factory hai.
 *
 * 12 factory agents (Maker lane ke andar stages hain — bhaari render
 * ab bhi ek time par EK hi chalta hai, free 512MB server par 12
 * parallel render server crash kar denge; planning wale agent halke
 * pure-function hain, isliye tez hain aur token bhi nahi khate):
 *   1 director       — mood, hook, pacing, shot list, recipe
 *   2 script         — beats, kamzor/repeat line pakdo, sudhaar
 *   3 casting_visual — har scene ka visual query, character/brand fix
 *   4 cut            — cut points, transitions, punch cuts, timeline
 *   5 caption        — chhote synced caption chunks, safe area
 *   6 voice          — language/gender/mood, duration estimate
 *   7 music          — free-license music queries, ducking volume
 *   8 sound_fx       — hook/cut/punch par SFX points
 *   9 colour         — grade, vignette, sharpen (editor preset se)
 *  10 thumbnail      — 5 shabd tak ka bada text, vertical cover plan
 *  11 copyright      — source/license check, attribution, block rule
 *  12 final_verify   — editor QC + 5 verify panel, kamzor scene remake
 *
 * Flow: script ya clip input -> planFactory() (12 agent ka plan) ->
 * runFactory() renderFn se video -> QC + verify panel -> kamzor
 * scene / critical issue ho toh EK remake sudhre hue queries ke
 * saath, behtar score wala rakho. Render function na mile toh
 * honest "planned_not_rendered" — fake video kabhi nahi.
 *
 * Honest limits: ye rule-based specialist stages hain, 12 alag LLM
 * nahi; visual match keyword/query scoring hai, frame-by-frame
 * samajh nahi; copyright agent license metadata check karta hai,
 * legal guarantee nahi deta; audience/views ki guarantee nahi.
 */
const editor = require('./editor');
const verify = require('./verify');
const sound = require('./sound'); // free SFX search + placement timing

const FACTORY_AGENTS = [
  { id: 'factory_director', name: 'Director Agent', emoji: '🎬',
    role: 'Mood, hook, pacing aur shot list decide karta hai',
    lane: 'maker', concurrency: 1, factoryAgent: true, stage: 1 },
  { id: 'factory_script', name: 'Script Agent', emoji: '📝',
    role: 'Script beats check karta hai, kamzor/repeat line sudharta hai',
    lane: 'maker', concurrency: 1, factoryAgent: true, stage: 2 },
  { id: 'factory_casting_visual', name: 'Casting & Visual Agent', emoji: '🎭',
    role: 'Har scene ke liye sahi visual/character chunta hai, brand fix rakhta hai',
    lane: 'maker', concurrency: 1, factoryAgent: true, stage: 3 },
  { id: 'factory_cut', name: 'Cut Agent', emoji: '✂️',
    role: 'Cut points, transitions aur punch cuts ki timeline banata hai',
    lane: 'maker', concurrency: 1, factoryAgent: true, stage: 4 },
  { id: 'factory_caption', name: 'Caption Agent', emoji: '💬',
    role: 'Chhote voice-synced captions, safe area ke andar',
    lane: 'maker', concurrency: 1, factoryAgent: true, stage: 5 },
  { id: 'factory_voice', name: 'Voice Agent', emoji: '🎙️',
    role: 'Voice language/gender/mood aur duration plan karta hai',
    lane: 'maker', concurrency: 1, factoryAgent: true, stage: 6 },
  { id: 'factory_music', name: 'Music Agent', emoji: '🎵',
    role: 'Free-license music queries aur ducking volume plan karta hai',
    lane: 'maker', concurrency: 1, factoryAgent: true, stage: 7 },
  { id: 'factory_sound_fx', name: 'Sound FX Agent', emoji: '🔔',
    role: 'Hook, cut aur punchline par halke sound effects lagata hai',
    lane: 'maker', concurrency: 1, factoryAgent: true, stage: 8 },
  { id: 'factory_colour', name: 'Colour Agent', emoji: '🎨',
    role: 'Colour grade, vignette aur sharpen recipe lagata hai',
    lane: 'maker', concurrency: 1, factoryAgent: true, stage: 9 },
  { id: 'factory_thumbnail', name: 'Thumbnail Agent', emoji: '🖼️',
    role: 'Bada padhne layak thumbnail text aur cover plan banata hai',
    lane: 'maker', concurrency: 1, factoryAgent: true, stage: 10 },
  { id: 'factory_copyright', name: 'Copyright Agent', emoji: '⚖️',
    role: 'Source/license check karta hai, bina license wala block karta hai',
    lane: 'maker', concurrency: 1, factoryAgent: true, stage: 11 },
  { id: 'factory_final_verify', name: 'Final Verify Agent', emoji: '✅',
    role: 'QC + 5 verify panel chalata hai, kamzor scene remake karwata hai',
    lane: 'maker', concurrency: 1, factoryAgent: true, stage: 12 },
];
const FACTORY_IDS = FACTORY_AGENTS.map((a) => a.id);

/* ---------------- chhote helpers ---------------- */
const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const wordsOf = (s) => clean(s).split(/\s+/).filter(Boolean);
const round2 = (n) => Math.round(n * 100) / 100;

const STOP = new Set(('the a an and or of to in on is are was were be it this that ' +
  'hai hain tha thi ka ki ke ko se me mein par aur ya bhi nahi na toh ' +
  'ek do teen mera meri apna apni uska iska woh ye yeh kya kab kyu kyun ' +
  'kar karo karta karti gaya gayi raha rahi hoga hogi liye wala wali ' +
  'bhai yaar dost log sab kuch bahut bohot').split(' '));
const keywordsOf = (s) => [...new Set(wordsOf(String(s || '').toLowerCase())
  .map((w) => w.replace(/[^a-z0-9\u0900-\u097f]/g, ''))
  .filter((w) => w.length >= 3 && !STOP.has(w)))];

// Script line -> English stock/visual query ke liye chhota shabdkosh.
// Sirf aam cheezein; na mile toh topic/niche query fallback hai —
// generic unrelated visual kabhi zabardasti nahi chipkaya jata.
const VISUAL_WORDS = [
  [/phone|mobile|smartphone|फोन/, 'person using smartphone'],
  [/fridge|refrigerator|फ्रिज/, 'opening fridge kitchen'],
  [/mandir|temple|bhakti|puja|aarti|मंदिर|पूजा/, 'hindu temple diya prayer'],
  [/chai|tea|चाय/, 'hot tea cup steam'],
  [/khana|food|roti|sabzi|खाना/, 'indian food plate home'],
  [/mummy|maa|mother|माँ|मम्मी/, 'mother family home india'],
  [/papa|father|पापा/, 'father family home'],
  [/bachcha|bachche|child|kid|बच्च/, 'happy child playing'],
  [/school|padhai|exam|study|स्कूल|पढ़ाई/, 'student studying school'],
  [/office|job|kaam|काम|नौकरी/, 'person working office laptop'],
  [/paisa|money|rupay|पैसा/, 'indian money savings'],
  [/baarish|rain|बारिश/, 'rain window monsoon'],
  [/suraj|subah|morning|सुबह|सूरज/, 'sunrise morning nature'],
  [/raat|night|chaand|moon|रात|चाँद/, 'night moon stars'],
  [/gaon|village|khet|farm|गाँव|खेत/, 'indian village farm field'],
  [/sheher|city|traffic|शहर/, 'indian city street traffic'],
  [/train|rail|ट्रेन/, 'train railway india'],
  [/car|gaadi|गाड़ी/, 'car driving road'],
  [/cycle|bicycle|साइकिल/, 'bicycle riding street'],
  [/billi|cat|बिल्ली/, 'cute cat home'],
  [/kutta|dog|कुत्ता/, 'happy dog home'],
  [/chidiya|bird|पक्षी|चिड़िया/, 'small bird tree nature'],
  [/ped|tree|nature|पेड़/, 'green tree nature sunlight'],
  [/nadi|river|paani|water|नदी|पानी/, 'river flowing nature'],
  [/health|physio|exercise|sehat|सेहत/, 'morning exercise healthy'],
  [/dost|friend|दोस्त/, 'friends laughing together'],
  [/shaadi|wedding|शादी/, 'indian wedding celebration'],
  [/tyohar|festival|diwali|holi|त्योहार|दिवाली/, 'festival lights celebration india'],
  [/hasna|hasi|funny|comedy|हँसी/, 'people laughing funny'],
  [/rona|sad|dukh|रोना|दुख/, 'emotional sad person window'],
  [/ghar|home|घर/, 'cozy indian home family'],
  [/bazaar|market|dukaan|बाज़ार|दुकान/, 'indian market bazaar'],
  [/hospital|doctor|dawai|अस्पताल/, 'doctor hospital care'],
];
function visualQueryFor(line, fallback) {
  const hay = String(line || '').toLowerCase();
  const hit = VISUAL_WORDS.find(([re]) => re.test(hay));
  if (hit) return { query: hit[1], matched: true };
  const kw = keywordsOf(line).filter((w) => /^[a-z0-9]+$/.test(w)).slice(0, 3);
  if (kw.length >= 2) return { query: kw.join(' '), matched: true };
  return { query: clean(fallback) || 'people daily life india', matched: false };
}

/* ---------------- 2) Script agent ---------------- */
const FILLER = /^(um+|uh+|matlab|basically|actually|toh phir|aur phir|phir kya)[\s,.!]*$/i;
function scriptAgent(input) {
  const raw = (input.scriptLines && input.scriptLines.length
    ? input.scriptLines
    : clean(input.script || input.story || '').split(/(?<=[.!?।])\s+|\n+/))
    .map(clean).filter(Boolean).slice(0, 24);
  const hook = clean(input.hook) || raw[0] || clean(input.title) || '';
  const lines = raw.length ? [...raw] : (hook ? [hook] : []);
  if (hook && lines[0] !== hook) lines.unshift(hook);
  const seen = new Map();
  const issues = [];
  const beats = lines.map((line, i) => {
    const w = wordsOf(line).length;
    const beat = i === 0 ? 'hook'
      : i === lines.length - 1 && lines.length > 2 ? 'cta'
        : i === lines.length - 2 && lines.length > 3 ? 'punchline'
          : i === 1 ? 'setup' : 'build';
    const key = line.toLowerCase();
    const lineIssues = [];
    if (seen.has(key)) lineIssues.push('repeat_line');
    seen.set(key, i);
    if (FILLER.test(line)) lineIssues.push('filler_line');
    if (w > 22) lineIssues.push('line_too_long_for_caption');
    if (w < 2 && lines.length > 1) lineIssues.push('line_too_short');
    if (i === 0 && w > 12) lineIssues.push('hook_too_long');
    lineIssues.forEach((code) => issues.push({ scene: i, code }));
    return { scene: i, beat, line, words: w, issues: lineIssues };
  });
  const totalWords = beats.reduce((a, b) => a + b.words, 0);
  return { agent: 'factory_script', hook, lines, beats, totalWords,
    issues, hasCta: beats.some((b) => b.beat === 'cta'),
    note: lines.length ? null : 'script_empty_director_topic_se_banayega' };
}

/* ---------------- 3) Casting / visual agent ---------------- */
function castingAgent(input, script) {
  const fallback = (input.stockQueries || [])[0] || input.stockQuery ||
    input.topic || input.niche || '';
  const used = new Map();
  const scenes = script.beats.map((b) => {
    const v = visualQueryFor(b.line, fallback);
    const times = used.get(v.query) || 0;
    used.set(v.query, times + 1);
    // Ek hi visual baar-baar repeat = kamzor scene; angle badal do.
    const angle = ['wide shot', 'close up', 'side view', 'top view'][times % 4];
    return { scene: b.scene, beat: b.beat, line: b.line,
      visualQuery: times ? `${v.query} ${angle}` : v.query,
      visualMatched: v.matched, repeatVisual: times > 0,
      shot: b.beat === 'hook' ? 'close_up' : b.beat === 'cta' ? 'medium'
        : ['wide', 'medium', 'close_up', 'medium'][b.scene % 4],
      oneHero: true, // director rule: ek scene = ek hero
      character: input.brand?.character || input.character || null,
      brandStyleFixed: !!(input.brand && (input.brand.style3dId ||
        input.brand.filmStyle || input.brand.thumbnailStyle)) };
  });
  return { agent: 'factory_casting_visual', scenes,
    stockQueries: [...new Set(scenes.map((s) => s.visualQuery))],
    unmatchedScenes: scenes.filter((s) => !s.visualMatched)
      .map((s) => s.scene) };
}

/* ---------------- 4) Cut agent ---------------- */
function cutAgent(input, script, edit) {
  const seconds = Math.max(5, Number(input.seconds) || 45);
  const n = Math.max(1, script.beats.length);
  const weights = script.beats.map((b) => Math.max(2, b.words) + 1);
  const totalW = weights.reduce((a, x) => a + x, 0) || 1;
  let at = 0;
  const timeline = script.beats.map((b, i) => {
    const dur = i === n - 1 ? seconds - at : seconds * (weights[i] / totalW);
    const seg = { scene: i, beat: b.beat, start: round2(at),
      end: round2(at + dur), seconds: round2(dur),
      transitionIn: i === 0 ? 'fade_in'
        : edit.transitions[(i - 1) % edit.transitions.length],
      punchCut: dur > edit.pacing.cutEverySeconds * 1.6,
      camera: ['zoom_in', 'pan_right', 'zoom_out', 'pan_left'][i % 4] };
    at += dur;
    return seg;
  });
  const cuts = timeline.slice(1).map((s) => s.start);
  return { agent: 'factory_cut', timeline, cuts,
    cutCount: cuts.length + timeline.filter((s) => s.punchCut).length,
    cutEverySeconds: edit.pacing.cutEverySeconds,
    hookSeconds: edit.hookSeconds,
    transitions: edit.transitions,
    totalSeconds: round2(timeline.reduce((a, s) => a + s.seconds, 0)) };
}

/* ---------------- 5) Caption agent ---------------- */
function captionAgent(input, script, edit, cut) {
  const { maxWords, maxChars } = edit.caption;
  const chunks = [];
  script.beats.forEach((b, i) => {
    const seg = cut.timeline[i];
    const groups = []; let cur = [];
    for (const w of wordsOf(b.line)) {
      if (cur.length && (cur.join(' ').length + w.length + 1 > maxChars ||
          cur.length >= maxWords)) { groups.push(cur.join(' ')); cur = [w]; }
      else cur.push(w);
    }
    if (cur.length) groups.push(cur.join(' '));
    const gTotal = groups.reduce((a, g) => a + wordsOf(g).length, 0) || 1;
    let at = seg ? seg.start : 0;
    groups.forEach((g) => {
      const dur = (seg ? seg.seconds : 3) * (wordsOf(g).length / gTotal);
      chunks.push({ text: g, scene: i, start: round2(at),
        end: round2(at + dur) });
      at += dur;
    });
  });
  return { agent: 'factory_caption', style: edit.caption.style,
    color: edit.caption.color, box: edit.caption.box,
    maxWords, maxChars, smallSubtitles: maxWords <= 4,
    safeArea: edit.safeArea, chunks, chunkCount: chunks.length,
    syncedTo: 'voice_timing_render_mein' };
}

/* ---------------- 6) Voice agent ---------------- */
function voiceAgent(input, script) {
  const language = input.language || 'hi';
  // Hindi/Assamese neural voice lagbhag 2.2 shabd/second bolti hai.
  const wps = language === 'en' ? 2.6 : 2.2;
  const estSeconds = script.totalWords
    ? round2(script.totalWords / wps) : null;
  const target = Math.max(5, Number(input.seconds) || 45);
  return { agent: 'factory_voice', mandatory: true, language,
    gender: input.voiceGender || 'auto_by_brand',
    mood: input.voiceMood || null,
    estimatedSeconds: estSeconds, targetSeconds: target,
    fitsTarget: estSeconds == null ? null
      : Math.abs(estSeconds - target) <= Math.max(6, target * 0.35),
    cacheFirst: true,
    note: 'Voice bina video upload nahi hoga (owner rule)' };
}

/* ---------------- 7) Music + 8) SFX agents ---------------- */
const MUSIC_BY_PRESET = {
  devotional_golden: ['devotional instrumental veena', 'temple bells ambient instrumental'],
  emotional_soft: ['emotional piano instrumental', 'calm ambient instrumental'],
  comedy_pop: ['funny ukulele instrumental', 'playful comedy instrumental'],
  cinematic_drama: ['cinematic strings instrumental', 'dramatic piano instrumental'],
  clean_fact: ['upbeat corporate instrumental', 'light electronic instrumental'],
  vibrant_default: ['happy instrumental background', 'uplifting acoustic instrumental'],
};
function musicAgent(input, edit) {
  return { agent: 'factory_music',
    queries: [...new Set([...(input.musicQueries || []),
      ...(MUSIC_BY_PRESET[edit.preset] || MUSIC_BY_PRESET.vibrant_default)])],
    volume: edit.audio.musicVolume, duckRatio: edit.audio.duckRatio,
    duckUnderVoice: true, freeLicenseOnly: true,
    loudnorm: edit.audio.loudnorm, targetMeanDb: edit.audio.targetMeanDb };
}
function sfxAgent(cut, edit) {
  const punch = cut.timeline.find((s) => s.beat === 'punchline');
  const duration = cut.timeline.length
    ? cut.timeline[cut.timeline.length - 1].end : 0;
  // Placement: cut se halka pehle, paas wale merge, volume scale.
  const points = sound.planSfxPlacement({ cuts: cut.cuts, duration,
    punchAt: punch ? punch.start : null,
    baseVolume: edit.audio.sfxVolume });
  return { agent: 'factory_sound_fx', points,
    // Pehle Openverse free-license SFX (CC0/PD/BY/BY-SA, credit ke
    // saath); na mile toh generated fallback — copyright wala nahi.
    freeSfxSearch: 'openverse', generatedFallback: true,
    note: 'SFX halke rahenge, voice ke upar nahi' };
}

/* ---------------- 9) Colour + 10) Thumbnail agents ---------------- */
function colourAgent(edit) {
  return { agent: 'factory_colour', preset: edit.preset,
    label: edit.label, grade: edit.grade, vignette: edit.vignette,
    sharpen: edit.sharpen, denoise: edit.denoise, tier: edit.tier };
}
function thumbnailAgent(input, script) {
  const raw = clean(input.thumbnailText) || script.hook ||
    clean(input.title) || 'Dekho ye!';
  const text = wordsOf(raw).slice(0, 5).join(' ').slice(0, 42);
  return { agent: 'factory_thumbnail', text,
    words: wordsOf(text).length, verticalCover: '1080x1920',
    horizontalCover: '1280x720', bigText: true, highContrast: true,
    noWatermark: true };
}

/* ---------------- 11) Copyright agent ---------------- */
const FREE_LICENSE = /cc0|cc[ -]by|public domain|pixabay|pexels|mixkit|openverse|wikimedia|free/i;
function copyrightAgent(input) {
  const sources = [];
  const check = (kind, s) => {
    if (!s) return;
    const license = clean(s.license || s.licenseName || '');
    const source = clean(s.source || '');
    const knownFree = FREE_LICENSE.test(`${license} ${source}`) ||
      ['generated_original', 'code_animation', 'fresh_illustration',
        'own_upload'].includes(source);
    sources.push({ kind, source: source || null, license: license || null,
      title: clean(s.title) || null, credit: clean(s.credit) || null,
      sourcePage: s.sourcePage || null, knownFree,
      attribution: [source, s.credit, license, s.sourcePage]
        .filter(Boolean).join(' · ') || null });
  };
  check('background', input.background);
  (input.background?.scenes || []).forEach((s) => check('background_scene', s));
  check('music', input.music);
  check('clip', input.clip);
  const blocked = sources.filter((s) => !s.knownFree);
  return { agent: 'factory_copyright', sources,
    blocked: blocked.map((s) => ({ kind: s.kind, source: s.source,
      reason: 'license_unknown_free_confirm_karo' })),
    ok: blocked.length === 0,
    rules: ['sirf_clear_free_license', 'attribution_description_mein',
      'copied_script_audio_video_nahi', 'ai_disclosure'],
    note: 'License metadata check hai, legal guarantee nahi' };
}

/* ---------------- scene scoring / kamzor scene ---------------- */
function scoreScenes(plan) {
  const { script, casting, cut, caption } = plan.agents;
  return script.beats.map((b, i) => {
    const cast = casting.scenes[i] || {};
    const seg = cut.timeline[i] || {};
    let score = 100; const reasons = [];
    if (!cast.visualMatched) { score -= 30; reasons.push('visual_script_se_match_nahi'); }
    if (cast.repeatVisual) { score -= 15; reasons.push('visual_repeat'); }
    if (b.issues.includes('repeat_line')) { score -= 25; reasons.push('line_repeat'); }
    if (b.issues.includes('filler_line')) { score -= 25; reasons.push('filler_line'); }
    if (b.issues.includes('line_too_long_for_caption')) {
      score -= 15; reasons.push('line_lambi_caption_tutega');
    }
    if (b.issues.includes('hook_too_long')) { score -= 15; reasons.push('hook_lamba'); }
    if (seg.seconds > 9) { score -= 10; reasons.push('scene_bahut_lamba_cut_chahiye'); }
    if (seg.seconds < 1.2 && script.beats.length > 1) {
      score -= 10; reasons.push('scene_bahut_chhota');
    }
    const sceneChunks = caption.chunks.filter((c) => c.scene === i);
    if (b.words && !sceneChunks.length) {
      score -= 20; reasons.push('caption_nahi_bana');
    }
    score = Math.max(0, score);
    return { scene: i, beat: b.beat, line: b.line, score,
      weak: score < 70, reasons,
      remake: score < 70 ? {
        newVisualQuery: `${cast.visualQuery || 'people daily life'} different angle`,
        shortenLine: b.words > 14
          ? wordsOf(b.line).slice(0, 14).join(' ') : null,
        changeShot: cast.shot === 'close_up' ? 'wide' : 'close_up',
        addPunchCut: seg.seconds > 6,
      } : null };
  });
}

/* ---------------- poora plan: 12 agent ---------------- */
function planFactory(input = {}) {
  const seconds = Math.max(5, Number(input.seconds) || 45);
  const script = scriptAgent(input);
  const edit = editor.editPlan({ topic: input.topic, title: input.title,
    lines: script.lines, seconds, qualityTier: input.qualityTier,
    seed: input.seed || input.title || input.topic });
  const casting = castingAgent(input, script);
  const cut = cutAgent(input, script, edit);
  const caption = captionAgent(input, script, edit, cut);
  const director = { agent: 'factory_director', preset: edit.preset,
    label: edit.label, hook: script.hook, hookSeconds: edit.hookSeconds,
    pacing: edit.pacing, checklist: edit.checklist,
    rules: ['one_hero_per_scene', 'shot_changes_every_scene',
      'caption_safe_zones', 'small_subtitles', 'voice_plus_music_har_video',
      'no_watermark', 'remake_weak_scene'],
    inputKind: input.clip || input.fileName ? 'clip' : 'script' };
  const agents = { director, script, casting, cut, caption,
    voice: voiceAgent(input, script), music: musicAgent(input, edit),
    soundFx: sfxAgent(cut, edit), colour: colourAgent(edit),
    thumbnail: thumbnailAgent(input, script),
    copyright: copyrightAgent(input),
    finalVerify: { agent: 'factory_final_verify',
      gate: 'editor_qc_plus_5_verify_panel',
      passScore: input.qualityTier === 'premium' ? 75 : 65,
      remakeWeakScenes: true, maxRemakes: 1,
      blockOnCritical: true } };
  const plan = { factory: 'god_ai_editing_factory', version: 1,
    agentsUsed: FACTORY_IDS, agentCount: FACTORY_AGENTS.length,
    seconds, qualityTier: input.qualityTier === 'premium'
      ? 'premium' : 'normal', agents, edit };
  plan.sceneScores = scoreScenes(plan);
  plan.weakScenes = plan.sceneScores.filter((s) => s.weak);
  plan.planScore = plan.sceneScores.length
    ? Math.round(plan.sceneScores.reduce((a, s) => a + s.score, 0) /
        plan.sceneScores.length) : 0;
  plan.renderOpts = {
    stockQueries: [...new Set([...(input.stockQueries || []),
      ...casting.stockQueries])],
    musicQueries: agents.music.queries,
    hook: script.hook, thumbnailText: agents.thumbnail.text,
    scriptLines: script.lines,
  };
  return plan;
}

/** Plan ka chhota summary jo video meta / job result me jayega. */
function factorySummary(plan, extra = {}) {
  if (!plan) return null;
  return { factory: plan.factory, version: plan.version,
    agentsUsed: plan.agentsUsed, agentCount: plan.agentCount,
    preset: plan.agents.director.preset, planScore: plan.planScore,
    weakScenes: plan.weakScenes.map((s) => ({ scene: s.scene,
      score: s.score, reasons: s.reasons })),
    cuts: plan.agents.cut.cutCount,
    captionChunks: plan.agents.caption.chunkCount,
    copyrightOk: plan.agents.copyright.ok, ...extra };
}

/* ---------------- 12) Final verify + remake loop ---------------- */
/**
 * runFactory(input, deps)
 * deps.render(plan, attempt, remakeHints) -> video object
 *   (handlers render.renderVideo / editor.polishVideo deta hai)
 * deps.pack — verify panel ke liye content pack (optional)
 * Video file mile toh editor.qcGate + verify.verifyPanel sach me
 * chalta hai. Approved na ho aur remake mumkin ho toh EK remake
 * kamzor scene ke naye queries ke saath; behtar verify score rakho.
 * Render hi na mile toh planned_not_rendered — fake pass nahi.
 */
async function runFactory(input = {}, deps = {}) {
  const plan = planFactory(input);
  if (!plan.agents.copyright.ok && input.blockUnknownLicense) {
    return { ok: false, status: 'blocked_copyright_unknown_license',
      plan, factory: factorySummary(plan),
      blocker: 'copyright_license_unknown' };
  }
  if (typeof deps.render !== 'function') {
    return { ok: false, status: 'planned_not_rendered', plan,
      factory: factorySummary(plan),
      note: 'Plan ready hai, render function nahi mila — video nahi bana' };
  }
  const attempt = async (hints) => {
    const video = await deps.render(plan, hints);
    let qc = null; let panel = null;
    if (video && video.filePath) {
      qc = await editor.qcGate({ video, pack: deps.pack,
        qualityTier: input.qualityTier }).catch((e) => ({
          editor: 'god_ai_pro_editor', ok: false, pass: false, score: 0,
          issues: [], retryable: false,
          skipped: String(e.message || e).slice(0, 160) }));
      panel = verify.verifyPanel({ video, pack: deps.pack, qc,
        qualityTier: input.qualityTier });
    }
    return { video, qc, panel };
  };
  let best = await attempt(null);
  let remakes = 0;
  const weakHints = plan.weakScenes.map((s) => s.remake).filter(Boolean);
  const needsRemake = best.panel
    ? (!best.panel.approved && best.panel.retryable)
    : weakHints.length > 0;
  if (needsRemake && deps.allowRemake !== false) {
    const hints = {
      stockQueries: [...new Set([...weakHints.map((h) => h.newVisualQuery),
        ...plan.renderOpts.stockQueries,
        'cinematic people daily life', 'beautiful nature morning'])],
      musicQueries: plan.agents.music.queries,
      weakScenes: plan.weakScenes.map((s) => s.scene),
    };
    const retry = await attempt(hints).catch(() => null);
    if (retry && retry.video) {
      remakes = 1;
      const better = retry.panel && best.panel
        ? (retry.panel.approved && !best.panel.approved) ||
          retry.panel.score > best.panel.score
        : !best.video;
      if (better) best = retry;
    }
  }
  const approved = !!(best.panel && best.panel.approved);
  return { ok: !!best.video,
    status: approved ? 'verified_approved'
      : best.panel ? 'rendered_verify_not_approved' : 'rendered_unverified',
    plan, video: best.video, editorQc: best.qc, verify: best.panel,
    remakes, factory: factorySummary(plan, { remakes,
      verifyScore: best.panel ? best.panel.score : null,
      approved }) };
}

const factoryStatus = () => ({ factory: 'god_ai_editing_factory',
  version: 1, agentCount: FACTORY_AGENTS.length,
  agents: FACTORY_AGENTS.map((a) => ({ id: a.id, name: a.name,
    emoji: a.emoji, role: a.role, stage: a.stage })),
  flow: 'script/clip -> 12 factory agents plan -> render -> QC + ' +
    '5 verify panel -> kamzor scene ek remake -> distributor',
  renderConcurrency: 1,
  note: '12 specialist stage agent Maker lane ke andar chalte hain; ' +
    'bhaari render ek time par ek hi (free server safe). Planning ' +
    'rule-based hai, token nahi khata. Views ki guarantee nahi.' });

module.exports = { FACTORY_AGENTS, FACTORY_IDS, planFactory,
  runFactory, factorySummary, factoryStatus, scoreScenes,
  visualQueryFor, copyrightAgent };
