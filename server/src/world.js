'use strict';
/**
 * GOD AI World Engine (owner request, 26 Dec 2026 night: "sab kuch
 * daal do"). Script ke shabd padh kar scene me asli duniya banti hai:
 * characters (baby, old, girl, boy, family, friends, teacher,
 * doctor, police, farmer, shopkeeper, superhero, robot, alien,
 * ghost, astronaut), animals movement ke saath (dog, cat, cow,
 * horse, elephant, bird, fish, monkey), vehicles (car, bike, train,
 * plane, boat, traffic), places (village, mandir, school, office,
 * market, hospital, gym, wedding, birthday, beach, mountain,
 * jungle, desert, castle, palace, space, underwater), elements
 * (water, fire, smoke, festival lights), actions (walk, run, dance,
 * wave, clap, jump, fly, swim, eat, read...), emotions (happy, sad,
 * angry, surprised, love, fear, sleepy), lip-sync mouth, blinking
 * eyes, hands with fingers, hair/clothes movement, crowd, day-night,
 * soft shadows aur water reflections. Cartoon/anime style bhi.
 * Sab original code drawing hai, koi copied character/art nahi.
 * Honest: stylised 2.5D figures hain, photoreal insaan nahi.
 */
const cartoon = require('./cartoon');
const { rgb, lerpC, mulberry32 } = cartoon._internals;
const shadeC = (hex, k) => rgb(hex).map((v) =>
  Math.max(0, Math.min(255, Math.round(v * k))));

/* ---------------- detection: script -> world ---------------- */
const RULES = {
  characters: [
    ['tenali', /tenali|krishnadevaraya|vijayanagara|तेनाली/i],
    ['baby', /baby|bachcha|bachchi|shishu|बच्चा|शिशु/i],
    ['old', /buddha|buddhi|dada|dadi|nana|nani|buzurg|old man|old woman|दादा|दादी|बुजुर्ग/i],
    ['girl', /ladki|beti|girl|behen|meera|priya|ananya|kavya|isha|sneha|pooja|rani|बहन|लड़की|बेटी|मीरा/i],
    ['boy', /ladka|beta|boy|bhai|लड़का|बेटा|भाई/i],
    ['family', /family|parivar|ghar wale|mummy papa|maa baap|परिवार/i],
    ['friends', /dost|friends|yaar|दोस्त|sab (dance|naach|has|mile|nach)/i],
    ['teacher', /teacher|guru|master ji|शिक्षक|गुरु/i],
    ['doctor', /doctor|davaai|hospital|ilaaj|डॉक्टर|अस्पताल/i],
    ['police', /police|sipahi|thana|पुलिस/i],
    ['farmer', /kisan|farmer|khet me|किसान/i],
    ['shopkeeper', /dukaan|shopkeeper|dukan wala|दुकान/i],
    ['superhero', /superhero|super hero|shaktimaan|superpower|सुपरहीरो/i],
    ['robot', /robot|रोबोट/i],
    ['alien', /alien|ufo|dusri duniya ke log|एलियन/i],
    ['ghost', /bhoot|ghost|aatma|भूत|आत्मा/i],
    ['astronaut', /astronaut|antariksh yatri|अंतरिक्ष यात्री/i],
    ['crowd', /bheed|crowd|logon ki bheed|भीड़/i],
  ],
  animals: [
    ['dog', /kutta|dog|puppy|कुत्ता/i],
    ['cat', /billi|cat|kitten|बिल्ली/i],
    ['cow', /gaay|cow|गाय/i],
    ['horse', /ghoda|horse|घोड़ा/i],
    ['elephant', /haathi|elephant|हाथी/i],
    ['bird', /chidiya|pakshi|bird|tota|kabootar|चिड़िया|पक्षी/i],
    ['fish', /machhli|fish|मछली/i],
    ['monkey', /bandar|monkey|बंदर/i],
    ['camel', /oont|camel|ऊंट/i],
    ['butterfly', /titli|butterfly|तितली/i],
  ],
  vehicles: [
    ['car', /\bcar\b|gaadi|गाड़ी/i],
    ['bike', /bike|motorcycle|बाइक/i],
    ['train', /train|station|platform|ट्रेन/i],
    ['plane', /plane|hawai jahaz|flight|हवाई जहाज/i],
    ['boat', /naav|boat|ship|jahaz|नाव/i],
    ['auto', /auto rickshaw|rickshaw|रिक्शा/i],
    ['cycle', /cycle|bicycle|साइकिल/i],
    ['rocket', /rocket|रॉकेट/i],
    ['ufo', /ufo|udan tashtari/i],
  ],
  places: [
    ['mandir', /mandir|temple|aarti|मंदिर|आरती/i],
    ['school', /school|class|padhai|स्कूल/i],
    ['office', /office|boss|meeting|ऑफिस/i],
    ['market', /market|bazaar|dukaan|बाज़ार|दुकान/i],
    ['hospital', /hospital|doctor|अस्पताल/i],
    ['gym', /gym|exercise|workout|kasrat|जिम/i],
    ['wedding', /shaadi|wedding|baraat|शादी|बारात/i],
    ['birthday', /birthday|janamdin|जन्मदिन/i],
    ['beach', /beach|samundar kinara|समुद्र/i],
    ['mountain', /pahad|mountain|पहाड़/i],
    ['village', /gaon|village|गांव/i],
    ['jungle', /jangal|jungle|forest|जंगल/i],
    ['desert', /registan|desert|रेगिस्तान/i],
    ['castle', /castle|kila|किला/i],
    ['palace', /palace|mahal|महल/i],
    ['space', /space|antariksh|chaand par|mars|अंतरिक्ष/i],
    ['underwater', /underwater|paani ke andar|samundar ke andar/i],
    ['kitchen', /kitchen|rasoi|रसोई/i],
    ['farm', /khet|farm|fasal|खेत/i],
  ],
  elements: [
    ['water', /paani|nadi|talaab|jheel|water|river|पानी|नदी/i],
    ['fire', /\baag\b|\bfire\b|jala diya|jal gayi|आग/i],
    ['smoke', /dhuaan|smoke|धुआं/i],
    ['festival_lights', /diwali|festival|tyohar|roshni|lights|दिवाली|त्योहार/i],
    ['traffic', /traffic|jam|signal|ट्रैफिक/i],
    ['magic', /magic|jaadu|jadui|जादू/i],
    ['rain', /baarish|rain|बारिश/i],
    ['snow', /barf|snow|बर्फ/i],
  ],
};
const ACTIONS = [
  ['dance', /dance|naach|naacha|नाच/i],
  ['run', /daud|bhaag|run|running|दौड़|भाग/i],
  ['fly', /ud gaya|udaan|fly|flying|उड़/i],
  ['swim', /tair|swim|swimming|तैर/i],
  ['jump', /kood|jump|uchhal|कूद/i],
  ['clap', /taali|clap|ताली/i],
  ['wave', /haath hilaya|wave|bye/i],
  ['eat', /khaya|khana kha|eat|eating|खाया/i],
  ['read', /padha|padhai|read|reading|kitab|पढ़ा/i],
  ['sleep', /so gaya|neend|sleep|सो गया|नींद/i],
  ['cry', /roya|aansu|cry|रोया|आंसू/i],
  ['laugh', /hasa|hansi|laugh|हंसा|हंसी/i],
  ['walk', /chala|chal pada|walk|walking|चला/i],
];
const EMOTIONS = [
  ['angry', /gussa|naraz|angry|गुस्सा/i],
  ['surprised', /hairan|surprise|chaunk|हैरान/i],
  ['love', /mohabbat|ishq|love you|मोहब्बत/i],
  ['fear', /dar gaya|darr|fear|scared|डर/i],
  ['sad', /dukh|udaas|sad|aansu|दुख|उदास/i],
  ['sleepy', /neend|thaka|sleepy|नींद/i],
  ['happy', /khushi|muskura|happy|jeet|खुशी/i],
];
function detectWorld(text, context = '') {
  const s = String(text || '');
  const ctx = String(context || '');
  const pick = (rules, src) => rules.filter(([, re]) => re.test(src))
    .map(([id]) => id);
  let characters = pick(RULES.characters, s);
  // Tenali kahani me 'buddhi' matlab akal hai, buddhi-aurat nahi.
  if (characters.includes('tenali')) {
    characters = characters.filter((c) => c !== 'old' && c !== 'girl');
  }
  const animals = pick(RULES.animals, s);
  const vehicles = pick(RULES.vehicles, s);
  let places = pick(RULES.places, s);
  if (!places.length) places = pick(RULES.places, ctx).slice(0, 1);
  const elements = pick(RULES.elements, s);
  const action = (ACTIONS.find(([, re]) => re.test(s)) || ['walk'])[0];
  const emotion = (EMOTIONS.find(([, re]) => re.test(s)) || ['neutral'])[0];
  let timeOfDay = 'day';
  if (/raat|andhera|chand|taare|night|रात/i.test(s)) timeOfDay = 'night';
  else if (/shaam|sunset|dusk|शाम/i.test(s)) timeOfDay = 'dusk';
  else if (/subah|sunrise|dawn|सुबह/i.test(s)) timeOfDay = 'dawn';
  let weather = null;
  if (elements.includes('rain')) weather = 'rain';
  else if (elements.includes('snow')) weather = 'snow';
  else if (/toofan|storm/i.test(s)) weather = 'rain';
  let styleMode = 'realistic';
  if (/anime/i.test(s + ctx)) styleMode = 'anime';
  else if (/cartoon/i.test(s + ctx)) styleMode = 'cartoon';
  // Bheed wali jagah par crowd apne aap.
  const crowd = characters.includes('crowd')
    || places.some((p) => ['market', 'wedding', 'school'].includes(p))
    || elements.includes('festival_lights')
    || vehicles.includes('train');
  if (places.includes('beach') && !elements.includes('water')) {
    elements.push('water');
  }
  if ((places.includes('underwater') || vehicles.includes('boat'))
    && !elements.includes('water')) elements.push('water');
  if (places.includes('space') && !vehicles.includes('rocket')
    && !characters.includes('astronaut')) vehicles.push('rocket');
  // Format: live / podcast / news / exam / series / product ad.
  const all = `${s} ${ctx}`;
  let format = 'short';
  if (/\blive\b|live stream|live aao/i.test(all)) format = 'live';
  else if (/podcast|baatcheet|interview/i.test(all)) format = 'podcast';
  else if (/news|khabar|breaking|samachar|खबर/i.test(all)) format = 'news';
  else if (/exam|pariksha|question|quiz|परीक्षा/i.test(all)) format = 'exam';
  else if (/episode|part\s*\d|series|kahani.*aage|sequel/i.test(all)) {
    format = 'series';
  }
  const epMatch = all.match(/(?:episode|part)\s*(\d{1,3})/i);
  const productAd = /product|offer|discount|price|kharido|buy now|shop|course|app download|उत्पाद/i
    .test(all);
  if (productAd && !elements.includes('magic')) {
    // Product ad me hero product + price badge foreground me aata hai.
  }
  // Music beat: action/emotion se tempo, dance/camera beat par sync.
  const bpm = action === 'dance' ? 124 : action === 'run' ? 140
    : emotion === 'sad' || emotion === 'sleepy' ? 72
      : emotion === 'happy' || emotion === 'love' ? 112 : 96;
  return { characters, animals, vehicles, places, elements, action,
    emotion, timeOfDay, weather, styleMode, crowd, format,
    episode: epMatch ? Number(epMatch[1]) : 1, productAd, bpm,
    lipSync: true, blink: true };
}
function worldStatus() {
  const ids = (r) => r.map(([id]) => id);
  return { engine: 'god_ai_world_engine',
    characters: ids(RULES.characters), animals: ids(RULES.animals),
    vehicles: ids(RULES.vehicles), places: ids(RULES.places),
    elements: ids(RULES.elements), actions: ids(ACTIONS),
    emotions: ids(EMOTIONS),
    formats: ['short', 'live', 'podcast', 'news', 'exam', 'series',
      'product_ad', 'festival', 'birthday'],
    features: ['lip_sync_mouth', 'blinking_eyes', 'hands_with_fingers',
      'music_beat_sync', 'format_overlays_live_podcast_news_exam',
      'hair_clothes_movement', 'crowd', 'day_night', 'soft_shadows',
      'water_reflections', 'camera_action_moves', 'weather_rain_snow',
      'cartoon_anime_modes', 'magic_superhero_robot_alien_ghost',
      'space_underwater_jungle_desert_castle_palace'],
    honestNote: 'stylised 2.5D code figures with movement, not photoreal humans' };
}

