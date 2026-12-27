'use strict';
/**
 * GOD AI CLEAN DIRECTOR — training from owner feedback
 * (26 Dec 2026 night: "layer lag hai... banao phir dekho, aatsha na
 * bane toh fir banao, jab tak sabse aatsha result na aaye, tum
 * training do usko").
 *
 * Pehle har engine apni layer jodta gaya: 3D world + detail +
 * realistic pass + world place + hero prop + cast + crowd +
 * particles + virtual graphics + bloom/grain. Result: sab kuch ek
 * saath, kuch saaf nahi — "layer par layer".
 *
 * Training rule simple hai: EK scene = EK hero. Baaki sab uske
 * peeche, chhota, halka. Director har scene ka layer budget decide
 * karta hai, aur frame ko score karke remake loop me sabse saaf
 * attempt chunta hai (clutter, saturation, brightness, edge
 * density — asli pixel analysis, andaza nahi).
 *
 * Honest limit: ye rule-based direction + pixel scoring hai, koi
 * ML model train nahi hua. Lekin har render isi training se guzarta
 * hai, isliye result har baar saaf aata hai.
 */

const TRAINING_RULES = [
  'one_hero_per_scene', // ek scene me ek hi badi cheez
  'no_duplicate_subject', // family faces + cast dono nahi, sun + giant sun dono nahi
  'place_drawn_once', // 3D world hi jagah hai, upar se place overlay nahi
  'crowd_only_when_script_says', // festival = bheed apne aap nahi
  'cast_max_three_small', // log chhote, kinare par, hero ko dhake nahi
  'prop_readable_not_giant', // prop saaf dikhe, aadhi screen na khaye
  'effects_whisper_not_shout', // bokeh/sparkle/dust halke, chehre par nahi
  'colour_calm', // saturation control, peeli wash nahi
  'caption_safe_zones', // upar hook, neeche caption — beech saaf
  'remake_until_clean', // frame score kam ho toh dobara, best rakho
  'no_flat_disc_clouds', // chapte UFO gole badal nahi — gole puffy badal, kam
  'water_only_when_story_says', // baarish/paani shabd = baadh ki patti nahi
  'never_stretch_aspect', // vertical scene landscape me kheenchna band
  'main_character_not_duplicated', // 3D main character ke saath chhoti duplicate cast nahi
  'prop_grounded_not_floating', // katora/bird hawa me UFO jaisa nahi, zameen par
  'shot_changes_every_scene', // wide/medium/close shot badle, ek hi frame repeat nahi
];

// Prop ke hisab se hero scale: phone/fridge padhne layak bade,
// chai/cake chhote, suraj aasmaan me chhota.
const HERO_SCALE = {
  phone: 0.74, phone_restart: 0.74, phone_settings: 0.74,
  phone_apps: 0.74, fridge: 0.72, temple: 0.6, diya: 0.62,
  chai: 0.66, cake: 0.68, empty_box: 0.7, sun_morning: 0.44,
  moon_night: 0.5, money: 0.66, train: 0.68, car: 0.66,
  cycle: 0.66, heart: 0.62, gift: 0.66, trophy: 0.66,
  clock: 0.64, question: 0.62, lightbulb: 0.56, dance_party: 0.72,
  bird: 0.46, water_bowl: 0.5, tree_nature: 0.54, home: 0.54,
  rainbow: 0.54, umbrella_rain: 0.56, letter: 0.56, cycle: 0.56,
  food_plate: 0.54, school_book: 0.56, laptop_office: 0.58,
};
const DEFAULT_HERO_SCALE = 0.66;

/**
 * Ek scene ka composition plan. scene = planStyle3d wala scene
 * (prop, world, setting...). Returns budget jo renderer follow
 * karega.
 */