/* ---------------- drawing helpers ---------------- */
const OUTLINE = '#1d2433';
function softShadow(cv, x, y, rx) {
  for (let i = 3; i >= 1; i--) {
    cv.ellipse(x + rx * 0.14, y, rx * (0.5 + i * 0.24),
      rx * 0.16 * (0.5 + i * 0.24), rgb('#000000'), 0.09);
  }
  return 3;
}
function hand(cv, x, y, s, skin, t, phase) {
  cv.circle(x, y, 4.6 * s, rgb(skin));
  for (let f = 0; f < 4; f++) { // ungliyaan
    const a = -0.9 + f * 0.55 + Math.sin(t * 6 + phase + f) * 0.12;
    cv.line(x, y, x + Math.sin(a) * 7 * s, y + Math.cos(a) * 7 * s,
      1.9 * s, rgb(skin));
  }
  return 5;
}
function face(cv, x, y, r, o) {
  const { t, emotion, speaking, styleMode, skin } = o;
  const blink = (Math.sin(t * 0.9 + (o.phase || 0)) > 0.985) ? 0.12 : 1;
  const eyeR = r * (styleMode === 'anime' ? 0.17 : 0.105);
  for (const side of [-1, 1]) {
    const ex = x + side * r * 0.36; const ey = y - r * 0.08;
    if (styleMode === 'anime') {
      cv.ellipse(ex, ey, eyeR, eyeR * 1.5 * blink, rgb('#20242e'));
      cv.circle(ex - eyeR * 0.35, ey - eyeR * 0.55, eyeR * 0.42, rgb('#ffffff'));
      cv.circle(ex + eyeR * 0.3, ey + eyeR * 0.5, eyeR * 0.26, rgb('#9fd8ff'));
    } else {
      cv.ellipse(ex, ey, eyeR * 1.25, eyeR * 1.35 * blink, rgb('#ffffff'));
      cv.circle(ex, ey, eyeR * 0.72 * blink + 0.4, rgb('#20242e'));
      cv.circle(ex - eyeR * 0.25, ey - eyeR * 0.3, eyeR * 0.24, rgb('#ffffff'));
    }
    const browY = ey - r * 0.34 + (emotion === 'angry' ? r * 0.1 : 0)
      - (emotion === 'surprised' ? r * 0.12 : 0);
    const tilt = emotion === 'angry' ? side * r * 0.13
      : emotion === 'sad' ? -side * r * 0.1 : 0;
    cv.line(ex - r * 0.17, browY + tilt, ex + r * 0.17, browY - tilt,
      Math.max(1.4, r * 0.07), rgb('#2a2118'));
  }
  cv.line(x, y + r * 0.08, x - r * 0.05, y + r * 0.3,
    Math.max(1.2, r * 0.05), shadeC(skin, 0.72)); // naak
  // Lip-sync: bolte waqt munh syllable rhythm par khulta-band hota hai,
  // beech me chhote pause. Emotion se munh ka shape badalta hai.
  const cyc = (t * 2.6 + (o.phase || 0)) % 1;
  const pause = cyc > 0.82 ? 0.12 : 1;
  const open = speaking
    ? (0.16 + 0.84 * Math.abs(Math.sin(t * 11 + (o.phase || 0) * 3))) * pause
    : 0.08;
  const my = y + r * 0.52;
  if (emotion === 'surprised' || emotion === 'fear') {
    cv.ellipse(x, my, r * 0.17, r * 0.24 * (0.5 + open), rgb('#7a2e2e'));
  } else if (emotion === 'sad' || emotion === 'angry') {
    cv.ellipse(x, my + r * 0.1, r * 0.3, r * 0.16, shadeC(skin, 0.9));
    for (let i = 0; i <= 6; i++) {
      const a = Math.PI * (1.15 + 0.7 * i / 6);
      cv.circle(x + Math.cos(a) * r * 0.3, my + r * 0.16 + Math.sin(a) * r * 0.18,
        Math.max(1.3, r * 0.055), rgb('#8a3a2e'));
    }
  } else {
    const mw = r * (emotion === 'happy' || emotion === 'love' ? 0.42 : 0.34);
    cv.ellipse(x, my, mw, r * 0.3 * open + 1, rgb('#7a2e2e'));
    if (open > 0.35) {
      cv.rect(x - mw * 0.72, my - r * 0.3 * open, mw * 1.44,
        r * 0.13 * open + 1, rgb('#ffffff')); // daant
      cv.ellipse(x, my + r * 0.16 * open, mw * 0.5, r * 0.1 * open,
        rgb('#e56b7a')); // jeebh
    }
  }
  cv.circle(x - r * 0.62, y + r * 0.34, r * 0.17, rgb('#ff9d76'),
    emotion === 'love' ? 0.75 : 0.42);
  cv.circle(x + r * 0.62, y + r * 0.34, r * 0.17, rgb('#ff9d76'),
    emotion === 'love' ? 0.75 : 0.42);
  let n = 16;
  if (emotion === 'sad') { // aansu
    for (const side of [-1, 1]) {
      const dy = ((t * 26 + side * 9) % 26);
      cv.ellipse(x + side * r * 0.38, y + r * 0.14 + dy, 2.6, 4.2,
        rgb('#7dd3fc'), 0.85 - dy / 40);
      n++;
    }
  }
  if (emotion === 'love') {
    for (let i = 0; i < 3; i++) {
      const hx = x - r + i * r + Math.sin(t * 3 + i * 2) * 4;
      const hy = y - r * 1.15 - ((t * 14 + i * 11) % 20);
      cv.circle(hx - 3.4, hy, 4.4, rgb('#e11d48'), 0.9);
      cv.circle(hx + 3.4, hy, 4.4, rgb('#e11d48'), 0.9);
      cv.polygon([[hx - 7.4, hy + 1.5], [hx + 7.4, hy + 1.5], [hx, hy + 11]],
        rgb('#e11d48'), 0.9);
      n += 3;
    }
  }
  if (emotion === 'sleepy') {
    for (let i = 0; i < 3; i++) {
      const zx = x + r * 0.8 + i * 9; const zy = y - r * 0.9 - i * 10
        - Math.sin(t * 2 + i) * 2;
      const zs = 4 + i * 2;
      cv.line(zx - zs, zy - zs, zx + zs, zy - zs, 2, rgb('#93c5fd'));
      cv.line(zx + zs, zy - zs, zx - zs, zy + zs, 2, rgb('#93c5fd'));
      cv.line(zx - zs, zy + zs, zx + zs, zy + zs, 2, rgb('#93c5fd'));
      n += 3;
    }
  }
  if (emotion === 'angry') { // gussa nishan
    const ax = x + r * 0.85; const ay = y - r * 0.85;
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 + 0.4;
      cv.line(ax, ay, ax + Math.cos(a) * 9, ay + Math.sin(a) * 9, 3,
        rgb('#ef4444'));
      n++;
    }
  }
  return n;
}
const LOOKS = {
  baby: { h: 0.52, head: 1.45, skin: '#f6c79b', hair: '#2a2118',
    top: '#f9a8d4', bottom: '#fde68a' },
  old: { h: 0.92, head: 1, skin: '#e0a878', hair: '#e5e7eb',
    top: '#d6c7a8', bottom: '#8a7a5e', bent: true, stick: true },
  girl: { h: 0.96, head: 1.05, skin: '#f2b880', hair: '#241a12',
    top: '#db2777', bottom: '#7c3aed', dress: true, longHair: true },
  boy: { h: 0.9, head: 1.05, skin: '#e8a86e', hair: '#1d1d2e',
    top: '#2563eb', bottom: '#1e3a5f', cap: '#dc2626' },
  teacher: { h: 1, head: 1, skin: '#eab086', hair: '#2a2118',
    top: '#0f766e', bottom: '#334155', glasses: true, book: true },
  doctor: { h: 1, head: 1, skin: '#f2b880', hair: '#1d1d2e',
    top: '#f8fafc', bottom: '#475569', coat: true },
  police: { h: 1.02, head: 1, skin: '#d99a68', hair: '#14141f',
    top: '#8a6d3b', bottom: '#5e4a26', policeCap: true },
  farmer: { h: 0.98, head: 1, skin: '#c98a5a', hair: '#2a2118',
    top: '#e8e0cc', bottom: '#7d8a4a', turban: '#f59e0b', tool: true },
  shopkeeper: { h: 0.98, head: 1, skin: '#eab086', hair: '#2a2118',
    top: '#b45309', bottom: '#44403c', apron: true },
  superhero: { h: 1.05, head: 1, skin: '#f2b880', hair: '#1d1d2e',
    top: '#2563eb', bottom: '#dc2626', cape: '#dc2626', mask: true },
  robot: { h: 1, head: 1.1, skin: '#cbd5e1', hair: '#94a3b8',
    top: '#94a3b8', bottom: '#64748b', robot: true },
  alien: { h: 0.94, head: 1.5, skin: '#86efac', hair: '#22c55e',
    top: '#a855f7', bottom: '#7c3aed', alien: true },
  ghost: { h: 1, head: 1.15, skin: '#eef2ff', hair: '#e0e7ff',
    top: '#e0e7ff', bottom: '#c7d2fe', ghost: true },
  astronaut: { h: 1, head: 1.25, skin: '#f2b880', hair: '#2a2118',
    top: '#f1f5f9', bottom: '#e2e8f0', helmet: true },
  tenali: { h: 1, head: 1, skin: '#e8a86e', hair: '#2a2118',
    top: '#fff3d6', bottom: '#f7f0dc', turban: '#e8590c',
    mustache: true, tilak: true },
  person: { h: 1, head: 1, skin: '#eab086', hair: '#241a12',
    top: '#059669', bottom: '#334155' },
};
/** Ek character figure: walk/run/dance/wave/clap/jump/fly pose,
 * lip-sync face, haath-ungli, baal/kapde movement, soft shadow. */
function drawFigure(cv, x, groundY, hPx, kind, o = {}) {
  const look = LOOKS[kind] || LOOKS.person;
  const t = o.t || 0; const phase = o.phase || 0;
  const action = o.action || 'walk';
  const emotion = o.emotion || 'neutral';
  const flip = o.flip ? -1 : 1;
  const H = hPx * look.h;
  const speed = action === 'run' ? 13 : action === 'dance' ? 9 : 6.5;
  const swing = Math.sin(t * speed + phase);
  let bob = Math.abs(Math.sin(t * speed + phase)) * H * 0.03;
  if (action === 'dance') bob = Math.abs(Math.sin(t * 9 + phase)) * H * 0.09;
  if (action === 'jump') bob = Math.abs(Math.sin(t * 5 + phase)) * H * 0.22;
  if (action === 'fly' || kind === 'ghost' || kind === 'superhero') {
    bob = H * 0.34 + Math.sin(t * 2.6 + phase) * H * 0.05;
  }
  if (action === 'sleep' || emotion === 'sleepy') bob = Math.sin(t * 1.6 + phase) * 2;
  const lean = (action === 'run' ? 0.16 : look.bent ? 0.2 : 0.03) * flip;
  const hipY = groundY - bob - H * 0.46;
  const shoulderY = hipY - H * 0.34;
  const headR = H * 0.145 * look.head;
  const headX = x + lean * H * 0.5;
  const headY = shoulderY - headR * 1.12;
  let n = softShadow(cv, x, groundY + 3, H * 0.3);
  const alpha = look.ghost ? 0.72 : 1;
  const legSwing = action === 'dance' ? swing * H * 0.1
    : action === 'fly' || kind === 'ghost' ? H * 0.05 : swing * H * 0.16;
  // Cape peeche lehrata hua (superhero / hawa).
  if (look.cape) {
    const wave = Math.sin(t * 7 + phase) * H * 0.06;
    cv.polygon([[x, shoulderY], [x - flip * H * 0.52, shoulderY + H * 0.1 + wave],
      [x - flip * H * 0.44, hipY + H * 0.34 + wave], [x, hipY + H * 0.2]],
    rgb(look.cape), 0.95);
    n++;
  }
  // Pair (legs) + joote.
  if (!look.ghost) {
    for (const side of [-1, 1]) {
      const fx = x + side * H * 0.09 + (side > 0 ? legSwing : -legSwing);
      const fy = groundY - bob - Math.max(0, side > 0 ? -swing : swing) * H * 0.05;
      cv.line(x + side * H * 0.08, hipY, fx, fy, H * 0.085,
        rgb(look.bottom), alpha);
      cv.ellipse(fx + flip * H * 0.035, fy, H * 0.075, H * 0.032,
        rgb('#263238'), alpha);
      n += 2;
    }
  }
  // Dress / coat / ghost body.
  if (look.dress) {
    const hem = Math.sin(t * 6 + phase) * H * 0.045; // kapda lehrata hai
    cv.polygon([[x - H * 0.17, shoulderY], [x + H * 0.17, shoulderY],
      [x + H * 0.3 + hem, hipY + H * 0.3], [x - H * 0.3 + hem, hipY + H * 0.3]],
    rgb(look.top), alpha);
    cv.polygon([[x - H * 0.3 + hem, hipY + H * 0.3],
      [x + H * 0.3 + hem, hipY + H * 0.3],
      [x + H * 0.26 + hem, hipY + H * 0.36],
      [x - H * 0.26 + hem, hipY + H * 0.36]], shadeC(look.top, 0.72), alpha);
    n += 2;
  } else if (look.ghost) {
    const pts = [[x - H * 0.2, shoulderY], [x + H * 0.2, shoulderY],
      [x + H * 0.24, hipY + H * 0.34]];
    for (let i = 0; i <= 5; i++) {
      pts.push([x + H * 0.24 - i * H * 0.096,
        hipY + H * 0.34 + (i % 2 ? H * 0.07 : 0)
        + Math.sin(t * 5 + i + phase) * 3]);
    }
    pts.push([x - H * 0.24, hipY + H * 0.34]);
    cv.polygon(pts, rgb(look.top), alpha); n++;
  } else {
    const hem = Math.sin(t * 6.5 + phase) * H * 0.02;
    cv.polygon([[x - H * 0.19, shoulderY], [x + H * 0.19, shoulderY],
      [x + H * 0.17 + hem, hipY + H * 0.06],
      [x - H * 0.17 + hem, hipY + H * 0.06]], rgb(look.top), alpha);
    cv.polygon([[x - H * 0.19, shoulderY], [x - H * 0.05, shoulderY],
      [x - H * 0.06 + hem, hipY + H * 0.06],
      [x - H * 0.17 + hem, hipY + H * 0.06]], shadeC(look.top, 0.78), alpha);
    n += 2;
  }
  if (look.apron) {
    cv.rect(x - H * 0.13, shoulderY + H * 0.08, H * 0.26, H * 0.3,
      rgb('#f5f0e6'), alpha); n++;
  }
  if (look.coat) { // doctor: laal cross + stethoscope
    cv.rect(x - H * 0.035, shoulderY + H * 0.1, H * 0.07, H * 0.2, rgb('#dc2626'));
    cv.rect(x - H * 0.1, shoulderY + H * 0.165, H * 0.2, H * 0.07, rgb('#dc2626'));
    for (let i = 0; i <= 8; i++) {
      const a = Math.PI * (0.1 + 0.8 * i / 8);
      cv.circle(x + Math.cos(a) * H * 0.13,
        shoulderY + H * 0.06 + Math.sin(a) * H * 0.17, 2.2, rgb('#334155'));
    }
    cv.circle(x + H * 0.13, shoulderY + H * 0.24, H * 0.045, rgb('#94a3b8'));
    n += 11;
  }
  if (look.mask) {
    cv.ellipse(headX, headY - headR * 0.12, headR * 0.95, headR * 0.42,
      rgb('#1e3a8a'));
    cv.circle(x, shoulderY + H * 0.14, H * 0.075, rgb('#facc15'));
    n += 2;
  }
  if (look.robot) {
    cv.rect(x - H * 0.12, shoulderY + H * 0.08, H * 0.24, H * 0.16,
      rgb('#334155'));
    for (let i = 0; i < 3; i++) {
      cv.circle(x - H * 0.07 + i * H * 0.07, shoulderY + H * 0.16, 3,
        rgb(['#ef4444', '#22c55e', '#38bdf8'][i]));
    }
    n += 4;
  }
  // Baahen (arms) action ke hisab se + haath.
  const armPose = (side) => {
    const sx = x + side * H * 0.19; const sy = shoulderY + H * 0.05;
    let hx; let hy;
    if (action === 'dance') {
      hx = sx + side * H * 0.24;
      hy = sy - H * 0.3 + Math.sin(t * 9 + phase + side) * H * 0.09;
    } else if (action === 'wave' && side > 0) {
      hx = sx + H * 0.2 + Math.sin(t * 10 + phase) * H * 0.07;
      hy = sy - H * 0.34;
    } else if (action === 'clap') {
      hx = x + side * H * 0.05 + Math.sin(t * 12 + phase) * side * H * 0.05;
      hy = shoulderY + H * 0.2;
    } else if (action === 'fly' || kind === 'superhero') {
      hx = sx + flip * H * 0.3; hy = sy - H * 0.12 + side * H * 0.08;
    } else if (action === 'read' || look.book) {
      hx = x + side * H * 0.13; hy = shoulderY + H * 0.26;
    } else if (action === 'eat' && side > 0) {
      hx = headX + H * 0.1;
      hy = headY + headR * 0.55 + Math.sin(t * 4 + phase) * H * 0.03;
    } else {
      hx = sx + side * H * 0.06 + (side > 0 ? -legSwing : legSwing) * 0.8;
      hy = hipY + H * 0.02;
    }
    cv.line(sx, sy, hx, hy, H * 0.07, rgb(look.top), alpha);
    cv.line(sx + (hx - sx) * 0.55, sy + (hy - sy) * 0.55, hx, hy,
      H * 0.055, rgb(look.skin), alpha);
    n += 2 + hand(cv, hx, hy, H / 120, look.skin, t, phase + side);
    return [hx, hy];
  };
  armPose(-1); const handR = armPose(1);
  if (look.book || action === 'read') {
    cv.polygon([[x - H * 0.17, shoulderY + H * 0.2],
      [x, shoulderY + H * 0.15], [x, shoulderY + H * 0.36],
      [x - H * 0.17, shoulderY + H * 0.41]], rgb('#ffffff'));
    cv.polygon([[x + H * 0.17, shoulderY + H * 0.2],
      [x, shoulderY + H * 0.15], [x, shoulderY + H * 0.36],
      [x + H * 0.17, shoulderY + H * 0.41]], rgb('#fef3c7'));
    n += 2;
  }
  if (look.stick) {
    cv.line(handR[0], handR[1], handR[0] + flip * H * 0.06, groundY - bob,
      3.4, rgb('#7d5a3b')); n++;
  }
  if (look.tool) { // kisan ka auzaar
    cv.line(handR[0], handR[1], handR[0] + flip * H * 0.2,
      handR[1] - H * 0.16, 3.4, rgb('#7d5a3b'));
    for (let i = 0; i < 5; i++) {
      const a = -0.4 + i * 0.35;
      cv.line(handR[0] + flip * H * 0.2, handR[1] - H * 0.16,
        handR[0] + flip * H * 0.2 + Math.cos(a) * H * 0.09 * flip,
        handR[1] - H * 0.16 + Math.sin(a) * H * 0.09, 2.6, rgb('#cbd5e1'));
    }
    n += 6;
  }
  // Sir + baal movement.
  if (look.longHair) {
    for (let i = 0; i < 7; i++) {
      const hx = headX - headR * 0.85 + i * headR * 0.28;
      const sway = Math.sin(t * 5 + phase + i * 0.8) * H * 0.035;
      cv.line(hx, headY - headR * 0.5, hx + sway - flip * H * 0.04,
        shoulderY + H * 0.24, headR * 0.3, rgb(look.hair), alpha);
      n++;
    }
  }
  cv.circle(headX, headY, headR, rgb(look.skin), alpha);
  cv.ellipse(headX - headR * 0.34, headY - headR * 0.36, headR * 0.42,
    headR * 0.3, rgb('#ffffff'), 0.22); // smooth shading highlight
  n += 2;
  if (look.robot) {
    cv.rect(headX - headR, headY - headR, headR * 2, headR * 1.9,
      rgb('#cbd5e1'));
    cv.line(headX, headY - headR, headX, headY - headR * 1.55, 3,
      rgb('#64748b'));
    cv.circle(headX, headY - headR * 1.62, headR * 0.18,
      rgb(Math.sin(t * 6 + phase) > 0 ? '#ef4444' : '#7f1d1d'));
    cv.circle(headX - headR * 0.4, headY - headR * 0.15, headR * 0.2,
      rgb('#38bdf8'));
    cv.circle(headX + headR * 0.4, headY - headR * 0.15, headR * 0.2,
      rgb('#38bdf8'));
    cv.rect(headX - headR * 0.42, headY + headR * 0.42, headR * 0.84,
      headR * 0.16, rgb('#334155'));
    return n + 7;
  }
  if (look.alien) {
    cv.ellipse(headX - headR * 0.38, headY - headR * 0.1, headR * 0.3,
      headR * 0.46, rgb('#111827'));
    cv.ellipse(headX + headR * 0.38, headY - headR * 0.1, headR * 0.3,
      headR * 0.46, rgb('#111827'));
    cv.circle(headX - headR * 0.46, headY - headR * 0.3, headR * 0.09,
      rgb('#ffffff'));
    cv.circle(headX + headR * 0.3, headY - headR * 0.3, headR * 0.09,
      rgb('#ffffff'));
    cv.ellipse(headX, headY + headR * 0.55, headR * 0.16, headR * 0.08,
      rgb('#166534'));
    return n + 5;
  }
  // Baal (hair) hawa me lehrate hue.
  for (let i = 0; i < 6; i++) {
    const a = Math.PI * (1.02 + i / 5 * 0.96);
    const sway = Math.sin(t * 6 + phase + i) * headR * 0.09;
    cv.line(headX + Math.cos(a) * headR * 0.92,
      headY + Math.sin(a) * headR * 0.92,
      headX + Math.cos(a) * headR * 1.08 + sway - flip * headR * 0.12,
      headY + Math.sin(a) * headR * 1.08 - headR * 0.12,
      headR * 0.34, rgb(look.hair), alpha);
    n++;
  }
  if (look.cap) {
    cv.ellipse(headX, headY - headR * 0.62, headR * 1.02, headR * 0.5,
      rgb(look.cap));
    cv.ellipse(headX + flip * headR * 0.95, headY - headR * 0.42,
      headR * 0.55, headR * 0.16, shadeC(look.cap, 0.75));
    n += 2;
  }
  if (look.policeCap) {
    cv.rect(headX - headR, headY - headR * 1.05, headR * 2, headR * 0.55,
      rgb('#3f3a26'));
    cv.ellipse(headX + flip * headR * 0.8, headY - headR * 0.48,
      headR * 0.6, headR * 0.15, rgb('#26221a'));
    cv.circle(headX, headY - headR * 0.78, headR * 0.2, rgb('#facc15'));
    cv.circle(x - H * 0.11, shoulderY + H * 0.12, H * 0.045, rgb('#facc15'));
    n += 4;
  }
  if (look.turban) {
    cv.ellipse(headX, headY - headR * 0.66, headR * 1.18, headR * 0.66,
      rgb(look.turban));
    cv.ellipse(headX + headR * 0.3, headY - headR * 1.02, headR * 0.5,
      headR * 0.34, shadeC(look.turban, 0.85));
    n += 2;
  }
  if (look.helmet) {
    cv.circle(headX, headY, headR * 1.32, rgb('#bae6fd'), 0.34);
    cv.ellipse(headX - headR * 0.5, headY - headR * 0.62, headR * 0.42,
      headR * 0.2, rgb('#ffffff'), 0.65);
    n += 2;
  }
  n += face(cv, headX, headY, headR, { t, emotion,
    speaking: o.speaking, styleMode: o.styleMode, skin: look.skin,
    phase });
  if (look.mustache) {
    for (const sd of [-1, 1]) {
      cv.line(headX, headY + headR * 0.38, headX + sd * headR * 0.52,
        headY + headR * 0.46, Math.max(2, headR * 0.13), rgb('#2a2118'));
    }
    n += 2;
  }
  if (look.tilak) {
    cv.line(headX, headY - headR * 0.62, headX, headY - headR * 0.34,
      Math.max(1.6, headR * 0.11), rgb('#ffffff'));
    n++;
  }
  if (look.glasses) {
    for (const side of [-1, 1]) {
      cv.ellipse(headX + side * headR * 0.36, headY - headR * 0.08,
        headR * 0.3, headR * 0.3, rgb('#111827'), 0.18);
    }
    cv.line(headX - headR * 0.1, headY - headR * 0.1,
      headX + headR * 0.1, headY - headR * 0.1, 2, rgb('#111827'));
    n += 3;
  }
  if (o.styleMode === 'cartoon') { // bold outline feel
    cv.ellipse(headX, headY, headR * 1.04, headR * 1.04, rgb(OUTLINE), 0.1);
    n++;
  }
  return n;
}