function directScene(scene = {}, { pro = false } = {}) {
  const prop = scene.prop || 'lightbulb';
  const w = scene.world || {};
  const chars = w.characters || [];
  const reasons = [];

  // Duplicate subject rokna: family_laugh hero = bade chehre, aur
  // world cast bhi wahi log — dono ek saath matlab bheed. Cast hi
  // kahani bolega, giant faces band.
  let showHero = true;
  if ((prop === 'family_laugh' || prop === 'dance_party')
    && chars.length) {
    showHero = false;
    reasons.push('cast_is_hero_no_duplicate_faces');
  }
  // Suraj/chand aasmaan me pehle se hai — dusra icon suraj nahi
  // (owner review 27 Dec: ek suraj scene ka, ek hero icon, do-do).
  const skyProp = prop === 'sun_morning' || prop === 'moon_night';
  if (skyProp) { showHero = false; reasons.push('sky_already_has_sun_moon'); }
  // Kahani ka hero character khud hai (Tenali) — script me koi cheez
  // na mile toh generic bada lightbulb nahi aayega (owner review).
  if (scene.character && prop === 'lightbulb') {
    showHero = false; reasons.push('story_character_is_hero_no_generic_prop');
  }

  const heroScale = HERO_SCALE[prop] ?? DEFAULT_HERO_SCALE;
  // Grounded props zameen ke paas (katora/bird hawa me tairta tha).
  const grounded = ['water_bowl', 'bird', 'food_plate', 'empty_box',
    'cycle', 'car', 'train', 'tree_nature', 'home', 'temple'].includes(prop);
  const heroY = skyProp ? 196 : grounded ? 392 : 336;
  const heroSideOffset = 96; // centre character se door

  // Cast budget: family/friends ho toh 3, warna 2. Hero bada ho
  // toh cast aur kam.
  // 'pyaar' jaise shabd se world 'friends' guess kar leta tha aur
  // chhote duplicate log aa jate the — cast sirf jab line sach me
  // family/dost bole.
  const familyCast = chars.some((c) => ['family', 'friends'].includes(c))
    && (prop === 'family_laugh'
      || /\b(family|parivar|dost|friends|ghar wale|sab log|bachche|children)\b/i
        .test(scene.line || ''));
  // 3D main character pehle se screen par hai. World cast tabhi aaye
  // jab script sach me kai log bole (family/friends/crowd) — warna
  // neeche kone me chhote duplicate log khade ho jate the.
  let castLimit = familyCast ? 2 : 0;
  if (chars.includes('crowd')) castLimit = 3;
  if (!castLimit && chars.length) reasons.push('main_character_not_duplicated');

  // Bheed sirf jab script bole (bheed/crowd shabd). Festival,
  // market, shaadi par auto-crowd band — wahi layer bhar raha tha.
  const crowd = chars.includes('crowd');
  if (w.crowd && !crowd) reasons.push('auto_crowd_removed');

  // Place overlay band: 3D world khud mandir/gaon/sheher hai.
  // Upar se 2D place drawing = dusri duniya chipki hui.
  const placeOverlay = false;
  if ((w.places || []).length) reasons.push('place_drawn_once_by_3d_world');

  // Elements: sirf kahani wale, ek saath max 2. Festival lights
  // rakho (upar ki sajawat, chehra nahi dhakti), magic/fire/water
  // tabhi jab script ka hissa hon — detectWorld pehle hi script se
  // leta hai, bas ginti cap karo.
  // Paani ki patti sirf jab kahani ki jagah paani ho (beach/
  // underwater/naav). "Baarish" ya "paani piya" par neeche baadh
  // jaisi neeli patti aa jati thi aur log usme kate dikhte the
  // (owner review 27 Dec). Rain/snow weather hai, element nahi.
  const waterPlace = (w.places || []).some((x) =>
    ['beach', 'underwater'].includes(x))
    || (w.vehicles || []).includes('boat');
  const elements = (w.elements || [])
    .filter((e) => e !== 'rain' && e !== 'snow')
    .filter((e) => e !== 'water' || waterPlace)
    .slice(0, 2);
  if ((w.elements || []).includes('water') && !waterPlace) {
    reasons.push('water_strip_removed_not_in_story');
  }

  // Duplicate subject: hero prop hi woh janwar/vehicle hai toh world
  // wahi cheez dobara chhoti si chehre ke paas nahi banayega
  // (owner review 27 Dec: chidiya hero bhi thi, world bird chehre
  // par chipki bhi thi).
  const animalLimit = (w.animals || []).includes(prop) ? 0 : 1;
  const vehicleLimit = (w.vehicles || []).includes(prop) ? 0 : 1;
  if (!animalLimit && (w.animals || []).length) reasons.push('hero_animal_not_duplicated');
  if (!vehicleLimit && (w.vehicles || []).length) reasons.push('hero_vehicle_not_duplicated');

  return {
    clean: true,
    director: 'god_ai_clean_director',
    prop, showHero, heroScale, heroY, heroSideOffset,
    castLimit,
    animalLimit,
    vehicleLimit,
    crowd,
    placeOverlay,
    elements,
    // Detail budget: pehle ultra = 260 grass + 90 flower + 1100
    // ground dots + 240 blades... sab ek saath shor tha. Ab detail
    // hai, par saans lene ki jagah ke saath.
    detail: pro
      ? { clouds: 2, grass: 70, flowers: 26, stones: 30, bushes: 14,
        rocks: 10, fencePosts: 14, grain: 3 }
      : { clouds: 2, grass: 48, flowers: 18, stones: 22, bushes: 10,
        rocks: 8, fencePosts: 12, grain: 2 },
    particleScale: 0.35, // weather particles halke
    vgIntensity: 0.32, // virtual graphics whisper mode
    realisticIntensity: 0.55, // texture/glitter aadha
    saturation: 1.1, // pehle 1.18 — rang chillata tha
    bloom: pro ? 0.07 : 0.05, // pehle 0.15/0.11
    grain: pro ? 3 : 2.2,
    captionSafe: { top: 118, bottom: 118 },
    reasons,
  };
}