/* ---------------- animals (movement ke saath) ---------------- */
function drawAnimal(cv, kind, x, groundY, s, o = {}) {
  const t = o.t || 0; const phase = o.phase || 0;
  const flip = o.flip ? -1 : 1;
  let n = softShadow(cv, x, groundY + 2, 34 * s);
  const gait = Math.sin(t * 9 + phase);
  const bob = Math.abs(Math.sin(t * 9 + phase)) * 3 * s;
  const leg = (lx, ph, len, col, w = 5) => {
    const fx = x + lx * s + Math.sin(t * 9 + phase + ph) * 10 * s * flip;
    cv.line(x + lx * s, groundY - len * s - bob, fx, groundY, w * s, rgb(col));
    n++;
  };
  const body = (w, h, cy, col) => {
    cv.ellipse(x, groundY - cy * s - bob, w * s, h * s, rgb(col));
    cv.ellipse(x - w * 0.3 * s, groundY - (cy + h * 0.4) * s - bob,
      w * 0.45 * s, h * 0.4 * s, rgb('#ffffff'), 0.18);
    n += 2;
  };
  const head = (hx, hy, r, col) => {
    cv.circle(x + hx * s * flip, groundY - hy * s - bob, r * s, rgb(col));
    cv.circle(x + (hx + r * 0.35) * s * flip, groundY - (hy + r * 0.25) * s - bob,
      Math.max(1.6, r * 0.16 * s), rgb('#14141f'));
    cv.circle(x + (hx + r * 0.42) * s * flip,
      groundY - (hy + r * 0.38) * s - bob, Math.max(1, r * 0.07 * s),
      rgb('#ffffff'));
    n += 3;
  };
  if (kind === 'dog' || kind === 'cat') {
    const col = kind === 'dog' ? '#c98a5a' : '#8a8f98';
    leg(-22, 0, 26, col); leg(-14, Math.PI, 26, col);
    leg(16, Math.PI, 26, col); leg(24, 0, 26, col);
    body(34, 17, 38, col);
    if (kind === 'cat') {
      for (let i = 0; i < 4; i++) {
        cv.line(x + (-18 + i * 11) * s, groundY - 52 * s - bob,
          x + (-14 + i * 11) * s, groundY - 30 * s - bob, 3.4 * s,
          rgb('#5e646e'));
        n++;
      }
    } else {
      cv.ellipse(x - 8 * s, groundY - 42 * s - bob, 12 * s, 9 * s,
        rgb('#8a5a34')); n++;
    }
    const wag = Math.sin(t * (kind === 'dog' ? 14 : 5) + phase) * 12 * s;
    cv.line(x - 32 * s * flip, groundY - 46 * s - bob,
      x - 48 * s * flip, groundY - (kind === 'cat' ? 78 : 62) * s - bob + wag,
      5 * s, rgb(col)); n++;
    head(38, 52, 15, col);
    for (const side of [-1, 1]) { // kaan
      cv.polygon([[x + (34 + side * 7) * s * flip, groundY - 64 * s - bob],
        [x + (40 + side * 9) * s * flip, groundY - 80 * s - bob],
        [x + (44 + side * 4) * s * flip, groundY - 62 * s - bob]],
      rgb(kind === 'dog' ? '#8a5a34' : col));
      n++;
    }
    cv.ellipse(x + 50 * s * flip, groundY - 46 * s - bob, 8 * s, 6 * s,
      rgb(kind === 'dog' ? '#e8c39a' : '#c9ced6'));
    cv.circle(x + 56 * s * flip, groundY - 49 * s - bob, 3 * s, rgb('#14141f'));
    if (kind === 'dog') { // jeebh bahar, khushi
      cv.ellipse(x + 52 * s * flip, groundY - 38 * s - bob, 4.5 * s,
        7 * s, rgb('#e56b7a')); n++;
    } else { // moonchh (whiskers)
      for (let i = 0; i < 3; i++) {
        cv.line(x + 48 * s * flip, groundY - (46 - i * 3) * s - bob,
          x + 66 * s * flip, groundY - (50 - i * 5) * s - bob, 1.4,
          rgb('#e5e7eb'));
        n++;
      }
    }
    n += 2;
  } else if (kind === 'cow' || kind === 'horse' || kind === 'camel') {
    const col = kind === 'cow' ? '#f2ede4' : kind === 'horse' ? '#8a5a34' : '#d9a85e';
    const gallop = kind === 'horse';
    leg(-30, 0, 44, col, 6); leg(-20, Math.PI, 44, col, 6);
    leg(22, Math.PI, 44, col, 6); leg(32, 0, 44, col, 6);
    body(44, 22, 62, col);
    if (kind === 'cow') {
      for (const [sx, sy, sr] of [[-18, 68, 13], [8, 56, 10], [24, 72, 8]]) {
        cv.ellipse(x + sx * s, groundY - sy * s - bob, sr * s, sr * 0.7 * s,
          rgb('#5e4632')); n++;
      }
      cv.ellipse(x - 6 * s, groundY - 38 * s - bob, 13 * s, 8 * s,
        rgb('#f2b8c6')); n++; // than (udder)
    }
    if (kind === 'camel') {
      cv.ellipse(x - 8 * s, groundY - 88 * s - bob, 17 * s, 13 * s, rgb(col));
      cv.ellipse(x + 14 * s, groundY - 86 * s - bob, 14 * s, 11 * s, rgb(col));
      n += 2;
    }
    const neckTop = kind === 'horse' ? 104 : 92;
    cv.line(x + 38 * s * flip, groundY - 72 * s - bob,
      x + 56 * s * flip, groundY - neckTop * s - bob, 15 * s, rgb(col));
    head(64, neckTop + 4, 14, col);
    cv.ellipse(x + 76 * s * flip, groundY - (neckTop - 2) * s - bob,
      10 * s, 7 * s, shadeC(col, 0.85)); n++;
    if (kind === 'cow') {
      for (const side of [-1, 1]) {
        cv.line(x + (58 + side * 6) * s * flip, groundY - 104 * s - bob,
          x + (52 + side * 16) * s * flip, groundY - 116 * s - bob, 4 * s,
          rgb('#e8dcc4')); n++;
      }
      cv.circle(x + 52 * s * flip, groundY - 82 * s - bob, 5 * s,
        rgb('#facc15')); n++; // ghanti
    }
    if (kind === 'horse') { // ayaal (mane) hawa me
      for (let i = 0; i < 7; i++) {
        const mx = x + (40 + i * 3) * s * flip;
        const my = groundY - (78 + i * 4.4) * s - bob;
        cv.line(mx, my, mx - flip * (14 + Math.sin(t * 8 + i) * 4) * s,
          my + 16 * s, 5 * s, rgb('#3a2614')); n++;
      }
    }
    const tailWag = Math.sin(t * 6 + phase) * 8 * s;
    cv.line(x - 42 * s * flip, groundY - 76 * s - bob,
      x - 52 * s * flip + tailWag, groundY - 34 * s - bob, 5 * s,
      rgb(kind === 'cow' ? '#5e4632' : '#3a2614')); n++;
    if (gallop) { // daud ki dhool
      for (let i = 0; i < 5; i++) {
        cv.circle(x - (30 + i * 13) * s * flip,
          groundY - 4 * s - (i % 3) * 4 * s, (5 + i * 2) * s,
          rgb('#d9c39a'), 0.32 - i * 0.045); n++;
      }
    }
  } else if (kind === 'elephant') {
    leg(-34, 0, 40, '#8a93a5', 11); leg(-16, Math.PI, 40, '#7d8698', 11);
    leg(20, Math.PI, 40, '#8a93a5', 11); leg(38, 0, 40, '#7d8698', 11);
    body(54, 34, 72, '#98a2b5');
    head(58, 88, 26, '#98a2b5');
    const earFlap = Math.sin(t * 3.4 + phase) * 5 * s;
    cv.ellipse(x + 44 * s * flip, groundY - 88 * s - bob, 20 * s + earFlap,
      26 * s, rgb('#7d8698'));
    cv.ellipse(x + 46 * s * flip, groundY - 88 * s - bob, 13 * s,
      18 * s, rgb('#b8c0cf')); n += 2;
    for (let i = 0; i < 9; i++) { // soondh lehrati hui
      const p = i / 8;
      cv.circle(x + (80 + Math.sin(p * 2.4 + t * 2.6 + phase) * 9) * s * flip,
        groundY - (84 - p * 52) * s - bob, (8 - p * 3.4) * s, rgb('#8a93a5'));
      n++;
    }
    cv.line(x + 72 * s * flip, groundY - 66 * s - bob,
      x + 92 * s * flip, groundY - 56 * s - bob, 5 * s, rgb('#fff7e0')); n++;
    cv.line(x - 52 * s * flip, groundY - 88 * s - bob,
      x - 60 * s * flip, groundY - 48 * s - bob, 4.4 * s, rgb('#7d8698')); n++;
  } else if (kind === 'monkey') {
    const jump = Math.abs(Math.sin(t * 5.5 + phase)) * 26 * s;
    const gy = groundY - jump;
    leg(-12, 0, 30, '#8a5a34'); leg(12, Math.PI, 30, '#8a5a34');
    cv.ellipse(x, gy - 48 * s, 24 * s, 28 * s, rgb('#a86a3a'));
    cv.ellipse(x, gy - 44 * s, 15 * s, 19 * s, rgb('#e8c39a'));
    for (const side of [-1, 1]) {
      const hx = x + side * 34 * s;
      const hy = gy - 84 * s + Math.sin(t * 5.5 + phase + side) * 12 * s;
      cv.line(x + side * 18 * s, gy - 64 * s, hx, hy, 7 * s, rgb('#8a5a34'));
      cv.circle(hx, hy, 6 * s, rgb('#e8c39a')); n += 2;
    }
    for (let i = 0; i < 12; i++) { // ghumti poonchh
      const a = i / 11 * Math.PI * 1.7 + Math.sin(t * 4 + phase) * 0.4;
      cv.circle(x - 22 * s - Math.cos(a) * 20 * s,
        gy - 52 * s - Math.sin(a) * 22 * s, 3.6 * s, rgb('#8a5a34')); n++;
    }
    cv.circle(x, gy - 88 * s, 19 * s, rgb('#a86a3a'));
    cv.circle(x - 20 * s, gy - 90 * s, 8 * s, rgb('#e8c39a'));
    cv.circle(x + 20 * s, gy - 90 * s, 8 * s, rgb('#e8c39a'));
    cv.ellipse(x, gy - 84 * s, 14 * s, 12 * s, rgb('#f2d5ae'));
    n += face(cv, x, gy - 88 * s, 15 * s, { t, emotion: o.emotion || 'happy',
      speaking: false, skin: '#f2d5ae', phase }) + 6;
  } else if (kind === 'bird' || kind === 'butterfly') {
    const flyY = groundY - 150 * s + Math.sin(t * 3 + phase) * 14 * s;
    const flap = Math.sin(t * (kind === 'bird' ? 11 : 16) + phase);
    if (kind === 'bird') {
      cv.ellipse(x, flyY, 24 * s, 13 * s, rgb('#38bdf8'));
      cv.circle(x + 22 * s * flip, flyY - 8 * s, 10 * s, rgb('#7dd3fc'));
      cv.polygon([[x + 30 * s * flip, flyY - 9 * s],
        [x + 44 * s * flip, flyY - 4 * s],
        [x + 29 * s * flip, flyY - 1 * s]], rgb('#f59e0b'));
      cv.circle(x + 24 * s * flip, flyY - 11 * s, 2.6 * s, rgb('#14141f'));
      cv.polygon([[x - 4 * s, flyY - 4 * s],
        [x - 30 * s, flyY - (26 + flap * 20) * s],
        [x + 10 * s, flyY + 4 * s]], rgb('#2563eb'));
      cv.polygon([[x - 22 * s * flip, flyY + 2 * s],
        [x - 44 * s * flip, flyY + 12 * s],
        [x - 20 * s * flip, flyY + 12 * s]], rgb('#1d4ed8'));
      n += 6;
    } else {
      for (const side of [-1, 1]) {
        const wx = x + side * (12 + flap * 7) * s;
        cv.ellipse(wx, flyY - 9 * s, 15 * s, 10 * s, rgb('#f472b6'), 0.92);
        cv.ellipse(wx, flyY + 8 * s, 12 * s, 8 * s, rgb('#c084fc'), 0.92);
        cv.circle(wx, flyY - 9 * s, 4 * s, rgb('#fde68a'));
        n += 3;
      }
      cv.ellipse(x, flyY, 4.4 * s, 15 * s, rgb('#3a2a4a')); n++;
    }
  } else if (kind === 'fish') {
    const swimY = groundY - 26 * s + Math.sin(t * 3.4 + phase) * 8 * s;
    const wig = Math.sin(t * 10 + phase) * 7 * s;
    cv.ellipse(x, swimY, 30 * s, 14 * s, rgb('#fb923c'));
    cv.polygon([[x - 26 * s * flip, swimY],
      [x - 46 * s * flip, swimY - 15 * s + wig],
      [x - 46 * s * flip, swimY + 15 * s + wig]], rgb('#ea580c'));
    cv.polygon([[x - 2 * s, swimY - 12 * s], [x + 10 * s, swimY - 24 * s],
      [x + 16 * s, swimY - 10 * s]], rgb('#ea580c'));
    cv.circle(x + 18 * s * flip, swimY - 4 * s, 3.6 * s, rgb('#14141f'));
    cv.circle(x + 19 * s * flip, swimY - 5.4 * s, 1.4 * s, rgb('#ffffff'));
    for (let i = 0; i < 3; i++) {
      cv.line(x + (2 - i * 9) * s * flip, swimY - 11 * s,
        x + (-3 - i * 9) * s * flip, swimY + 11 * s, 2.6 * s, rgb('#fff7ed'), 0.8);
      n++;
    }
    for (let i = 0; i < 4; i++) { // bulbulay
      const by = swimY - 16 * s - ((t * 22 + i * 13 + phase * 7) % 44) * s;
      cv.circle(x + 30 * s * flip + Math.sin(t * 5 + i) * 4 * s, by,
        (2.4 + i) * s, rgb('#e0f2fe'), 0.75); n++;
    }
    n += 6;
  }
  return n;
}

/* ---------------- vehicles ---------------- */
function wheel(cv, x, y, r, t, speed) {
  cv.circle(x, y, r, rgb('#14181f'));
  cv.circle(x, y, r * 0.55, rgb('#cbd5e1'));
  for (let i = 0; i < 4; i++) {
    const a = t * speed + i * Math.PI / 2;
    cv.line(x, y, x + Math.cos(a) * r * 0.52, y + Math.sin(a) * r * 0.52,
      Math.max(1.6, r * 0.14), rgb('#64748b'));
  }
  return 6;
}
function drawVehicle(cv, kind, x, groundY, s, o = {}) {
  const t = o.t || 0; const flip = o.flip ? -1 : 1;
  let n = 0;
  if (kind === 'car' || kind === 'auto') {
    n += softShadow(cv, x, groundY + 3, 62 * s);
    const col = kind === 'car' ? '#2563eb' : '#16a34a';
    cv.polygon([[x - 62 * s, groundY - 16 * s], [x - 58 * s, groundY - 38 * s],
      [x + 52 * s, groundY - 40 * s], [x + 64 * s, groundY - 22 * s],
      [x + 62 * s, groundY - 12 * s]], rgb(col));
    if (kind === 'car') {
      cv.polygon([[x - 36 * s, groundY - 40 * s], [x - 18 * s, groundY - 66 * s],
        [x + 26 * s, groundY - 66 * s], [x + 44 * s, groundY - 40 * s]],
      rgb('#3b82f6'));
      cv.rect(x - 14 * s, groundY - 62 * s, 24 * s, 20 * s, rgb('#bae6fd'));
      cv.rect(x + 14 * s, groundY - 62 * s, 20 * s, 20 * s, rgb('#bae6fd'));
      cv.line(x - 8 * s, groundY - 60 * s, x + 6 * s, groundY - 44 * s,
        3 * s, rgb('#ffffff'), 0.65); // sheeshe ki chamak
      n += 4;
    } else {
      cv.polygon([[x - 34 * s, groundY - 40 * s], [x - 22 * s, groundY - 70 * s],
        [x + 30 * s, groundY - 70 * s], [x + 40 * s, groundY - 40 * s]],
      rgb('#14532d'));
      cv.rect(x - 16 * s, groundY - 66 * s, 38 * s, 24 * s, rgb('#fef3c7'));
      n += 2;
    }
    cv.circle(x + 60 * s * flip, groundY - 28 * s, 6 * s, rgb('#fde68a'));
    cv.polygon([[x + 64 * s * flip, groundY - 30 * s],
      [x + 118 * s * flip, groundY - 14 * s],
      [x + 118 * s * flip, groundY + 2 * s]], rgb('#fde68a'), 0.22);
    n += wheel(cv, x - 38 * s, groundY - 10 * s, 14 * s, t, 9 * flip);
    n += wheel(cv, x + 40 * s, groundY - 10 * s, 14 * s, t, 9 * flip);
    if (kind === 'auto') n += wheel(cv, x + 58 * s, groundY - 8 * s, 11 * s, t, 9);
    n += 3;
  } else if (kind === 'bike' || kind === 'cycle') {
    n += softShadow(cv, x, groundY + 2, 48 * s);
    const col = kind === 'bike' ? '#dc2626' : '#0f766e';
    n += wheel(cv, x - 40 * s, groundY - 18 * s, 18 * s, t, 11 * flip);
    n += wheel(cv, x + 42 * s, groundY - 18 * s, 18 * s, t, 11 * flip);
    cv.line(x - 40 * s, groundY - 18 * s, x - 6 * s, groundY - 46 * s, 5 * s, rgb(col));
    cv.line(x - 6 * s, groundY - 46 * s, x + 34 * s, groundY - 50 * s, 5 * s, rgb(col));
    cv.line(x + 34 * s, groundY - 50 * s, x + 42 * s, groundY - 18 * s, 5 * s, rgb(col));
    cv.line(x - 6 * s, groundY - 46 * s, x + 6 * s, groundY - 18 * s, 5 * s, rgb(col));
    cv.rect(x - 24 * s, groundY - 56 * s, 30 * s, 8 * s, rgb('#263238'));
    cv.line(x + 34 * s, groundY - 50 * s, x + 28 * s, groundY - 66 * s, 4 * s, rgb('#334155'));
    n += 7;
    // Chalane wala (rider) helmet ke saath.
    n += drawFigure(cv, x - 2 * s, groundY - 52 * s, 86 * s, 'boy',
      { t, phase: o.phase, action: 'walk', emotion: 'happy',
        speaking: false, styleMode: o.styleMode });
    cv.ellipse(x - 2 * s, groundY - 52 * s - 86 * s * 0.9 * 0.82,
      15 * s, 12 * s, rgb('#f59e0b')); n++;
  } else if (kind === 'train') {
    const ty = groundY - 8 * s;
    for (let c = 0; c < 3; c++) {
      const cx = x + (c - 1) * 118 * s;
      cv.rect(cx - 54 * s, ty - 62 * s, 108 * s, 52 * s,
        rgb(c === 0 ? '#b91c1c' : '#1d4ed8'));
      cv.rect(cx - 54 * s, ty - 62 * s, 108 * s, 12 * s, rgb('#f8fafc'));
      for (let wI = 0; wI < 4; wI++) {
        cv.rect(cx - 44 * s + wI * 26 * s, ty - 44 * s, 18 * s, 20 * s,
          rgb('#bae6fd'));
      }
      cv.rect(cx - 54 * s, ty - 18 * s, 108 * s, 7 * s, rgb('#facc15'));
      n += wheel(cv, cx - 34 * s, ty - 4 * s, 10 * s, t, 12);
      n += wheel(cv, cx + 34 * s, ty - 4 * s, 10 * s, t, 12);
      n += 7;
    }
    cv.line(x - 190 * s, ty + 7 * s, x + 190 * s, ty + 7 * s, 4 * s, rgb('#475569'));
    for (let i = 0; i < 14; i++) {
      cv.line(x - 182 * s + i * 28 * s, ty + 2 * s,
        x - 182 * s + i * 28 * s, ty + 13 * s, 5 * s, rgb('#7d5a3b'));
      n++;
    }
    for (let i = 0; i < 5; i++) { // dhuaan
      cv.circle(x - 150 * s - i * 16 * s,
        ty - 76 * s - i * 9 * s - Math.sin(t * 4 + i) * 3 * s,
        (8 + i * 3.4) * s, rgb('#e5e7eb'), 0.5 - i * 0.07); n++;
    }
    n++;
  } else if (kind === 'plane' || kind === 'rocket' || kind === 'ufo') {
    const fy = groundY - 330 * s + Math.sin(t * 2.2 + (o.phase || 0)) * 10 * s;
    if (kind === 'plane') {
      cv.ellipse(x, fy, 74 * s, 17 * s, rgb('#f1f5f9'));
      cv.polygon([[x - 58 * s, fy - 6 * s], [x - 82 * s, fy - 40 * s],
        [x - 44 * s, fy - 12 * s]], rgb('#2563eb'));
      cv.polygon([[x - 6 * s, fy + 8 * s], [x + 22 * s, fy + 40 * s],
        [x + 38 * s, fy + 8 * s]], rgb('#3b82f6'));
      for (let i = 0; i < 7; i++) {
        cv.circle(x - 34 * s + i * 15 * s, fy - 5 * s, 4.4 * s, rgb('#7dd3fc'));
      }
      for (let i = 0; i < 6; i++) { // safed lakeer (contrail)
        cv.ellipse(x - (86 + i * 26) * s, fy + 8 * s + i * 2 * s,
          (16 + i * 5) * s, (5 + i) * s, rgb('#ffffff'), 0.4 - i * 0.05);
      }
      n += 16;
    } else if (kind === 'rocket') {
      const shake = Math.sin(t * 30) * 1.6 * s;
      cv.ellipse(x + shake, fy, 24 * s, 58 * s, rgb('#f1f5f9'));
      cv.polygon([[x - 24 * s + shake, fy - 34 * s],
        [x + shake, fy - 84 * s], [x + 24 * s + shake, fy - 34 * s]],
      rgb('#dc2626'));
      cv.circle(x + shake, fy - 18 * s, 11 * s, rgb('#38bdf8'));
      cv.polygon([[x - 22 * s + shake, fy + 26 * s],
        [x - 44 * s + shake, fy + 58 * s], [x - 14 * s + shake, fy + 52 * s]],
      rgb('#dc2626'));
      cv.polygon([[x + 22 * s + shake, fy + 26 * s],
        [x + 44 * s + shake, fy + 58 * s], [x + 14 * s + shake, fy + 52 * s]],
      rgb('#dc2626'));
      const flame = (34 + Math.sin(t * 24) * 9) * s;
      cv.polygon([[x - 14 * s + shake, fy + 54 * s],
        [x + 14 * s + shake, fy + 54 * s], [x + shake, fy + 54 * s + flame]],
      rgb('#f59e0b'));
      cv.polygon([[x - 8 * s + shake, fy + 54 * s],
        [x + 8 * s + shake, fy + 54 * s],
        [x + shake, fy + 54 * s + flame * 0.62]], rgb('#fde68a'));
      n += 7;
    } else {
      cv.ellipse(x, fy, 62 * s, 17 * s, rgb('#94a3b8'));
      cv.ellipse(x, fy - 13 * s, 30 * s, 19 * s, rgb('#bae6fd'), 0.85);
      for (let i = 0; i < 6; i++) {
        cv.circle(x - 48 * s + i * 19 * s, fy + 8 * s, 4.6 * s,
          rgb(Math.sin(t * 7 + i * 1.6) > 0 ? '#facc15' : '#ef4444'));
      }
      cv.polygon([[x - 26 * s, fy + 14 * s], [x + 26 * s, fy + 14 * s],
        [x + 48 * s, fy + 104 * s], [x - 48 * s, fy + 104 * s]],
      rgb('#a5f3fc'), 0.2);
      n += 9;
    }
  } else if (kind === 'boat') {
    const by = groundY - 18 * s + Math.sin(t * 2.6 + (o.phase || 0)) * 5 * s;
    const tilt = Math.sin(t * 2.6 + (o.phase || 0)) * 4 * s;
    cv.polygon([[x - 66 * s, by], [x + 66 * s, by],
      [x + 42 * s, by + 30 * s], [x - 42 * s, by + 30 * s]], rgb('#92400e'));
    cv.rect(x - 66 * s, by - 7 * s + tilt * 0.2, 132 * s, 9 * s, rgb('#b45309'));
    cv.line(x, by - 6 * s, x, by - 86 * s, 5 * s, rgb('#7d5a3b'));
    cv.polygon([[x + 4 * s, by - 84 * s], [x + 4 * s, by - 14 * s],
      [x + 52 * s + Math.sin(t * 3.4) * 5 * s, by - 16 * s]], rgb('#fff7ed'));
    cv.polygon([[x - 4 * s, by - 76 * s], [x - 4 * s, by - 14 * s],
      [x - 40 * s, by - 16 * s]], rgb('#fde68a'));
    cv.polygon([[x, by - 86 * s], [x + 24 * s, by - 80 * s],
      [x, by - 72 * s]], rgb('#dc2626'));
    for (let i = 0; i < 6; i++) { // lehren
      cv.ellipse(x - 70 * s + i * 28 * s,
        by + 36 * s + Math.sin(t * 4 + i * 1.4) * 3 * s, 15 * s, 4 * s,
        rgb('#e0f2fe'), 0.75); n++;
    }
    n += 6;
  }
  return n;
}