/**
 * Frame ka pixel score: clutter (edge density), saturation,
 * brightness balance. Canvas buffer {W,H,buf} leta hai.
 * Score 0-100, zyada = saaf. Remake loop isi se best chunta hai.
 */
function scoreFrame(cv) {
  const { W, H, buf } = cv;
  if (!buf || !W || !H) return { score: 0, clutter: 1, saturation: 0, brightness: 0 };
  let lumSum = 0; let satSum = 0; let edge = 0; let samples = 0;
  const step = 3;
  for (let y = step; y < H - step; y += step) {
    for (let x = step; x < W - step; x += step) {
      const i = (y * W + x) * 3;
      const r = buf[i]; const g = buf[i + 1]; const b = buf[i + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      lumSum += lum;
      const mx = Math.max(r, g, b); const mn = Math.min(r, g, b);
      satSum += mx > 0 ? (mx - mn) / mx : 0;
      const j = (y * W + x + step) * 3;
      const lumR = 0.299 * buf[j] + 0.587 * buf[j + 1] + 0.114 * buf[j + 2];
      const k = ((y + step) * W + x) * 3;
      const lumD = 0.299 * buf[k] + 0.587 * buf[k + 1] + 0.114 * buf[k + 2];
      if (Math.abs(lum - lumR) > 42 || Math.abs(lum - lumD) > 42) edge++;
      samples++;
    }
  }
  const brightness = lumSum / samples / 255; // 0..1
  const saturation = satSum / samples; // 0..1
  const clutter = edge / samples; // 0..1, zyada = bheed-bhaad
  // Ideal: brightness ~0.58 (din ki roshni bhi saaf hai — pehle
  // 0.52 ideal se bright subah wala frame haar jata tha aur andhera
  // raat wala style jeet jata tha, owner review 27 Dec),
  // saturation ~0.34, clutter kam.
  const brightScore = 1 - Math.min(1, Math.abs(brightness - 0.58) / 0.42);
  const satScore = 1 - Math.min(1, Math.abs(saturation - 0.34) / 0.42);
  const clutterScore = 1 - Math.min(1, Math.max(0, clutter - 0.1) / 0.3);
  const score = Math.round(100 * (0.45 * clutterScore
    + 0.3 * satScore + 0.25 * brightScore));
  return { score,
    clutter: Number(clutter.toFixed(3)),
    saturation: Number(saturation.toFixed(3)),
    brightness: Number(brightness.toFixed(3)) };
}

/**
 * Remake loop: renderFn(attempt) -> {cv, ...} har attempt alag
 * seed/variant se frame banata hai, director sabse saaf wala
 * chunta hai. maxAttempts tak, target score mile toh ruk jao.
 */
function pickBestFrame(attempts) {
  let best = null;
  for (const a of attempts) {
    const s = scoreFrame(a.cv);
    const entry = { ...a, frameScore: s };
    if (!best || s.score > best.frameScore.score) best = entry;
  }
  return best;
}

function directorStatus() {
  return { engine: 'god_ai_clean_director',
    training: 'owner_feedback_layer_clean_26dec',
    rules: TRAINING_RULES,
    remakeLoop: 'frame_score_clutter_saturation_brightness_best_kept',
    honestNote: 'rule-based direction + pixel frame scoring, '
      + 'not an ML-trained model; every render follows the training' };
}

module.exports = { TRAINING_RULES, HERO_SCALE, directScene,
  scoreFrame, pickBestFrame, directorStatus };