/* ---------------- places / elements / formats ---------------- */
function drawPlace(cv, place, t, seed, pro) {
  const W = cv.designW || 360; const H = cv.designH || 640; const horizon = H * 0.544;
  const rnd = mulberry32(seed + place.length * 977);
  let n = 0;
  const building = (x, w, h, col, roof) => {
    cv.rect(x - w / 2, horizon - h, w, h, rgb(col));
    cv.polygon([[x - w / 2 - 8, horizon - h], [x, horizon - h - 34],
      [x + w / 2 + 8, horizon - h]], rgb(roof));
    for (let r = 0; r < Math.floor(h / 34); r++) {
      for (let c = 0; c < Math.max(2, Math.floor(w / 30)); c++) {
        cv.rect(x - w / 2 + 10 + c * 30, horizon - h + 14 + r * 34,
          16, 20, rgb((r + c) % 3 ? '#fde68a' : '#bae6fd'), 0.92);
        n++;
      }
    }
    cv.rect(x - 11, horizon - 42, 22, 42, rgb('#5e3a26'));
    n += 3;
  };
  if (place === 'mandir') {
    building(180, 120, 86, '#f2d5a0', '#b33a3a');
    cv.polygon([[138, horizon - 118], [180, horizon - 218],
      [222, horizon - 118]], rgb('#e8b06a'));
    for (let i = 0; i < 5; i++) {
      cv.line(146 + i * 4, horizon - 128 - i * 18,
        214 - i * 4, horizon - 128 - i * 18, 3, rgb('#b45309')); n++;
    }
    cv.circle(180, horizon - 226, 9, rgb('#facc15'));
    const flagWave = Math.sin(t * 6) * 5;
    cv.line(180, horizon - 226, 180, horizon - 258, 3, rgb('#7d5a3b'));
    cv.polygon([[180, horizon - 258], [212, horizon - 250 + flagWave],
      [180, horizon - 240]], rgb('#f97316'));
    for (const bx of [128, 232]) { // ghanti
      const sway = Math.sin(t * 4.4 + bx) * 6;
      cv.line(bx, horizon - 96, bx + sway, horizon - 72, 2.4, rgb('#7d5a3b'));
      cv.ellipse(bx + sway, horizon - 64, 10, 13, rgb('#facc15'));
      n += 2;
    }
    n += 6;
  } else if (place === 'school') {
    building(180, 190, 118, '#f7e3c3', '#b33a3a');
    cv.rect(126, horizon - 158, 108, 26, rgb('#1d4ed8'));
    for (let i = 0; i < 6; i++) {
      cv.rect(136 + i * 16, horizon - 150, 10, 10, rgb('#ffffff'), 0.9); n++;
    }
    cv.line(180, horizon - 152, 180, horizon - 212, 3.4, rgb('#475569'));
    const fw = Math.sin(t * 5) * 4;
    cv.polygon([[180, horizon - 212], [222, horizon - 204 + fw],
      [180, horizon - 192]], rgb('#f97316'));
    cv.rect(180, horizon - 192, 42, 9, rgb('#ffffff'));
    cv.polygon([[180, horizon - 183], [222, horizon - 178 + fw],
      [180, horizon - 172]], rgb('#16a34a'));
    n += 6;
  } else if (place === 'office') {
    for (const [x, w, h] of [[92, 86, 190], [180, 104, 240], [272, 82, 168]]) {
      cv.rect(x - w / 2, horizon - h, w, h, rgb('#7d9dbd'));
      for (let r = 0; r < Math.floor(h / 26); r++) {
        for (let c = 0; c < Math.floor(w / 22); c++) {
          cv.rect(x - w / 2 + 7 + c * 22, horizon - h + 10 + r * 26,
            14, 16, rgb((r * 3 + c) % 4 ? '#dbeafe' : '#fde68a'), 0.94);
          n++;
        }
      }
      cv.line(x - w / 2 + 8, horizon - h + 8, x + w / 2 - 18, horizon - 30,
        7, rgb('#ffffff'), 0.22); n += 2;
    }
  } else if (place === 'hospital') {
    building(180, 180, 132, '#f8fafc', '#0d9488');
    cv.rect(168, horizon - 196, 24, 62, rgb('#dc2626'));
    cv.rect(149, horizon - 177, 62, 24, rgb('#dc2626'));
    cv.circle(180, horizon - 165, 44, rgb('#ef4444'), 0.14);
    n += 3;
  } else if (place === 'market') {
    for (let i = 0; i < 3; i++) {
      const x = 66 + i * 114;
      cv.rect(x - 48, horizon - 74, 96, 74, rgb(['#f7e3c3', '#fde68a', '#fbcfe8'][i]));
      for (let sIdx = 0; sIdx < 6; sIdx++) { // rang-biranga shamiana
        cv.polygon([[x - 56 + sIdx * 19, horizon - 74],
          [x - 37 + sIdx * 19, horizon - 74],
          [x - 42 + sIdx * 19, horizon - 52],
          [x - 60 + sIdx * 19, horizon - 52]],
        rgb(sIdx % 2 ? '#ffffff' : ['#dc2626', '#2563eb', '#16a34a'][i]));
        n++;
      }
      for (let g = 0; g < 8; g++) { // saaman / phal sabzi
        cv.circle(x - 36 + g * 11, horizon - 26 - (g % 3) * 7, 6.4,
          rgb(['#f97316', '#22c55e', '#ef4444', '#facc15'][g % 4]));
        n++;
      }
      cv.rect(x - 44, horizon - 18, 88, 18, rgb('#92400e')); n += 2;
    }
  } else if (place === 'gym') {
    building(180, 170, 104, '#e2e8f0', '#334155');
    for (const side of [-1, 1]) { // dumbbell
      const x = 180 + side * 118; const y = horizon - 34;
      cv.line(x - 30, y, x + 30, y, 7, rgb('#334155'));
      for (const dx of [-34, -24, 24, 34]) {
        cv.rect(x + dx - 6, y - 22, 12, 44, rgb('#1f2937')); n++;
      }
      n++;
    }
  } else if (place === 'wedding') {
    for (const x of [70, 290]) {
      cv.rect(x - 7, horizon - 168, 14, 168, rgb('#b45309'));
      cv.circle(x, horizon - 176, 13, rgb('#facc15')); n += 2;
    }
    cv.rect(58, horizon - 182, 244, 20, rgb('#be185d'));
    for (let i = 0; i < 16; i++) { // phoolon ki mala
      const x = 70 + i * 14.6;
      const y = horizon - 158 + Math.sin(i / 15 * Math.PI) * 26;
      cv.circle(x, y, 7, rgb(i % 2 ? '#f59e0b' : '#f472b6')); n++;
    }
    for (let i = 0; i < 24; i++) { // girte phool
      const x = (rnd() * W + t * 12) % W;
      const y = horizon - 150 + ((rnd() * 190 + t * 34) % 190);
      cv.ellipse(x, y, 5, 3.4, rgb(i % 2 ? '#fbcfe8' : '#fde68a'), 0.9); n++;
    }
  } else if (place === 'birthday') {
    for (let i = 0; i < 12; i++) { // gubbare
      const x = 26 + i * 29 + Math.sin(t * 2.4 + i * 1.7) * 6;
      const y = 118 + (i % 3) * 34 + Math.cos(t * 2 + i) * 7;
      const col = ['#ef4444', '#3b82f6', '#22c55e', '#f59e0b', '#ec4899'][i % 5];
      cv.ellipse(x, y, 17, 21, rgb(col), 0.94);
      cv.ellipse(x - 6, y - 8, 5.4, 8, rgb('#ffffff'), 0.55);
      cv.line(x, y + 21, x + Math.sin(t * 3 + i) * 6, y + 58, 1.6,
        rgb('#e5e7eb'), 0.8);
      n += 3;
    }
    for (let i = 0; i < 30; i++) { // confetti
      const x = (rnd() * W + t * 20) % W;
      const y = (rnd() * 420 + t * 46) % 460;
      cv.rect(x, y, 6, 3.4,
        rgb(['#ef4444', '#facc15', '#38bdf8', '#4ade80'][i % 4]), 0.92);
      n++;
    }
  } else if (place === 'beach') {
    cv.rect(0, horizon - 26, W, 86, rgb('#38bdf8'), 0.88);
    for (let i = 0; i < 9; i++) {
      const y = horizon - 16 + i * 10;
      for (let x = -20; x < W + 20; x += 44) {
        cv.ellipse(x + Math.sin(t * 3 + i + x * 0.05) * 9, y, 24, 4.4,
          rgb('#e0f2fe'), 0.66 - i * 0.045); n++;
      }
    }
    cv.ellipse(180, H - 26, 300, 92, rgb('#f2d492'));
    cv.polygon([[52, horizon + 96], [118, horizon + 52], [184, horizon + 96],
      [150, horizon + 88], [118, horizon + 100], [86, horizon + 88]],
    rgb('#dc2626'));
    cv.line(118, horizon + 74, 128, horizon + 142, 5, rgb('#7d5a3b'));
    n += 3;
  } else if (place === 'mountain') {
    for (const [x, h, w] of [[60, 210, 210], [190, 268, 250], [316, 196, 200]]) {
      cv.polygon([[x - w / 2, horizon], [x, horizon - h], [x + w / 2, horizon]],
        rgb('#5e7d8a'));
      cv.polygon([[x, horizon - h], [x + w / 2, horizon], [x + 18, horizon]],
        rgb('#47616e'));
      cv.polygon([[x - 30, horizon - h + 52], [x, horizon - h],
        [x + 30, horizon - h + 52], [x + 12, horizon - h + 42],
        [x, horizon - h + 58], [x - 13, horizon - h + 42]],
      rgb('#ffffff'), 0.96);
      n += 3;
    }
  } else if (place === 'jungle') {
    for (let i = 0; i < (pro ? 15 : 10); i++) {
      const x = 14 + i * 24 + rnd() * 12;
      const h = 150 + rnd() * 130;
      cv.rect(x - 6, horizon - h * 0.45, 12, h * 0.45, rgb('#5e4632'));
      for (let b = 0; b < 6; b++) {
        cv.circle(x + (rnd() - 0.5) * 56, horizon - h * 0.45 - rnd() * h * 0.5,
          22 + rnd() * 22, shadeC('#1d6b45', 0.75 + rnd() * 0.6), 0.96);
        n++;
      }
      cv.line(x + 16, horizon - h, x + 26 + Math.sin(t * 2.4 + i) * 7,
        horizon - h * 0.42, 3, rgb('#2e7a55')); n += 2; // bel (vine)
    }
  } else if (place === 'desert') {
    for (const [y, col] of [[horizon - 34, '#e8bd76'], [horizon + 26, '#d9a85e'],
      [horizon + 108, '#c2913f']]) {
      cv.ellipse(70, y + 56, 250, 62, rgb(col));
      cv.ellipse(310, y + 66, 240, 58, shadeC(col, 0.92)); n += 2;
    }
    for (const x of [52, 312]) { // cactus
      cv.rect(x - 8, horizon - 74, 16, 92, rgb('#2e7a45'));
      cv.rect(x - 30, horizon - 52, 12, 38, rgb('#2e7a45'));
      cv.rect(x - 30, horizon - 52, 24, 12, rgb('#2e7a45'));
      cv.rect(x + 18, horizon - 64, 12, 42, rgb('#2e7a45'));
      cv.rect(x + 6, horizon - 64, 24, 12, rgb('#2e7a45'));
      cv.circle(x, horizon - 80, 7, rgb('#f472b6')); n += 6;
    }
  } else if (place === 'castle' || place === 'palace') {
    const col = place === 'castle' ? '#9aa3b2' : '#f2d5a0';
    const roof = place === 'castle' ? '#475569' : '#be185d';
    building(180, 150, 132, col, roof);
    for (const x of [86, 274]) {
      cv.rect(x - 30, horizon - 196, 60, 196, rgb(col));
      cv.polygon([[x - 40, horizon - 196], [x, horizon - 268],
        [x + 40, horizon - 196]], rgb(roof));
      cv.line(x, horizon - 268, x, horizon - 298, 3, rgb('#475569'));
      cv.polygon([[x, horizon - 298],
        [x + 34, horizon - 290 + Math.sin(t * 5 + x) * 4],
        [x, horizon - 280]], rgb('#f59e0b'));
      for (let r = 0; r < 4; r++) {
        cv.rect(x - 9, horizon - 168 + r * 38, 18, 24, rgb('#fde68a'), 0.94);
        n++;
      }
      n += 5;
    }
    if (place === 'palace') {
      cv.ellipse(180, horizon - 176, 62, 44, rgb('#e8b06a'));
      cv.circle(180, horizon - 228, 10, rgb('#facc15')); n += 2;
    }
  } else if (place === 'space') {
    cv.rect(0, 0, W, H, rgb('#05051c'), 0.72);
    for (let i = 0; i < 110; i++) {
      const x = rnd() * W; const y = rnd() * H * 0.86;
      const tw = 0.35 + 0.65 * Math.abs(Math.sin(t * 2.6 + i * 1.7));
      cv.circle(x, y, 1 + rnd() * 1.9, rgb('#ffffff'), tw); n++;
    }
    cv.circle(288, 118, 44, rgb('#7c6bd9'));
    cv.ellipse(288, 118, 74, 17, rgb('#f2c98a'), 0.75); // grah ke chhalle
    cv.circle(272, 102, 11, rgb('#ffffff'), 0.24);
    cv.circle(66, 196, 25, rgb('#e8e4de'));
    cv.circle(58, 188, 6, rgb('#c9c2b4'), 0.8);
    cv.circle(76, 206, 4.4, rgb('#c9c2b4'), 0.8);
    n += 6;
  } else if (place === 'underwater') {
    cv.rect(0, 0, W, H, rgb('#075985'), 0.58);
    for (let i = 0; i < 6; i++) { // paani me roshni ki kirnein
      cv.polygon([[30 + i * 58, 0], [58 + i * 58, 0],
        [96 + i * 58, H * 0.72], [52 + i * 58, H * 0.72]],
      rgb('#bae6fd'), 0.1); n++;
    }
    for (let i = 0; i < 42; i++) { // bulbulay upar
      const x = rnd() * W;
      const y = H - ((rnd() * H + t * (26 + rnd() * 30)) % H);
      cv.circle(x + Math.sin(t * 3 + i) * 6, y, 2 + rnd() * 5,
        rgb('#e0f2fe'), 0.5); n++;
    }
    for (let i = 0; i < 9; i++) { // moonga (coral) + samudri ghaas
      const x = 22 + i * 40;
      cv.line(x, H - 8, x + Math.sin(t * 2.6 + i) * 9, H - 66 - (i % 3) * 18,
        6, rgb(i % 2 ? '#f472b6' : '#fb923c'));
      cv.line(x + 14, H - 6, x + 20 + Math.sin(t * 3 + i) * 8, H - 92,
        4.4, rgb('#22c55e')); n += 2;
    }
  } else if (place === 'village' || place === 'farm') {
    building(84, 104, 78, '#e8c39a', '#8a4a2e');
    building(276, 96, 68, '#f7e3c3', '#a86a35');
    if (place === 'farm') {
      for (let i = 0; i < 8; i++) {
        cv.line(0, horizon + 34 + i * 30, W, horizon + 18 + i * 30, 7,
          rgb(i % 2 ? '#d9b84e' : '#b3913a'), 0.55); n++;
      }
    }
  } else if (place === 'kitchen') {
    cv.rect(18, horizon - 150, 324, 150, rgb('#f7e3c3'), 0.9);
    for (let i = 0; i < 4; i++) {
      cv.rect(38 + i * 80, horizon - 136, 62, 54, rgb('#b45309'));
      cv.rect(44 + i * 80, horizon - 130, 50, 42, rgb('#fde68a'), 0.85);
      n += 2;
    }
    cv.rect(18, horizon - 52, 324, 52, rgb('#8a5a34'));
    for (let i = 0; i < 4; i++) {
      cv.circle(70 + i * 74, horizon - 62, 17, rgb('#334155'));
      cv.circle(70 + i * 74, horizon - 62, 10, rgb('#64748b')); n += 2;
    }
    n += 2;
  }
  return n;
}
function drawElements(cv, world, t, seed, pro) {
  const W = cv.designW || 360; const H = cv.designH || 640;
  const rnd = mulberry32(seed + 555);
  let n = 0;
  const els = world.elements || [];
  if (els.includes('water') && !world.places.includes('underwater')) {
    cv.rect(0, H - 128, W, 128, rgb('#0284c7'), 0.78);
    for (let i = 0; i < 7; i++) {
      for (let x = -24; x < W + 24; x += 46) {
        cv.ellipse(x + Math.sin(t * 3.4 + i + x * 0.06) * 10,
          H - 116 + i * 17, 26, 4.6, rgb('#e0f2fe'), 0.62 - i * 0.06);
        n++;
      }
    }
    // Paani me reflection: suraj/character ki ulti chamak.
    for (let i = 0; i < 26; i++) {
      const y = H - 112 + rnd() * 104;
      cv.ellipse(W / 2 + (rnd() - 0.5) * 130, y, 9 + rnd() * 22, 2.6,
        rgb('#fde68a'), 0.3 + 0.4 * Math.abs(Math.sin(t * 5 + i))); n++;
    }
  }
  if (els.includes('fire')) {
    for (const fx of [64, 296]) {
      for (let i = 0; i < 22; i++) {
        const p = i / 21;
        const x = fx + Math.sin(t * 9 + i * 1.8) * 13 * (1 - p);
        const y = H - 42 - p * 104;
        cv.ellipse(x, y, (20 - p * 14), (26 - p * 15),
          rgb(p < 0.4 ? '#f97316' : p < 0.75 ? '#facc15' : '#fef3c7'),
          0.82 - p * 0.3); n++;
      }
      cv.ellipse(fx, H - 34, 42, 13, rgb('#f59e0b'), 0.4); n++;
    }
  }
  if (els.includes('smoke') || els.includes('fire')) {
    for (let i = 0; i < 16; i++) {
      const p = ((t * 0.16 + i / 16) % 1);
      cv.circle(70 + Math.sin(p * 7 + i) * 24 + p * 46,
        H - 150 - p * 250, 9 + p * 27, rgb('#d6d3cd'), 0.34 * (1 - p));
      n++;
    }
  }
  if (els.includes('festival_lights')) {
    for (let row = 0; row < (world.clean ? 1 : 3); row++) {
      for (let i = 0; i <= 14; i++) {
        const x = 8 + i * 24.6;
        const y = 58 + row * 52 + Math.sin(i / 14 * Math.PI) * 30;
        if (i < 14) {
          const nx = 8 + (i + 1) * 24.6;
          const ny = 58 + row * 52 + Math.sin((i + 1) / 14 * Math.PI) * 30;
          cv.line(x, y, nx, ny, 1.8, rgb('#334155'), 0.85); n++;
        }
        const col = ['#ef4444', '#facc15', '#22c55e', '#38bdf8', '#f472b6'][(i + row) % 5];
        const tw = 0.45 + 0.55 * Math.abs(Math.sin(t * 5 + i * 1.4 + row * 2));
        cv.circle(x, y + 8, 8.6, rgb(col), 0.34 * tw);
        cv.circle(x, y + 8, 4.6, rgb(col), tw);
        n += 2;
      }
    }
    for (let i = 0; i < (world.clean ? 2 : 7); i++) { // aatishbaazi
      const cx = 48 + (i * 47) % 290; const cy = 92 + (i * 61) % 150;
      const p = ((t * 0.5 + i * 0.37) % 1);
      for (let r = 0; r < 10; r++) {
        const a = r / 10 * Math.PI * 2;
        cv.circle(cx + Math.cos(a) * p * 44, cy + Math.sin(a) * p * 44,
          2.8, rgb(['#facc15', '#f472b6', '#38bdf8'][i % 3]), (1 - p) * 0.95);
        n++;
      }
    }
  }
  if (els.includes('traffic')) {
    cv.rect(0, H - 118, W, 118, rgb('#2e3440'), 0.96);
    for (let x = -30; x < W + 30; x += 58) {
      cv.rect(x + ((t * 90) % 58), H - 62, 34, 7, rgb('#f8fafc'), 0.9); n++;
    }
    cv.rect(316, H - 252, 10, 136, rgb('#334155'));
    cv.rect(300, H - 306, 42, 62, rgb('#14181f'));
    const phase = Math.floor(t / 2.4) % 3;
    ['#ef4444', '#facc15', '#22c55e'].forEach((col, i) => {
      cv.circle(321, H - 290 + i * 19, 7.4, rgb(col),
        phase === i ? 1 : 0.24); n++;
    });
    n += 3;
  }
  if (els.includes('magic')) {
    const px = 180; const py = 300;
    for (let ring = 3; ring >= 1; ring--) {
      cv.ellipse(px, py, ring * 34 + Math.sin(t * 4) * 4,
        ring * 44 + Math.cos(t * 4) * 5, rgb('#a855f7'), 0.13);
      n++;
    }
    for (let i = 0; i < 42; i++) {
      const a = t * 2.2 + i * 2.4;
      const d = 24 + (i * 37) % 104;
      cv.circle(px + Math.cos(a) * d, py + Math.sin(a) * d * 1.18,
        2 + (i % 3), rgb(['#facc15', '#f472b6', '#a5f3fc'][i % 3]),
        0.55 + 0.45 * Math.sin(t * 6 + i)); n++;
    }
  }
  return n;
}

/* ---------------- format overlays + product ad ---------------- */
function drawFormatOverlay(cv, world, t) {
  const W = cv.designW || 360; const H = cv.designH || 640;
  let n = 0;
  const fmt = world.format || 'short';
  if (fmt === 'live') {
    const pulse = 0.65 + 0.35 * Math.sin(t * 5);
    cv.rect(14, 16, 86, 34, rgb('#dc2626'), pulse);
    cv.circle(34, 33, 8, rgb('#ffffff'));
    for (let i = 0; i < 4; i++) cv.rect(50 + i * 11, 26, 7, 14, rgb('#ffffff'));
    cv.rect(108, 16, 92, 34, rgb('#14181f'), 0.72);
    for (let i = 0; i < 5; i++) {
      cv.circle(124 + i * 15, 33, 5.4, rgb('#f8fafc'), 0.9); n++;
    }
    // Live chat bubbles upar aate hue (naam nahi, sirf shape).
    for (let i = 0; i < 4; i++) {
      const p = ((t * 0.22 + i * 0.27) % 1);
      const y = H - 70 - p * 210;
      cv.rect(14, y, 118 - i * 13, 30, rgb('#14181f'), 0.5 * (1 - p * 0.5));
      cv.circle(30, y + 15, 8, rgb(['#f59e0b', '#38bdf8', '#4ade80', '#f472b6'][i]));
      cv.rect(44, y + 9, 62 - i * 8, 5, rgb('#e5e7eb'), 0.85);
      cv.rect(44, y + 18, 44 - i * 6, 5, rgb('#9ca3af'), 0.8);
      n += 4;
    }
    n += 7;
  } else if (fmt === 'podcast') {
    for (const x of [74, 286]) { // mic + stand
      cv.line(x, H - 120, x, H - 218, 6, rgb('#334155'));
      cv.ellipse(x, H - 242, 21, 30, rgb('#1f2937'));
      for (let i = 0; i < 4; i++) {
        cv.line(x - 16, H - 258 + i * 11, x + 16, H - 258 + i * 11, 2.4,
          rgb('#64748b')); n++;
      }
      cv.circle(x, H - 242, 6, rgb(Math.sin(t * 7 + x) > 0 ? '#ef4444' : '#7f1d1d'));
      n += 3;
    }
    for (let i = 0; i < 28; i++) { // awaaz ki lehar (waveform)
      const h = 8 + Math.abs(Math.sin(t * 7 + i * 0.9)) * 34;
      cv.rect(58 + i * 9, H - 92 - h / 2, 5, h, rgb('#38bdf8'), 0.9); n++;
    }
  } else if (fmt === 'news') {
    cv.rect(0, H - 86, W, 86, rgb('#b91c1c'));
    cv.rect(0, H - 86, 118, 86, rgb('#7f1d1d'));
    for (let i = 0; i < 4; i++) cv.rect(14 + i * 24, H - 58, 17, 26, rgb('#ffffff'));
    const scroll = (t * 64) % 150;
    for (let x = 128 - scroll; x < W; x += 150) {
      for (let i = 0; i < 6; i++) {
        cv.rect(x + i * 22, H - 56, 15, 7, rgb('#ffffff'), 0.92);
        cv.rect(x + i * 22, H - 42, 11, 6, rgb('#fecaca'), 0.85);
        n += 2;
      }
    }
    cv.rect(14, 16, 132, 36, rgb('#b91c1c'));
    for (let i = 0; i < 5; i++) cv.rect(26 + i * 23, 27, 16, 15, rgb('#ffffff'));
    n += 10;
  } else if (fmt === 'exam') {
    cv.rect(34, 86, 292, 196, rgb('#ffffff'), 0.96);
    cv.rect(34, 86, 292, 42, rgb('#1d4ed8'));
    cv.circle(64, 107, 13, rgb('#facc15'));
    for (let i = 0; i < 5; i++) cv.rect(88 + i * 40, 99, 30, 9, rgb('#ffffff'));
    const reveal = (t % 8) > 5.4; // aakhir me sahi jawab chamakta hai
    for (let opt = 0; opt < 4; opt++) {
      const y = 142 + opt * 34;
      const correct = opt === 1;
      cv.rect(52, y, 256, 27,
        rgb(reveal && correct ? '#bbf7d0' : '#eef2f7'));
      cv.circle(70, y + 13.5, 10, rgb(correct && reveal ? '#16a34a' : '#94a3b8'));
      cv.rect(90, y + 8, 150 - opt * 22, 10, rgb('#475569'), 0.85);
      n += 3;
    }
    const remain = 1 - ((t % 8) / 8); // timer bar
    cv.rect(34, 282, 292 * remain, 8, rgb(remain > 0.3 ? '#22c55e' : '#ef4444'));
    n += 7;
  } else if (fmt === 'series') {
    const ep = world.episode || 1;
    cv.rect(14, 16, 118, 38, rgb('#14181f'), 0.82);
    for (let i = 0; i < 3; i++) cv.rect(26 + i * 20, 28, 14, 14, rgb('#facc15'));
    for (let i = 0; i < Math.min(9, ep); i++) {
      cv.circle(96 + (i % 3) * 12, 28 + Math.floor(i / 3) * 11, 4,
        rgb('#ffffff')); n++;
    }
    n += 4;
  }
  if (world.productAd) {
    const px = 268; const py = 452 + Math.sin(t * 3.2) * 6;
    cv.ellipse(px, py + 86, 62, 13, rgb('#000000'), 0.26);
    cv.rect(px - 38, py - 66, 76, 142, rgb('#f8fafc'));
    cv.rect(px - 38, py - 66, 76, 34, rgb('#2563eb'));
    cv.circle(px, py + 8, 27, rgb('#f59e0b'));
    cv.circle(px - 9, py - 2, 9, rgb('#ffffff'), 0.75);
    for (let i = 0; i < 3; i++) {
      cv.rect(px - 26, py + 44 + i * 13, 52 - i * 9, 7, rgb('#94a3b8'));
    }
    const badgePulse = 1 + Math.sin(t * 6) * 0.08;
    cv.circle(px + 44, py - 62, 31 * badgePulse, rgb('#dc2626'));
    cv.circle(px + 44, py - 62, 24 * badgePulse, rgb('#ef4444'));
    for (let i = 0; i < 3; i++) {
      cv.rect(px + 30 + i * 11, py - 70, 8, 15, rgb('#ffffff')); n++;
    }
    cv.polygon([[px - 58, py + 66], [px + 58, py + 66], [px + 46, py + 94],
      [px - 46, py + 94]], rgb('#16a34a'));
    for (let i = 0; i < 5; i++) {
      cv.rect(px - 38 + i * 17, py + 74, 12, 11, rgb('#ffffff')); n++;
    }
    n += 12;
  }
  if (world.styleMode === 'anime') { // speed lines
    for (let i = 0; i < 18; i++) {
      const a = i / 18 * Math.PI * 2;
      const d1 = 150 + ((t * 260 + i * 37) % 90);
      cv.line(180 + Math.cos(a) * d1, 320 + Math.sin(a) * d1 * 1.5,
        180 + Math.cos(a) * (d1 + 44), 320 + Math.sin(a) * (d1 + 44) * 1.5,
        2.6, rgb('#ffffff'), 0.5); n++;
    }
  }
  return n;
}

/* ---------------- background + foreground layers ---------------- */
function drawWorldBackground(cv, world, o = {}) {
  if (!world) return 0;
  const t = o.t || 0; const seed = o.seed || 1; const pro = !!o.pro;
  let n = 0;
  // Day-night overlay.
  if (world.timeOfDay === 'night') {
    cv.rect(0, 0, cv.designW || 360, cv.designH || 640, rgb('#0b1030'), 0.34);
    const rnd = mulberry32(seed + 31);
    for (let i = 0; i < 60; i++) {
      cv.circle(rnd() * (cv.designW || 360), rnd() * (cv.designH || 640) * 0.47, 1.3,
        rgb('#ffffff'), 0.4 + 0.6 * Math.abs(Math.sin(t * 3 + i))); n++;
    }
    cv.circle(306, 74, 27, rgb('#f5f0ff'));
    cv.circle(318, 66, 23, rgb('#2b2a6e'), 0.92);
    n += 3;
  } else if (world.timeOfDay === 'dusk') {
    cv.rect(0, 0, cv.designW || 360, cv.designH || 640, rgb('#7c2d4e'), 0.16); n++;
  } else if (world.timeOfDay === 'dawn') {
    cv.rect(0, 0, cv.designW || 360, cv.designH || 640, rgb('#ffb347'), 0.1); n++;
  }
  // Clean Director: placeOverlay false ho toh 2D place drawing
  // band (3D world khud jagah hai — dusri duniya chipkegi nahi).
  if (o.placeOverlay !== false) {
    for (const place of (world.places || []).slice(0, 2)) {
      n += drawPlace(cv, place, t, seed, pro);
    }
  }
  const bgWorld = { ...world, clean: !!o.clean,
    ...(o.elements ? { elements: o.elements } : {}) };
  n += drawElements(cv, bgWorld, t, seed, pro);
  // Bheed (crowd): peeche chhote log. Clean Director me sirf
  // jab script bole, aur ginti kam.
  if (o.crowd !== undefined ? o.crowd : world.crowd) {
    const count = o.clean ? 5 : (pro ? 9 : 6);
    for (let i = 0; i < count; i++) {
      const speed = 14 + (i % 4) * 5;
      const dir = i % 2 ? 1 : -1;
      const x = ((i * 67 + t * speed * dir) % 430 + 430) % 430 - 35;
      const y = 404 + (i % 3) * 26;
      n += drawFigure(cv, x, y, 62 + (i % 3) * 9,
        ['person', 'girl', 'boy', 'old'][i % 4],
        { t, phase: i * 1.7, action: 'walk', emotion: 'neutral',
          speaking: false, flip: dir < 0, styleMode: world.styleMode });
    }
  }
  return n;
}
function drawWorldForeground(cv, world, o = {}) {
  if (!world) return 0;
  const t = o.t || 0; const seed = o.seed || 1; const pro = !!o.pro;
  const W = cv.designW || 360; const H = cv.designH || 640;
  let n = 0;
  // Music beat par halka camera/dance bounce (beat sync).
  const bpm = world.bpm || 96;
  const beat = Math.abs(Math.sin(t * Math.PI * bpm / 60));
  // Vehicles sadak par chalte hue (wrap around).
  const groundVehicles = (world.vehicles || [])
    .filter((v) => ['car', 'bike', 'auto', 'cycle', 'train'].includes(v));
  groundVehicles.slice(0, o.vehicleLimit ?? 2).forEach((v, i) => {
    const speed = v === 'train' ? 130 : 86;
    const x = ((t * speed + i * 230 + seed * 7) % 760) - 200;
    n += drawVehicle(cv, v, x, H - 148 - i * 54, v === 'train' ? 0.82 : 0.92,
      { t, phase: i * 2, styleMode: world.styleMode });
  });
  for (const v of (world.vehicles || [])
    .filter((x) => ['plane', 'rocket', 'ufo', 'boat'].includes(x))) {
    if (v === 'boat') {
      const x = 180 + Math.sin(t * 0.5 + seed) * 56;
      n += drawVehicle(cv, v, x, H - 66, 0.95, { t, phase: seed });
    } else {
      const x = ((t * 58 + seed * 13) % 640) - 140;
      n += drawVehicle(cv, v, x, 470, 0.9, { t, phase: seed });
    }
  }
  if ((world.elements || []).includes('traffic')
    && !groundVehicles.length) {
    const x = ((t * 96) % 700) - 170;
    n += drawVehicle(cv, 'car', x, H - 30, 0.92, { t });
    n += drawVehicle(cv, 'bike', 530 - ((t * 118) % 700), H - 88, 0.8,
      { t, flip: true });
  }
  // Characters: script wale log aage, alag-alag jagah, bolte hue.
  const cast = [];
  for (const c of world.characters || []) {
    if (c === 'crowd') continue;
    if (c === 'family') cast.push('girl', 'boy', 'baby', 'old');
    else if (c === 'friends') cast.push('boy', 'girl', 'person');
    else cast.push(c);
  }
  // Clean Director: cast chhota, kinaro par — beech ka hero aur
  // caption zone saaf rahe. Pehle 5 bade log poori screen bharte the.
  const sx = W / 360;
  const spots = (o.clean
    ? [[42, H - 142, 88], [318, H - 142, 88], [104, H - 136, 74],
      [256, H - 136, 74], [180, H - 132, 66]]
    : [[48, H - 12, 112], [314, H - 12, 112],
      [100, H - 8, 94], [262, H - 8, 94], [180, H - 4, 84]])
    .map(([x, y, h]) => [x * sx, y, h]);
  [...new Set(cast)].slice(0, o.castLimit ?? (pro ? 5 : 4)).forEach((kind, i) => {
    const [x, y, h] = spots[i % spots.length];
    n += drawFigure(cv, x, y - beat * (world.action === 'dance' ? 7 : 0),
      h, kind, { t, phase: i * 2.1, action: world.action,
        emotion: world.emotion, speaking: i === 0,
        flip: x > 180, styleMode: world.styleMode });
  });
  // Animals movement ke saath.
  (world.animals || []).slice(0, o.animalLimit ?? 4).forEach((kind, i) => {
    if (kind === 'bird' || kind === 'butterfly') {
      const x = ((t * 52 + i * 170 + seed * 9) % 560) - 100;
      n += drawAnimal(cv, kind, x, 430 + i * 36, 0.9,
        { t, phase: i * 2.4 });
    } else if (kind === 'fish') {
      const x = 90 + ((t * 44 + i * 130) % 220);
      n += drawAnimal(cv, kind, x, H - 44 - i * 30, 0.95,
        { t, phase: i * 1.9 });
    } else {
      const dir = i % 2 ? -1 : 1;
      const speed = kind === 'horse' ? 96 : kind === 'elephant' ? 34 : 62;
      const x = dir > 0 ? ((t * speed + i * 210) % 620) - 130
        : 490 - ((t * speed + i * 210) % 620);
      const scale = kind === 'elephant' ? 1.05 : kind === 'cow'
        || kind === 'horse' || kind === 'camel' ? 0.92 : 0.82;
      n += drawAnimal(cv, kind, x, (o.clean ? H - 146 : H - 18) - (i % 2) * 40, scale,
        { t, phase: i * 2.7, flip: dir < 0, emotion: world.emotion });
    }
  });
  n += drawFormatOverlay(cv, world, t);
  return n;
}
/** Main character ke upar lip-sync munh, blink, haath, baal/kapda
 * movement — project() se screen jagah milti hai. */
function drawMainCharacterLife(cv, world, o = {}) {
  const { project, charInfo, t } = o;
  if (!project || !charInfo) return 0;
  let n = 0;
  const head = project([charInfo.charX || 0, 3.08 + charInfo.bob, charInfo.cz - 0.47]);
  const chest = project([charInfo.charX || 0, 1.95 + charInfo.bob, charInfo.cz - 0.39]);
  if (head) {
    const s = head[3];
    // Purana static munh dhak kar lip-sync munh (skin rang ka patch).
    cv.ellipse(head[0], head[1] + s * 0.2, s * 0.3, s * 0.17,
      rgb('#f2b880'));
    n += face(cv, head[0], head[1] - s * 0.02, s * 0.52, {
      t, emotion: world ? world.emotion : 'neutral', speaking: true,
      styleMode: world ? world.styleMode : 'realistic',
      skin: '#f2b880', phase: 0.7 });
    if (charInfo.character === 'tenali'
      || (world && (world.characters || []).includes('tenali'))) {
      for (const sd of [-1, 1]) {
        cv.line(head[0], head[1] + s * 0.16, head[0] + sd * s * 0.3,
          head[1] + s * 0.22, Math.max(2.2, s * 0.07), rgb('#2a2118'));
      }
      cv.line(head[0], head[1] - s * 0.36, head[0], head[1] - s * 0.18,
        Math.max(2, s * 0.06), rgb('#ffffff'));
      n += 3;
    }
    // Baal: style3d ka hair cap hi kaafi hai — upar se kaante
    // wali lines chehra bigaadti thi (Clean Director training).
  }
  if (chest) {
    const s = chest[3];
    // Kapde ka kinara lehrata hua (cloth movement).
    const hem = Math.sin(t * 7) * s * 0.05;
    cv.polygon([[chest[0] - s * 0.62, chest[1] + s * 0.66],
      [chest[0] + s * 0.62, chest[1] + s * 0.66],
      [chest[0] + s * 0.58 + hem, chest[1] + s * 0.82],
      [chest[0] - s * 0.58 + hem, chest[1] + s * 0.82]],
    rgb('#000000'), 0.16);
    n++;
  }
  // Haath arm ke sire par, ungliyon ke saath.
  for (const side of [-1, 1]) {
    const armEnd = project([(charInfo.charX || 0) + side * 0.92, 1.32 + charInfo.bob,
      charInfo.cz + (side > 0 ? (charInfo.walk || 0) * 0.4
        : -(charInfo.walk || 0) * 0.4) - 0.2]);
    if (armEnd) {
      n += hand(cv, armEnd[0], armEnd[1], Math.max(0.5, armEnd[3] / 90),
        '#f2b880', t, side * 2);
    }
  }
  return n;
}
module.exports = { detectWorld, worldStatus, drawFigure, drawAnimal,
  drawVehicle, drawPlace, drawElements, drawFormatOverlay,
  drawWorldBackground, drawWorldForeground, drawMainCharacterLife,
  LOOKS, RULES };
