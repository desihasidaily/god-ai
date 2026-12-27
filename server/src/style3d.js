'use strict';
/**
 * GOD AI 3D Style Engine (owner request, 26 Dec 2026).
 *
 * A reference reel showed a coding assistant reading a story, picking
 * from a library of ready 3D film styles, adapting the code per scene
 * and rendering every frame without an AI video model. This is GOD
 * AI's OWN original version of that capability, built inside GOD AI:
 * no external repo, no copied code/styles, no Claude, no paid model.
 *
 * How it works:
 *  1. STYLE LIBRARY — 24 original film styles (palette, fog, light,
 *     camera, weather, world colours).
 *  2. SUGGEST — the story text is scored against every style and the
 *     top 3 are suggested; the best one is used automatically.
 *  3. ADAPT — each script line becomes a scene; mood words in the line
 *     change weather, camera move, light warmth and time of day.
 *  4. RENDER — a small original software 3D renderer: perspective
 *     projection, painter's-algorithm polygons, Lambert shading, fog,
 *     low-poly world (ground, path, houses/temple, trees, lamps,
 *     character) drawn frame by frame into PNG sequences that the
 *     existing ffmpeg pipeline joins with voice + free music.
 *
 * Honest limit: stylised low-poly 3D, not Blender/photoreal. Free
 * server safe: Normal 360x640@10fps, Premium 540x960@12fps, async
 * yields so /health never hangs during generation.
 *
 * DETAIL ENGINE (owner request, 26 Dec 2026 evening: "bohot jada
 * details add karne ki capacity, realistic lagna sahiye"): every
 * scene now carries hundreds of procedural detail elements —
 * layered clouds + mountain ranges with snow caps, window grids
 * (lit/unlit), doors, awnings, signboards, roof trim, wall texture,
 * fences, bushes, rocks, grass tufts, flowers, path stones, lamp
 * light-pools, soft shadows under every object and the character,
 * a detailed character (face, hair, collar, pocket, buttons, shoes,
 * flowing scarf), chimney smoke, birds, and a film finish (grain,
 * vignette, warm grade). Premium = ULTRA detail, Normal = HIGH.
 * It looks far richer and more realistic, but it is still honest
 * code-rendered 3D, not a camera/photoreal render.
 *
 * SCRIPT-MATCH ENGINE (owner complaint, 26 Dec 2026 night: "ek jaisa
 * video kiu bana dea, video script k sath match nehi ho raha"): pehle
 * har script me wahi gaon-path-character world dikhta tha, sirf rang
 * badalta tha — fridge/cake/phone screen par aata hi nahi tha. Ab har
 * script line ke shabd padh kar bada HERO PROP banta hai (fridge,
 * cake, khaali dabba+chamach, chai, phone restart/settings/apps,
 * family hasi, mandir, train...), setting badalti hai, scene usi
 * voice line par shuru hota hai jahan woh baat boli jati hai, aur
 * har user ka outfit/prop-side/camera variant alag hota hai — do
 * users ka video ek jaisa nahi banta.
 *
 * BLENDER-STYLE REALISTIC ENGINE (owner request, 26 Dec 2026 night:
 * "God ai pe blender daal do, full realistic video ke liye"). Real
 * Blender free server (512MB) par nahi chal sakta, isliye GOD AI ke
 * andar Blender/Cycles se INSPIRED apna realistic render layer hai:
 * PBR-style materials (roughness/metallic/specular), smooth shading,
 * soft shadows with penumbra, ambient occlusion, GI bounce light,
 * procedural textures (brick, ground, fabric, leaf), reflective
 * path/water sheen with sun glitter, volumetric light shafts,
 * subsurface skin glow, depth of field, bloom aur ACES filmic tone
 * mapping. Premium par default ON, Normal par
 * backgroundStyle='blender'/'realistic' se. Honest limit: ye code
 * render hai, asli Blender/Cycles ya camera-photoreal nahi — lekin
 * flat low-poly se bohot zyada realistic, film jaisa lagta hai.
 *
 * CLEAN DIRECTOR TRAINING (owner feedback, 26 Dec 2026 late night:
 * "layer lag hai... banao phir dekho, aatsha na bane toh fir
 * banao, jab tak sabse aatsha result na aaye, tum training do").
 * Ab har scene director ke layer budget se banta hai: ek hero,
 * duplicate subject band, place ek baar, bheed sirf script bole
 * toh, effects whisper mode, rang shaant. Frame score (clutter/
 * saturation/brightness) se remake loop sabse saaf seed chunta hai.
 */
const fs = require('node:fs');
const path = require('node:path');
const cartoon = require('./cartoon');
const vgraphics = require('./vgraphics'); // free virtual graphics layers
const world = require('./world'); // World Engine: characters/animals/places/actions
const director = require('./director'); // Clean Director training: layer budget + remake score
const { Canvas, rgb, lerpC, encodePng, mulberry32 } = cartoon._internals;

/* ---------------- 1. style library (24 original styles) ---------------- */
// sky:[top,mid,bottom] fog, sun colour+pos, ground/path, building/tree
// colours, weather, camera, tags for story matching.
const STYLES = [
  { id: 'golden_mandir_dawn', label: 'Golden Mandir Dawn', sky: ['#2b1a5e', '#c65d7b', '#ffb347'], fog: '#e8a37c', sun: '#ffd76a', sunY: 0.34, ground: '#4f5a35', path: '#9a7350', build: ['#f2d5a0', '#e8b06a', '#fff3d6'], roof: '#b33a3a', tree: '#2e6b3a', weather: 'petals', camera: 'dolly_in', tags: 'mandir temple bhagwan bhakti devotional aarti diya shiva krishna ram hanuman puja prarthana subah' },
  { id: 'monsoon_rain_city', label: 'Monsoon Rain City', sky: ['#1d2b45', '#3d5a73', '#7d97a8'], fog: '#5a7488', sun: '#cfd8dc', sunY: 0.2, ground: '#2c3540', path: '#46525e', build: ['#5a6b7d', '#71879a', '#42505e'], roof: '#2e3a46', tree: '#2e5b45', weather: 'rain', camera: 'pan_left', tags: 'baarish rain monsoon sheher city sadak road bheeg chhata umbrella' },
  { id: 'village_sunset', label: 'Village Sunset', sky: ['#5a7ec9', '#e89a6e', '#ffe0a0'], fog: '#e8b08d', sun: '#ffdf8e', sunY: 0.34, ground: '#6e7a3d', path: '#b3915e', build: ['#e8c39a', '#d9a066', '#f7e3c3'], roof: '#8a4a2e', tree: '#3f7a35', weather: 'birds', camera: 'orbit', tags: 'gaon village khet farm sunset shaam ped tree ghar home gali chidiya' },
  { id: 'neon_night_city', label: 'Neon Night City', sky: ['#07031f', '#1b0f4a', '#3a0f5e'], fog: '#24104a', sun: '#f5f0ff', sunY: 0.16, ground: '#12082e', path: '#2a1650', build: ['#241447', '#311b5e', '#1a0f38'], roof: '#ff2e88', tree: '#123d33', weather: 'stars', camera: 'dolly_in', tags: 'city sheher night raat neon market bazaar office tech phone mobile app' },
  { id: 'misty_mountain_morning', label: 'Misty Mountain Morning', sky: ['#7fa8c9', '#c9dde8', '#f2e8d5'], fog: '#d8e4ea', sun: '#fff3d6', sunY: 0.24, ground: '#4d6b57', path: '#8a9a7d', build: ['#cbb99a', '#b3a184', '#e3d5ba'], roof: '#6b4a3a', tree: '#2e5b45', weather: 'mist', camera: 'rise', tags: 'pahad mountain nadi river nature subah morning thand safar journey' },
  { id: 'desert_noon', label: 'Desert Noon', sky: ['#3a7bd5', '#7fc4e8', '#ffe3a3'], fog: '#f2d8a0', sun: '#fff7d6', sunY: 0.14, ground: '#d9a85e', path: '#c2913f', build: ['#e8c39a', '#d9a066', '#f7e3c3'], roof: '#a86a35', tree: '#5b8a3a', weather: 'dust', camera: 'pan_right', tags: 'registan desert garmi dhoop safar camel oont ret sand' },
  { id: 'snow_winter', label: 'Snow Winter', sky: ['#5a7ba8', '#a8c4de', '#eef4fa'], fog: '#dfeaf4', sun: '#ffffff', sunY: 0.22, ground: '#e8f0f8', path: '#c9d8e8', build: ['#8a6a55', '#a8826a', '#75563f'], roof: '#f4f9fd', tree: '#2e5b4a', weather: 'snow', camera: 'dolly_in', tags: 'barf snow winter sardi thand christmas pahad' },
  { id: 'spring_garden', label: 'Spring Garden', sky: ['#5aa7d6', '#a8d8ea', '#ffe9f2'], fog: '#cde8d8', sun: '#ffd76a', sunY: 0.2, ground: '#4d8a45', path: '#d9c39a', build: ['#f7e3c3', '#f2c9d8', '#fff6e8'], roof: '#c65d7b', tree: '#e88ab0', weather: 'petals', camera: 'orbit', tags: 'phool flower garden bagh spring pyaar love khushi happy' },
  { id: 'river_evening', label: 'River Evening', sky: ['#2b2a6e', '#7d5a9e', '#f2a65e'], fog: '#9e7da8', sun: '#ffb347', sunY: 0.4, ground: '#2e4a3d', path: '#5e7a5e', build: ['#d9b48a', '#c49a6a', '#eed9ba'], roof: '#7a4a35', tree: '#245b3d', weather: 'fireflies', camera: 'pan_left', tags: 'nadi river shaam evening boat naav paani water' },
  { id: 'forest_magic', label: 'Magic Forest', sky: ['#0d2b2e', '#17504a', '#3d8a6e'], fog: '#1d5e50', sun: '#d8ffd8', sunY: 0.18, ground: '#143d2e', path: '#2e5e45', build: ['#5e4632', '#75563f', '#4a3826'], roof: '#2e7a55', tree: '#1d6b45', weather: 'fireflies', camera: 'dolly_in', tags: 'jangal forest magic jaadu ped tree janwar animal kahani story' },
  { id: 'comedy_pop_day', label: 'Comedy Pop Day', sky: ['#2e9be6', '#7fd0f7', '#fff3b0'], fog: '#bfe8f7', sun: '#ffd60a', sunY: 0.16, ground: '#58b368', path: '#f2d492', build: ['#ff8fab', '#ffd166', '#8ecae6'], roof: '#e63946', tree: '#2e9e5b', weather: 'birds', camera: 'bounce', tags: 'comedy funny hasi joke mummy papa dost friend school bachcha' },
  { id: 'emotional_dusk', label: 'Emotional Dusk', sky: ['#25224f', '#6b4a78', '#d98a7e'], fog: '#8a6a8e', sun: '#ffb3a7', sunY: 0.38, ground: '#2e2440', path: '#5e4a6e', build: ['#8a7a9e', '#6e5e85', '#a894ba'], roof: '#4a3a5e', tree: '#2e4a3d', weather: 'petals', camera: 'slow_push', tags: 'emotional dil aansu judai yaad akela tanha miss intezaar kahani story heartwarming' },
  { id: 'festival_lights', label: 'Festival Lights', sky: ['#1a0f3d', '#4a1a6e', '#8a2a6e'], fog: '#4a2a6e', sun: '#ffe29a', sunY: 0.2, ground: '#2a1a45', path: '#5e3a7d', build: ['#6e3a85', '#85509e', '#5e2e75'], roof: '#ffb347', tree: '#1d4a3d', weather: 'sparkles', camera: 'orbit', tags: 'diwali festival tyohar roshni light diya celebration khushi' },
  { id: 'train_journey', label: 'Train Journey', sky: ['#35507e', '#7d86b8', '#f2b880'], fog: '#9aa3c4', sun: '#ffd166', sunY: 0.3, ground: '#3d4a35', path: '#6e6e7d', build: ['#9e8a7d', '#b3a08e', '#85705e'], roof: '#5e4a3a', tree: '#2e6b3a', weather: 'birds', camera: 'track', tags: 'train station platform rail safar journey yatra' },
  { id: 'sea_beach_morning', label: 'Sea Beach Morning', sky: ['#2e7fc9', '#7fc9e8', '#fff0c9'], fog: '#bfe3f2', sun: '#fff3b0', sunY: 0.18, ground: '#e8d09a', path: '#d9ba7d', build: ['#f7e3c3', '#8ecae6', '#fff6e8'], roof: '#e07a4e', tree: '#2e9e6b', weather: 'birds', camera: 'pan_right', tags: 'samundar sea beach kinara leher wave machhli' },
  { id: 'old_town_lane', label: 'Old Town Lane', sky: ['#c97d4e', '#e8a86e', '#f7d9a0'], fog: '#e0aa7d', sun: '#ffe29a', sunY: 0.26, ground: '#7d5e45', path: '#a8825e', build: ['#d9a066', '#c47d4e', '#e8ba8a'], roof: '#8a4a2e', tree: '#3d6b35', weather: 'dust', camera: 'dolly_in', tags: 'purana old gali lane bazaar market sheher itihaas history' },
  { id: 'school_morning', label: 'School Morning', sky: ['#4a9be6', '#9ed8f7', '#fff7d6'], fog: '#c4e8f7', sun: '#ffd76a', sunY: 0.16, ground: '#58a85e', path: '#e8d8a8', build: ['#f2d5a0', '#e88a6e', '#fff3d6'], roof: '#b33a3a', tree: '#2e8a45', weather: 'birds', camera: 'rise', tags: 'school padhai teacher student bachcha class exam' },
  { id: 'kitchen_home_warm', label: 'Warm Home', sky: ['#7d4a2e', '#c47d4e', '#f2c98a'], fog: '#d9a878', sun: '#ffe29a', sunY: 0.3, ground: '#6e4a35', path: '#a87b55', build: ['#e8c39a', '#d9a878', '#f7e3c3'], roof: '#8a4a2e', tree: '#3d7a35', weather: 'sparkles', camera: 'slow_push', tags: 'ghar home kitchen khana chai maa mummy papa family parivar' },
  { id: 'night_stars_dream', label: 'Night Stars Dream', sky: ['#050520', '#141445', '#2e2a6e'], fog: '#1a1a4a', sun: '#f5f0ff', sunY: 0.14, ground: '#141433', path: '#2e2a5e', build: ['#2e2a5e', '#3d3880', '#241f4a'], roof: '#ffd76a', tree: '#123d2e', weather: 'stars', camera: 'rise', tags: 'raat night sapna dream taare stars chand moon neend' },
  { id: 'storm_drama', label: 'Storm Drama', sky: ['#141a2e', '#2e3a55', '#5e6e8a'], fog: '#3d4a63', sun: '#cfd8e8', sunY: 0.18, ground: '#1d2635', path: '#35455e', build: ['#3d4a63', '#4d5e7d', '#2e3a4f'], roof: '#1a2438', tree: '#1d3d2e', weather: 'rain', camera: 'shake_push', tags: 'toofan storm drama khatra danger cliffhanger suspense' },
  { id: 'harvest_fields', label: 'Harvest Fields', sky: ['#3a8ad5', '#8ad0f2', '#fff0b0'], fog: '#cde8b0', sun: '#ffd60a', sunY: 0.15, ground: '#d9b84e', path: '#b3913a', build: ['#e8c39a', '#d9a066', '#f7e3c3'], roof: '#a86a35', tree: '#4d8a35', weather: 'birds', camera: 'pan_left', tags: 'khet farm fasal harvest kisan gehu sarso gaon' },
  { id: 'temple_night_aarti', label: 'Temple Night Aarti', sky: ['#12082e', '#33145e', '#6e2a5e'], fog: '#3d1a55', sun: '#ffd76a', sunY: 0.22, ground: '#241038', path: '#4a2a63', build: ['#e8c98a', '#d9a85e', '#f7e0b0'], roof: '#ff8c42', tree: '#1d4a33', weather: 'sparkles', camera: 'slow_push', tags: 'aarti mandir raat diya bhajan kirtan shiva krishna' },
  { id: 'office_day', label: 'Office Day', sky: ['#5a8ac9', '#a8cdea', '#eef6fc'], fog: '#c9dde8', sun: '#fff3d6', sunY: 0.15, ground: '#6e7d85', path: '#9aa8b3', build: ['#a8c4de', '#8ab0d1', '#c4d9ec'], roof: '#5e7d9e', tree: '#2e7a45', weather: 'birds', camera: 'track', tags: 'office job kaam boss meeting paisa money business' },
  { id: 'hope_sunrise', label: 'Hope Sunrise', sky: ['#4a9be6', '#a8dcf7', '#ffe9b0'], fog: '#cde8d8', sun: '#ffd76a', sunY: 0.22, ground: '#58a85e', path: '#7d5a40', build: ['#e3c9a8', '#d9b48a', '#f2e0c4'], roof: '#8a4a3a', tree: '#2e5b45', weather: 'petals', camera: 'rise', tags: 'umeed hope nayi shuruaat subah sunrise safalta success motivation dhoop gaon ped chidiya madad gali' },
];

/* ---------------- 2. suggest 3 styles from the story ---------------- */
function suggestStyles(text, n = 3) {
  // Owner review 27 Dec: "araam diya" ke andar ke "ram/diya" tukdo se
  // subah ki chidiya kahani par mandir/festival raat wala style lag
  // gaya tha. Ab poora shabd hi gina jata hai, verb "diya" (diya =
  // gave) deepak nahi banta, aur din/subah ki kahani par andhera
  // raat wala style nahi lag sakta jab tak script raat/tyohar na bole.
  let s = ` ${String(text || '').toLowerCase()} `;
  s = s.replace(/\bdiya\b(?!\s*(jal|jala|jalaya|jalakar|jalane))/g, ' ');
  const darkSky = (st) => st.sky.reduce((a, hex) => {
    const c = rgb(hex); return a + (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255;
  }, 0) / st.sky.length < 0.38;
  const daytime = /\b(subah|dhoop|din|morning|sunrise)\b/.test(s);
  const nightSaid = /\b(raat|andhera|chand|taare|night|shaam|sunset|diwali|festival|tyohar|aarti)\b/.test(s);
  const devotional = /\b(mandir|temple|bhagwan|bhakti|aarti|shiva|krishna|hanuman|durga|ganesh|puja|prarthana|bhajan|kirtan|devotional)\b|diya jal|deepak/.test(s);
  const scored = STYLES.map((st) => {
    let score = 0;
    for (const tag of st.tags.split(' ')) {
      const hits = (s.match(new RegExp(`\\b${tag}\\b`, 'g')) || []).length;
      if (hits) score += 2 * Math.min(3, hits);
    }
    if (daytime && !nightSaid && darkSky(st)) score -= 10;
    if (!devotional && /mandir|temple|aarti/.test(st.id)) score -= 10;
    if (!/\b(diwali|festival|tyohar|celebration)\b/.test(s)
      && st.id === 'festival_lights') score -= 10;
    return { id: st.id, label: st.label, score };
  }).sort((a, b) => b.score - a.score);
  const top = scored.slice(0, n);
  if (!top[0] || top[0].score <= 0) {
    return [{ id: 'comedy_pop_day', label: 'Comedy Pop Day', score: 0 },
      { id: 'village_sunset', label: 'Village Sunset', score: 0 },
      { id: 'hope_sunrise', label: 'Hope Sunrise', score: 0 }];
  }
  return top;
}
const styleById = (id) => STYLES.find((s) => s.id === id) || STYLES[0];

/* ---------------- 3. adapt each line into a scene ---------------- */
const MOODS = [
  ['sad', /dukh|udaas|aansu|roya|judai|akela|tanha|miss|bichhad|sad/i,
    { weather: 'rain', camera: 'slow_push', warmth: -0.25, dark: 0.18 }],
  ['happy', /khushi|hasa|muskura|jeet|party|celebrat|happy|maza/i,
    { weather: 'petals', camera: 'bounce', warmth: 0.2, dark: -0.05 }],
  ['danger', /khatra|dar|bhaag|toofan|gir|accident|danger|chilla/i,
    { weather: 'rain', camera: 'shake_push', warmth: -0.15, dark: 0.22 }],
  ['night', /raat|andhera|chand|taare|neend|sapna/i,
    { weather: 'stars', camera: 'rise', warmth: -0.1, dark: 0.3 }],
  ['morning', /subah|suraj|kiran|nayi shuruaat|umeed/i,
    { weather: 'birds', camera: 'rise', warmth: 0.25, dark: -0.08 }],
  ['love', /pyaar|mohabbat|dil|prem|love/i,
    { weather: 'petals', camera: 'orbit', warmth: 0.22, dark: 0 }],
];
/* ---- SCRIPT-MATCH: line ke shabd -> setting + hero prop + action ---- */
// Order matters: specific props first (cake before fridge, restart
// before phone), generic last. Hindi roman + English + Devanagari.
const PROP_RULES = [
  ['empty_box', 'kitchen', /khaali dabba|dabba khaali|empty box|chamach|spoon|खाली डब्बा|चम्मच/i],
  ['cake', 'kitchen', /cake|केक|pastry/i],
  ['fridge', 'kitchen', /fridge|refrigerator|फ्रिज/i],
  ['chai', 'home', /chai|tea cup|चाय/i],
  ['phone_restart', 'tech', /restart|reboot|band karke chalu|रीस्टार्ट/i],
  ['phone_settings', 'tech', /setting|settings|सेटिंग/i],
  ['phone_apps', 'tech', /\bapps?\b|application|ऐप/i],
  ['money', 'office', /paisa|paise|rupee|₹|money|kharch|पैसा|खर्च/i],
  ['smooth_speed', 'tech', /smooth|tez chal|speed|farak dikh|fast ho/i],
  ['phone', 'tech', /phone|mobile|smartphone|फोन|मोबाइल/i],
  ['christmas_tree', 'festival', /christmas|क्रिसमस|santa/i],
  ['dance_party', 'festival', /dance|naach|nachne|festival|tyohar|नाच|त्योहार/i],
  ['family_laugh', 'home', /ghar wale|parivar|family|hasne lage|hansi|परिवार|हंस/i],
  ['temple', 'temple', /mandir|temple|bhagwan|aarti|मंदिर|आरती/i],
  ['diya', 'temple', /diya jal|deepak|दीपक|दिया जल/i],
  ['train', 'journey', /train|station|platform|ट्रेन/i],
  ['rainbow', 'nature', /indradhanush|rainbow|saat rang|इंद्रधनुष/i],
  ['umbrella_rain', 'rain', /baarish|rain|chhata|umbrella|बारिश|छाता/i],
  ['school_book', 'school', /school|padhai|teacher|student|exam|kitab|book|स्कूल|पढ़ाई/i],
  ['laptop_office', 'office', /office|laptop|computer|boss|job|kaam|ऑफिस/i],
  ['heart', 'emotional', /mohabbat|dil|prem|love|मोहब्बत|दिल/i],
  ['gift', 'festival', /gift|tohfa|surprise|गिफ्ट/i],
  ['trophy', 'success', /jeet|success|safalta|trophy|winner|जीत|सफलता/i],
  ['clock', 'home', /samay|time|ghanta|minute|intezaar|clock|समय/i],
  ['sun_morning', 'nature', /subah|suraj|sunrise|umeed|सुबह|सूरज|उम्मीद/i],
  ['moon_night', 'night', /raat|chand|taare|sapna|neend|रात|चांद|सपना/i],
  ['food_plate', 'kitchen', /khana|roti|sabzi|food|bhojan|खाना/i],
  ['water_bowl', 'nature', /paani pilaya|paani diya|madad ki|seva|पानी पिलाया/i],
  ['bird', 'nature', /chidiya|pakshi|bird|चिड़िया/i],
  ['letter', 'emotional', /chithi|letter|khat|चिट्ठी/i],
  ['cycle', 'journey', /cycle|bicycle|साइकिल/i],
  ['car', 'journey', /\bcar\b|gaadi|auto rickshaw|गाड़ी/i],
  ['health', 'health', /dard|pain|doctor|hospital|sehat|health|दर्द/i],
  ['tree_nature', 'nature', /ped|tree|gaon|village|khet|पेड़|गांव/i],
  ['home', 'home', /ghar|home|mummy|papa|maa|घर/i],
  ['question', 'cta', /\?|kaun hai|kitne din|aapke ghar|comment karo/i],
];
const GENERIC_PROPS = new Set(['home', 'question', 'tree_nature']);
function detectScriptVisual(line) {
  const text = String(line || '');
  const hits = [];
  for (const [prop, setting, re] of PROP_RULES) {
    if (re.test(text)) hits.push({ prop, setting });
  }
  // Question/CTA sirf tab hero bane jab koi asli prop na ho — warna
  // "fridge kaun khola?" me fridge hi dikhna chahiye, "?" nahi.
  const real = hits.filter((h) => h.prop !== 'question');
  const chosen = real.length ? real : hits;
  const primary = chosen[0] || { prop: 'lightbulb', setting: 'story' };
  let action = 'show'; let expression = 'neutral';
  if (/khola|open|khol/i.test(text)) action = 'open';
  else if (/gayab|missing|nahi mila|kha liya/i.test(text)) action = 'missing';
  else if (/khaali|empty/i.test(text)) action = 'empty';
  else if (/has|hansi|maza|khushi/i.test(text)) { action = 'laugh'; expression = 'happy'; }
  else if (/restart|setting|badlav/i.test(text)) action = 'fix';
  else if (/smooth|tez|farak/i.test(text)) action = 'improve';
  else if (/dukh|aansu|akela|udaas/i.test(text)) expression = 'sad';
  else if (/\?/.test(text)) action = 'ask';
  return { setting: primary.setting, prop: primary.prop,
    props: chosen.map((h) => h.prop).slice(0, 3),
    action, expression,
    matched: chosen.length > 0 && !GENERIC_PROPS.has(primary.prop) };
}
const OUTFITS = ['#e63946', '#2563eb', '#059669', '#d97706', '#7c3aed',
  '#db2777', '#0891b2', '#65a30d'];
const ACCENTS = ['#ffd166', '#f8fafc', '#fda4af', '#93c5fd', '#86efac',
  '#fde68a', '#c4b5fd', '#fdba74'];
function variantFor(seedKey) {
  const str = String(seedKey || 'god-ai');
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i); h = Math.imul(h, 16777619);
  }
  h >>>= 0;
  return { hash: h, outfit: OUTFITS[h % OUTFITS.length],
    accent: ACCENTS[(h >>> 3) % ACCENTS.length],
    propSide: ((h >>> 6) % 2) ? 'right' : 'left',
    cameraOffset: (h >>> 8) % 6 };
}
function adaptScene(line, style, index, variant) {
  const text = String(line || '');
  let mood = 'neutral'; let adj = { weather: style.weather, camera: style.camera, warmth: 0, dark: 0 };
  for (const [name, re, a] of MOODS) if (re.test(text)) { mood = name; adj = { ...adj, ...a }; break; }
  const cams = ['dolly_in', 'pan_left', 'orbit', 'pan_right', 'rise', 'track'];
  const off = variant ? variant.cameraOffset : 0;
  if (mood === 'neutral') adj.camera = cams[(index + off) % cams.length];
  const visual = detectScriptVisual(text);
  return { line: text, mood, ...adj, ...visual,
    variant: variant || variantFor(text) };
}
function planStyle3d({ topic, title, lines, styleId, seedKey, niche,
  maxScenes, realistic } = {}) {
  const text = `${topic || ''} ${title || ''} ${(lines || []).join(' ')}`;
  const suggestions = suggestStyles(text, 3);
  // Fixed brand style roz wahi, PAR kahani subah ki ho aur brand
  // raat wala ho toh script match toot jata hai (owner review
  // 27 Dec: subah ki chidiya kahani par festival-raat). Samay
  // ulta ho toh kahani ke hisab ka style, brand baaki cheezon me.
  const NIGHT_STYLES = ['neon_night_city', 'festival_lights',
    'night_stars_dream', 'temple_night_aarti', 'storm_drama',
    'emotional_dusk', 'river_evening'];
  const dayStory = /\b(subah|savere|dhoop|morning|din me|dopahar)\b/i.test(text);
  const nightStory = /\b(raat|night|chaand|chand|taare|stars)\b/i.test(text);
  let style = styleById(styleId || suggestions[0].id);
  let styleAdaptedForStory = false;
  if (styleId && dayStory && !nightStory && NIGHT_STYLES.includes(style.id)) {
    style = styleById(suggestions.find((x) => !NIGHT_STYLES.includes(x.id))?.id
      || 'hope_sunrise');
    styleAdaptedForStory = true;
  } else if (styleId && nightStory && !dayStory
    && !NIGHT_STYLES.includes(style.id)
    && /raat|night/i.test(text)) {
    style = styleById(suggestions.find((x) => NIGHT_STYLES.includes(x.id))?.id
      || 'night_stars_dream');
    styleAdaptedForStory = true;
  }
  const clean = (lines && lines.length ? lines : [title || 'GOD AI'])
    .map((l) => String(l || '').trim()).filter(Boolean);
  const variant = variantFor(seedKey || `${niche || ''}|${title || ''}`);
  const cap = Math.max(1, Math.min(6, Number(maxScenes) || 6));
  // Har line ka apna visual; paas-paas same prop/setting wali lines
  // ek scene me merge, taaki scene wahi dikhaye jo us pal bola ja
  // raha hai. lineStart se render voice timing par scene badalta hai.
  let groups = clean.map((line, i) => {
    const v = detectScriptVisual(line);
    return { lineStart: i, lineEnd: i, lines: [line], ...v };
  });
  const mergeable = (a, b) => a.prop === b.prop
    || (a.setting === b.setting && GENERIC_PROPS.has(b.prop));
  let merged = [];
  for (const g of groups) {
    const prev = merged[merged.length - 1];
    if (prev && mergeable(prev, g)) {
      prev.lineEnd = g.lineEnd; prev.lines.push(...g.lines);
      prev.props = [...new Set([...prev.props, ...g.props])].slice(0, 3);
      prev.matched = prev.matched || g.matched;
    } else merged.push({ ...g, lines: [...g.lines], props: [...g.props] });
  }
  groups = merged;
  // Cap se zyada ho toh sabse kamzor (generic/same-setting) padosi
  // merge karo — pehla hook scene aur aakhri CTA scene bacha kar.
  const SPECIFIC = { empty_box: 9, phone_settings: 9, phone_apps: 8,
    phone_restart: 8, cake: 8, chai: 8, money: 8, smooth_speed: 7,
    fridge: 7, family_laugh: 7, christmas_tree: 6, phone: 4, home: 2,
    food_plate: 5, question: 3, lightbulb: 0 };
  const spec = (g) => SPECIFIC[g.prop] ?? 6;
  while (groups.length > cap) {
    let best = 1; let bestScore = Infinity;
    for (let i = 1; i < groups.length - 1; i++) {
      const a = groups[i]; const b = groups[i + 1];
      if (!b) break;
      let score = (a.matched ? 2 : 0) + (b.matched ? 2 : 0)
        + (a.setting === b.setting ? -2 : 0)
        + Math.min(spec(a), spec(b)) * 0.35
        + (a.prop !== b.prop ? 1.5 : 0); // alag prop khona mehenga
      if (score < bestScore) { bestScore = score; best = i; }
    }
    const a = groups[best]; const b = groups[best + 1];
    if (!b) break;
    // Hero prop: zyada specific wala rakho (settings > phone,
    // khaali dabba > cake); barabar ho toh jo prop baaki scenes me
    // pehle se nahi hai wahi rakho — repeat kam, variety zyada.
    const usedElsewhere = new Set(groups
      .filter((_, gi) => gi !== best && gi !== best + 1)
      .map((g) => g.prop));
    let hero = spec(b) > spec(a) ? b : a;
    if (spec(a) === spec(b)) {
      if (usedElsewhere.has(a.prop) && !usedElsewhere.has(b.prop)) hero = b;
      else if (usedElsewhere.has(b.prop) && !usedElsewhere.has(a.prop)) hero = a;
    } else if (usedElsewhere.has(hero.prop)
      && !usedElsewhere.has((hero === a ? b : a).prop)
      && spec(hero === a ? b : a) >= spec(hero) - 2) {
      hero = hero === a ? b : a;
    }
    groups.splice(best, 2, { ...hero, lineStart: a.lineStart,
      lineEnd: b.lineEnd, lines: [...a.lines, ...b.lines],
      props: [...new Set([...a.props, ...b.props])].slice(0, 3),
      matched: a.matched || b.matched });
  }
  const scenes = groups.map((g, i) => {
    const scene = adaptScene(g.lines.join(' '), style, i, variant);
    const w = world.detectWorld(g.lines.join(' '),
      `${topic || ''} ${title || ''} ${niche || ''}`);
    if (w.weather) scene.weather = w.weather;
    if (w.action === 'run') scene.camera = 'track';
    else if (w.action === 'dance') scene.camera = 'bounce';
    else if (w.action === 'fly') scene.camera = 'rise';
    scene.world = w;
    // Group ka hero prop hi dikhega (adaptScene poori joined line se
    // dobara guess na kare).
    return { ...scene, shotIndex: i,
      shotScale: [1, 1.16, 1.06, 1.24, 1.1, 1.18][i % 6],
      shotFocusY: [0.58, 0.66, 0.6, 0.7, 0.62, 0.68][i % 6],
      setting: g.setting, prop: g.prop,
      props: g.props, action: g.action, expression: g.expression,
      matched: g.matched, lineStart: g.lineStart, lineEnd: g.lineEnd,
      realistic: !!realistic, world: scene.world,
      line: g.lines.join(' ') };
  });
  // Kahani ki ladki har scene me wahi ladki — ek scene me ladka,
  // dusre me ladki nahi (character consistency).
  const storyGirl = scenes.some((sc) => sc.world
    && (sc.world.characters || []).includes('girl'))
    || /\b(meera|ladki|girl|maa|mummy|behen|didi)\b/i.test(text);
  if (storyGirl) for (const sc of scenes) {
    if (sc.world && !(sc.world.characters || []).includes('girl')) {
      sc.world = { ...sc.world,
        characters: [...(sc.world.characters || []), 'girl'] };
    }
  }
  // Kahani ka hero har scene me wahi dikhe (owner review 27 Dec:
  // Tenali kahani me generic green-coat aadmi aa raha tha — story
  // video hi nahi lagta tha). Naam se character pehchan bandho.
  const storyCharacter = /tenali|krishnadevaraya|vijayanagara/i.test(text)
    ? 'tenali' : null;
  if (storyCharacter) for (const sc of scenes) sc.character = storyCharacter;
  const matchedScenes = scenes.filter((sc) => sc.matched).length;
  return { style, suggestions, scenes, variant, realistic: !!realistic, styleAdaptedForStory, character: storyCharacter,
    scriptMatch: { scenes: scenes.length, matchedScenes,
      ratio: scenes.length ? Number((matchedScenes / scenes.length).toFixed(2)) : 0,
      distinctProps: [...new Set(scenes.map((sc) => sc.prop))] } };
}

/* ---------------- 4. original low-poly 3D renderer ---------------- */
const shade = (hex, k, fogHex, fogK, warmth) => {
  let c = rgb(hex).map((v) => Math.max(0, Math.min(255, v * k)));
  if (warmth) c = [c[0] * (1 + warmth * 0.4), c[1], c[2] * (1 - warmth * 0.4)]
    .map((v) => Math.max(0, Math.min(255, v)));
  if (fogK > 0) c = lerpC(c.map(Math.round), rgb(fogHex), Math.min(0.85, fogK));
  return c.map(Math.round);
};
function cameraFor(kind, t, dur) {
  const p = dur > 0 ? (t % dur) / dur : 0;
  const ease = 0.5 - 0.5 * Math.cos(p * Math.PI * 2); // seamless loop
  const cam = { x: 0, y: 2.6, z: -11, yaw: 0, pitch: 0.06 };
  if (kind === 'dolly_in' || kind === 'slow_push') cam.z = -12.5 + ease * 3.2;
  else if (kind === 'pan_left') { cam.x = -2.4 + ease * 4.8; cam.yaw = 0.1 - ease * 0.2; }
  else if (kind === 'pan_right') { cam.x = 2.4 - ease * 4.8; cam.yaw = -0.1 + ease * 0.2; }
  else if (kind === 'orbit') { cam.x = Math.sin(p * Math.PI * 2) * 3.4; cam.z = -11 + Math.cos(p * Math.PI * 2) * 1.2; cam.yaw = -cam.x * 0.045; }
  else if (kind === 'rise') { cam.y = 1.8 + ease * 3.4; cam.pitch = 0.16 - ease * 0.1; }
  else if (kind === 'track') { cam.x = Math.sin(p * Math.PI * 2) * 1.6; cam.z = -10.5 - ease * 1.5; }
  else if (kind === 'bounce') { cam.y = 2.6 + Math.abs(Math.sin(p * Math.PI * 4)) * 0.35; cam.z = -11.5 + ease * 2; }
  else if (kind === 'shake_push') { cam.z = -12 + ease * 3; cam.x = Math.sin(t * 22) * 0.05; cam.y = 2.6 + Math.cos(t * 19) * 0.05; }
  return cam;
}
/* ---------------- DETAIL ENGINE helpers ---------------- */
function detailProfile(pro, plan) {
  // Clean Director budget: detail hai, shor nahi.
  if (plan && plan.detail) {
    return { level: pro ? 'ultra_clean' : 'high_clean', ...plan.detail };
  }
  return pro
    ? { level: 'ultra', clouds: 7, grass: 260, flowers: 90, stones: 70,
      bushes: 34, rocks: 26, fencePosts: 22, grain: 7 }
    : { level: 'high', clouds: 5, grass: 150, flowers: 50, stones: 44,
      bushes: 20, rocks: 16, fencePosts: 16, grain: 5 };
}
/** Film finish: warm grade + vignette + animated grain (step-2 px,
 * free-server safe). Makes flat polygons feel like a real camera. */
function filmFinish(cv, t, seed, pro) {
  const { W, H, buf } = cv;
  const cx = W / 2; const cy = H / 2; const maxD = Math.hypot(cx, cy);
  const frame = Math.floor(t * 12);
  for (let y = 0; y < H; y += 2) {
    for (let x = 0; x < W; x += 2) {
      const d = Math.hypot(x - cx, y - cy) / maxD;
      const vig = 1 - 0.34 * Math.max(0, d - 0.55) ** 2 * 2.2;
      let hsh = (x * 374761393 + y * 668265263 + frame * 2246822519 + seed * 3266489917) | 0;
      hsh = Math.imul(hsh ^ (hsh >>> 13), 1274126177);
      const grain = (((hsh ^ (hsh >>> 16)) >>> 0) / 4294967295 - 0.5)
        * (pro ? 5 : 4);
      for (let dy = 0; dy < 2 && y + dy < H; dy++) {
        for (let dx = 0; dx < 2 && x + dx < W; dx++) {
          const i = ((y + dy) * W + x + dx) * 3;
          buf[i] = Math.max(0, Math.min(255, buf[i] * vig * 1.045 + grain));
          buf[i + 1] = Math.max(0, Math.min(255, buf[i + 1] * vig + grain));
          buf[i + 2] = Math.max(0, Math.min(255, buf[i + 2] * vig * 0.955 + grain));
        }
      }
    }
  }
}

/* ---- HERO PROP: script ki cheez badi, saaf, screen par ---- */
function drawHeroProp(cv, scene, t, seed, pro, plan) {
  const variant = scene.variant || variantFor(scene.line || '');
  const side = variant.propSide === 'right' ? 1 : -1;
  const pulse = 1 + Math.sin(t * Math.PI * 2 / 4 * 2) * 0.035;
  const DW = cv.designW || 360; const DH = cv.designH || 640;
  const cx = DW / 2 + side * ((plan && plan.heroSideOffset) || 88) * Math.min(DW / 360, 1.3);
  const cy = (((plan && plan.heroY) || 302) / 640) * DH
    + Math.sin(t * Math.PI * 2 / 4) * 5;
  const u = pulse * ((plan && plan.heroScale) || 1) * (DW > DH ? 1.25 : 1); // director scale, landscape me prop padhne layak
  const R = (x, y, w, h, c, a = 1) =>
    cv.rect(cx + x * u, cy + y * u, w * u, h * u, rgb(c), a);
  const C = (x, y, r, c, a = 1) => cv.circle(cx + x * u, cy + y * u, r * u, rgb(c), a);
  const E = (x, y, rx, ry, c, a = 1) =>
    cv.ellipse(cx + x * u, cy + y * u, rx * u, ry * u, rgb(c), a);
  const P = (pts, c, a = 1) =>
    cv.polygon(pts.map(([x, y]) => [cx + x * u, cy + y * u]), rgb(c), a);
  const L = (x1, y1, x2, y2, w, c, a = 1) =>
    cv.line(cx + x1 * u, cy + y1 * u, cx + x2 * u, cy + y2 * u, w * u, rgb(c), a);
  // Set-piece backdrop: setting ke hisab se rang + arch, taaki prop
  // background me ghule nahi, kahani ka hissa lage.
  const backdrops = { kitchen: '#f59e0b', tech: '#2563eb', home: '#db2777',
    temple: '#d97706', festival: '#7c3aed', nature: '#059669',
    rain: '#0369a1', school: '#0891b2', office: '#475569',
    emotional: '#be185d', journey: '#0f766e', night: '#312e81',
    health: '#0d9488', success: '#ca8a04', cta: '#9333ea', story: '#64748b' };
  const bd = backdrops[scene.setting] || '#64748b';
  // Backdrop ab sirf halki parchaai hai — pehle bada rang-biranga
  // gola prop ke peeche ek aur layer ban jata tha.
  E(0, 8, 82, 104, bd, plan ? 0.1 : 0.3);
  E(0, 8, 70, 92, '#ffffff', plan ? 0.05 : 0.16);
  E(0, 86, 62, 13, '#000000', 0.2); // ground shadow, prop ke pairon ke paas
  const prop = scene.prop || 'lightbulb';
  const bob = Math.sin(t * Math.PI * 2 / 4 * 2) * 3;
  if (prop === 'fridge') {
    R(-42, -88 + bob, 84, 176, '#334155'); R(-38, -84 + bob, 76, 168, '#e2e8f0');
    R(-38, -84 + bob, 76, 52, '#cbd5e1'); // freezer
    L(-38, -32 + bob, 38, -32 + bob, 4, '#64748b');
    // Khula darwaza (side ki taraf) + andar khaali shelves
    P([[38, -84 + bob], [72, -64 + bob], [72, 66 + bob], [38, 84 + bob]], '#f1f5f9');
    P([[42, -72 + bob], [66, -58 + bob], [66, 54 + bob], [42, 70 + bob]], '#bae6fd', 0.85);
    for (const sy of [-6, 30, 62]) { R(-32, sy + bob, 64, 5, '#94a3b8'); }
    E(0, 24 + bob, 24, 6, '#ffffff'); // khaali plate
    C(-18, -52 + bob, 9, '#fca5a5'); C(4, -52 + bob, 9, '#fde68a');
    C(24, -52 + bob, 9, '#86efac');
    R(28, -70 + bob, 5, 34, '#475569'); // handle
    for (let i = 0; i < 5; i++) { // thandi hawa
      C(-52 + i * 8, 96 + bob + Math.sin(t * 3 + i) * 4, 7, '#e0f2fe', 0.5);
    }
    if (scene.action === 'missing' || scene.action === 'empty') {
      C(52, -96 + bob, 17, '#ef4444'); L(44, -104 + bob, 60, -88 + bob, 6, '#ffffff');
      L(60, -104 + bob, 44, -88 + bob, 6, '#ffffff');
    }
  } else if (prop === 'cake') {
    E(0, 62 + bob, 66, 14, '#f8fafc'); E(0, 58 + bob, 52, 10, '#e2e8f0');
    R(-48, 18 + bob, 96, 42, '#92400e'); R(-48, 18 + bob, 96, 14, '#fbcfe8');
    R(-38, -22 + bob, 76, 42, '#b45309'); R(-38, -22 + bob, 76, 13, '#fdf2f8');
    for (let i = 0; i < 6; i++) C(-40 + i * 16, 34 + bob, 6, i % 2 ? '#ef4444' : '#f472b6');
    for (const fx of [-24, 0, 24]) {
      R(fx - 3, -52 + bob, 6, 30, '#38bdf8');
      E(fx, -62 + bob + Math.sin(t * 9 + fx) * 2, 6, 11, '#f59e0b');
      E(fx, -60 + bob, 3, 6, '#fef3c7');
    }
    P([[48, 18 + bob], [78, 34 + bob], [48, 60 + bob]], '#fde68a'); // slice
  } else if (prop === 'empty_box') {
    P([[-52, -6 + bob], [52, -6 + bob], [40, 66 + bob], [-40, 66 + bob]], '#d97706');
    P([[-52, -6 + bob], [-78, -44 + bob], [-30, -52 + bob], [-16, -14 + bob]], '#f59e0b');
    P([[52, -6 + bob], [78, -44 + bob], [30, -52 + bob], [16, -14 + bob]], '#fbbf24');
    E(0, -8 + bob, 48, 13, '#78350f'); // khaali andar
    L(18, -34 + bob, 52, 18 + bob, 7, '#cbd5e1'); // chamach
    E(14, -42 + bob, 13, 17, '#e2e8f0'); E(14, -42 + bob, 8, 11, '#f8fafc');
    for (let i = 0; i < 5; i++) C(-34 + i * 15, 82 + bob, 3.5, '#92400e');
    C(-56, -72 + bob, 15, '#ef4444'); L(-63, -79 + bob, -49, -65 + bob, 5, '#ffffff');
    L(-49, -79 + bob, -63, -65 + bob, 5, '#ffffff');
  } else if (prop === 'chai') {
    E(0, 66 + bob, 58, 13, '#f8fafc');
    P([[-46, -18 + bob], [46, -18 + bob], [34, 58 + bob], [-34, 58 + bob]], '#ffffff');
    E(0, -18 + bob, 46, 12, '#b45309'); E(0, -20 + bob, 38, 9, '#d97706');
    for (let i = 0; i < 18; i++) { // handle arc
      const a = -1.2 + i / 17 * 2.4;
      C(48 + Math.cos(a) * 20, 18 + bob + Math.sin(a) * 28, 5, '#e2e8f0');
    }
    for (const sx of [-24, 0, 24]) { // bhaap
      for (let i = 0; i < 7; i++) {
        C(sx + Math.sin(t * 4 + i * 0.9 + sx) * 7, -44 - i * 11 + bob,
          5 - i * 0.35, '#ffffff', 0.55 - i * 0.06);
      }
    }
    C(-18, 22 + bob, 9, '#f59e0b', 0.85); C(16, 34 + bob, 7, '#f59e0b', 0.7);
  } else if (prop.startsWith('phone') || prop === 'smooth_speed') {
    R(-40, -92 + bob, 80, 184, '#0f172a'); R(-34, -78 + bob, 68, 146, '#1d4ed8');
    R(-34, -78 + bob, 68, 146, '#38bdf8', 0.35);
    C(0, 80 + bob, 7, '#334155'); R(-14, -88 + bob, 28, 5, '#334155');
    if (prop === 'phone_apps') {
      const cols = ['#ef4444', '#22c55e', '#f59e0b', '#a855f7', '#ec4899',
        '#14b8a6', '#f97316', '#eab308', '#06b6d4'];
      cols.forEach((c, i) => {
        const ax = -24 + (i % 3) * 24; const ay = -58 + Math.floor(i / 3) * 34;
        R(ax - 9, ay + bob, 18, 18, c); C(ax, ay + 9 + bob, 4, '#ffffff', 0.9);
      });
      R(-24, 48 + bob, 48, 10, '#ffffff', 0.85);
    } else if (prop === 'phone_settings') {
      for (let i = 0; i < 8; i++) {
        const a = i / 8 * Math.PI * 2 + t * 0.9;
        R(Math.cos(a) * 34 - 7, -12 + bob + Math.sin(a) * 34 - 7, 14, 14, '#f8fafc');
      }
      C(0, -12 + bob, 34, '#f8fafc'); C(0, -12 + bob, 16, '#1d4ed8');
      R(-24, 44 + bob, 48, 9, '#ffffff', 0.9); C(12, 48 + bob, 10, '#22c55e');
    } else if (prop === 'smooth_speed') {
      for (let i = 0; i < 5; i++) {
        L(-66, -50 + i * 26 + bob, -44, -50 + i * 26 + bob, 6, '#facc15');
        L(44, -50 + i * 26 + bob, 66, -50 + i * 26 + bob, 6, '#facc15');
      }
      L(-20, -6 + bob, -4, 14 + bob, 11, '#22c55e');
      L(-4, 14 + bob, 28, -34 + bob, 11, '#22c55e');
      R(-24, 42 + bob, 48, 10, '#ffffff', 0.9);
    } else { // phone / restart: ghumta arrow
      const rot = t * 1.6;
      for (let i = 0; i < 22; i++) {
        const a = rot + i / 22 * Math.PI * 1.55;
        C(Math.cos(a) * 30, -14 + bob + Math.sin(a) * 30, 5.5, '#ffffff');
      }
      const ea = rot + Math.PI * 1.55;
      const ex = Math.cos(ea) * 30; const ey = -14 + bob + Math.sin(ea) * 30;
      P([[ex, ey], [ex - 20, ey - 4], [ex - 4, ey + 18]], '#facc15');
      C(0, -14 + bob, 9, '#facc15');
      R(-24, 42 + bob, 48, 10, '#ffffff', 0.9);
    }
  } else if (prop === 'dance_party') {
    // Teen chhote dancer + music notes — bheed nahi, party saaf.
    const cols = ['#db2777', '#2563eb', '#059669'];
    [-44, 0, 44].forEach((px, i) => {
      const py = bob - Math.abs(Math.sin(t * 6 + i * 2.1)) * 12;
      R(px - 15, -6 + py, 30, 58, cols[i]);
      C(px, -34 + py, 20, '#f2b880');
      P([[px - 20, -44 + py], [px, -66 + py], [px + 20, -44 + py]], '#1d1d2e');
      C(px - 7, -37 + py, 3, '#1d1d2e'); C(px + 7, -37 + py, 3, '#1d1d2e');
      L(px - 15, 4 + py, px - 34, -22 + py + Math.sin(t * 6 + i) * 8, 9, '#f2b880');
      L(px + 15, 4 + py, px + 34, -22 + py - Math.sin(t * 6 + i) * 8, 9, '#f2b880');
      L(px - 8, 52 + py, px - 18, 84 + py, 10, '#2e3a6e');
      L(px + 8, 52 + py, px + 20, 84 + py, 10, '#2e3a6e');
    });
    for (let i = 0; i < 5; i++) { // music notes
      const nx = -64 + i * 32; const ny = -92 + Math.sin(t * 4 + i * 1.6) * 8;
      C(nx, ny, 7, '#facc15'); L(nx + 7, ny, nx + 7, ny - 24, 4, '#facc15');
      P([[nx + 7, ny - 24], [nx + 20, ny - 18], [nx + 7, ny - 12]], '#facc15');
    }
  } else if (prop === 'family_laugh') {
    const people = [[-46, '#2563eb', 0], [0, '#db2777', 14], [46, '#059669', 0]];
    for (const [px, col, lift] of people) {
      const py = bob - lift + Math.abs(Math.sin(t * 5 + px)) * 5;
      R(px - 20, 6 + py, 40, 72, col);
      C(px, -30 + py, 27, '#f2b880');
      P([[px - 27, -42 + py], [px, -72 + py], [px + 27, -42 + py]], '#1d1d2e');
      C(px - 10, -34 + py, 3.5, '#1d1d2e'); C(px + 10, -34 + py, 3.5, '#1d1d2e');
      for (let i = 0; i <= 6; i++) { // hasi wala munh
        const a = Math.PI * (0.15 + 0.7 * i / 6);
        C(px + Math.cos(a) * 13, -24 + py + Math.sin(a) * 10, 3.4, '#8a3a2e');
      }
      C(px - 19, -20 + py, 6, '#ff9d76', 0.7); C(px + 19, -20 + py, 6, '#ff9d76', 0.7);
    }
  } else if (prop === 'christmas_tree') {
    R(-10, 58 + bob, 20, 34, '#92400e');
    P([[-58, 62 + bob], [0, -6 + bob], [58, 62 + bob]], '#15803d');
    P([[-46, 18 + bob], [0, -48 + bob], [46, 18 + bob]], '#16a34a');
    P([[-32, -24 + bob], [0, -84 + bob], [32, -24 + bob]], '#22c55e');
    const orn = ['#ef4444', '#facc15', '#38bdf8', '#f472b6', '#ffffff'];
    for (let i = 0; i < 14; i++) {
      C(-38 + (i * 23) % 76, -52 + (i * 17) % 104 + bob, 5.5, orn[i % 5]);
    }
    P([[0, -112 + bob], [7, -94 + bob], [24, -94 + bob], [10, -84 + bob],
      [15, -68 + bob], [0, -78 + bob], [-15, -68 + bob], [-10, -84 + bob],
      [-24, -94 + bob], [-7, -94 + bob]], '#facc15');
    R(-62, 76 + bob, 30, 24, '#dc2626'); R(-50, 76 + bob, 6, 24, '#facc15');
    R(34, 76 + bob, 30, 24, '#2563eb'); R(46, 76 + bob, 6, 24, '#ffffff');
  } else if (prop === 'money') {
    R(-64, -34 + bob, 128, 68, '#15803d'); R(-56, -26 + bob, 112, 52, '#22c55e');
    C(0, bob, 24, '#bbf7d0'); C(0, bob, 17, '#16a34a');
    C(-44, bob, 10, '#bbf7d0'); C(44, bob, 10, '#bbf7d0');
    for (const [px, py] of [[-40, 58], [0, 68], [40, 58]]) {
      C(px, py + bob, 17, '#facc15'); C(px, py + bob, 12, '#fde68a');
    }
    if (/na |nahi|bina/i.test(scene.line || '')) {
      L(-70, -52 + bob, 70, 66 + bob, 11, '#ef4444');
    }
  } else if (prop === 'question') {
    P([[-62, -78 + bob], [62, -78 + bob], [62, 34 + bob], [18, 34 + bob],
      [2, 74 + bob], [-8, 34 + bob], [-62, 34 + bob]], '#ffffff');
    for (let i = 0; i < 16; i++) { // "?" ka ghumav
      const a = Math.PI * (1.05 - i / 15 * 1.5);
      C(Math.cos(a) * 26, -34 + bob + Math.sin(a) * 26, 8, '#9333ea');
    }
    L(12, -12 + bob, 2, 8 + bob, 15, '#9333ea');
    C(0, 24 + bob, 9, '#9333ea');
  } else if (prop === 'temple' || prop === 'diya') {
    if (prop === 'temple') {
      R(-58, 22 + bob, 116, 66, '#f59e0b'); R(-44, -22 + bob, 88, 46, '#fbbf24');
      P([[-34, -22 + bob], [0, -92 + bob], [34, -22 + bob]], '#dc2626');
      C(0, -98 + bob, 8, '#facc15');
      R(-16, 38 + bob, 32, 50, '#78350f');
      for (const px of [-44, 44]) { R(px - 6, 30 + bob, 12, 58, '#fff7ed'); }
    }
    E(0, 82 + bob, 42, 13, '#92400e'); E(0, 76 + bob, 34, 10, '#b45309');
    E(0, 52 + bob + Math.sin(t * 8) * 2, 11, 22, '#f59e0b');
    E(0, 58 + bob, 6, 13, '#fef3c7');
    C(0, 58 + bob, 34, '#facc15', 0.22);
  } else if (prop === 'train') {
    R(-70, -30 + bob, 140, 78, '#2563eb'); R(-70, -30 + bob, 140, 22, '#1e40af');
    for (let i = 0; i < 4; i++) R(-58 + i * 34, -18 + bob, 24, 26, '#bae6fd');
    R(-70, 34 + bob, 140, 12, '#facc15');
    for (const px of [-44, 0, 44]) { C(px, 62 + bob, 15, '#1f2937'); C(px, 62 + bob, 7, '#9ca3af'); }
    L(-82, 84 + bob, 82, 84 + bob, 6, '#475569');
    for (let i = 0; i < 6; i++) L(-70 + i * 28, 78 + bob, -70 + i * 28, 92 + bob, 5, '#92400e');
  } else if (prop === 'rainbow') {
    // Saat rang ka indradhanush — jo bola, wahi dikha.
    const cols = ['#ef4444', '#f97316', '#facc15', '#22c55e',
      '#38bdf8', '#6366f1', '#a855f7'];
    cols.forEach((col, i) => {
      const r = 86 - i * 11;
      for (let a = 0; a <= 24; a++) {
        const ang = Math.PI * a / 24;
        C(Math.cos(ang) * r, 62 + bob - Math.sin(ang) * r, 6.5, col, 0.95);
      }
    });
    C(-88, 62 + bob, 20, '#ffffff'); C(-64, 66 + bob, 15, '#ffffff');
    C(88, 62 + bob, 20, '#ffffff'); C(64, 66 + bob, 15, '#ffffff');
  } else if (prop === 'umbrella_rain') {
    for (let i = 0; i < 26; i++) {
      const rx = -78 + (i * 31) % 156;
      const ry = -96 + ((i * 47 + t * 130) % 190);
      L(rx, ry, rx - 5, ry + 20, 3.5, '#7dd3fc', 0.85);
    }
    P([[-72, -6 + bob], [-36, -58 + bob], [0, -72 + bob], [36, -58 + bob],
      [72, -6 + bob], [36, -18 + bob], [0, -6 + bob], [-36, -18 + bob]], '#dc2626');
    L(0, -72 + bob, 0, 58 + bob, 7, '#334155');
    for (let i = 0; i < 8; i++) {
      const a = Math.PI * i / 7;
      C(Math.cos(a) * 18, 58 + bob + Math.sin(a) * 16, 4.5, '#334155');
    }
  } else if (prop === 'school_book') {
    P([[-64, -42 + bob], [0, -58 + bob], [0, 58 + bob], [-64, 42 + bob]], '#ffffff');
    P([[64, -42 + bob], [0, -58 + bob], [0, 58 + bob], [64, 42 + bob]], '#fef3c7');
    P([[-64, -42 + bob], [0, -58 + bob], [0, 58 + bob], [-64, 42 + bob]], '#2563eb', 0.18);
    for (let i = 0; i < 5; i++) {
      L(-52, -26 + i * 18 + bob, -12, -34 + i * 18 + bob, 4, '#64748b');
      L(12, -34 + i * 18 + bob, 52, -26 + i * 18 + bob, 4, '#64748b');
    }
    L(38, 78 + bob, 74, 30 + bob, 11, '#f59e0b'); // pencil
    P([[74, 30 + bob], [84, 16 + bob], [62, 24 + bob]], '#fde68a');
  } else if (prop === 'laptop_office') {
    R(-62, -62 + bob, 124, 84, '#1f2937'); R(-54, -54 + bob, 108, 68, '#38bdf8');
    R(-42, -40 + bob, 84, 12, '#ffffff', 0.9);
    R(-42, -18 + bob, 58, 10, '#ffffff', 0.75);
    R(-42, 2 + bob, 70, 10, '#ffffff', 0.6);
    P([[-74, 24 + bob], [74, 24 + bob], [62, 52 + bob], [-62, 52 + bob]], '#475569');
    for (let i = 0; i < 5; i++) R(-48 + i * 22, 32 + bob, 15, 8, '#cbd5e1');
  } else if (prop === 'heart') {
    const s = 1 + Math.sin(t * Math.PI * 2 / 4 * 2) * 0.07;
    C(-28 * s, -30 + bob, 34 * s, '#e11d48'); C(28 * s, -30 + bob, 34 * s, '#e11d48');
    P([[-58 * s, -18 + bob], [58 * s, -18 + bob], [0, 76 + bob]], '#e11d48');
    C(-24, -42 + bob, 12, '#fda4af', 0.85);
  } else if (prop === 'gift') {
    R(-52, -6 + bob, 104, 84, '#7c3aed'); R(-60, -34 + bob, 120, 30, '#9333ea');
    R(-9, -34 + bob, 18, 112, '#facc15');
    E(-24, -52 + bob, 24, 14, '#f472b6'); E(24, -52 + bob, 24, 14, '#f472b6');
    C(0, -48 + bob, 11, '#db2777');
  } else if (prop === 'trophy') {
    P([[-44, -74 + bob], [44, -74 + bob], [34, 6 + bob], [-34, 6 + bob]], '#facc15');
    for (let i = 0; i < 14; i++) {
      const a = Math.PI * (0.5 + i / 13);
      C(-52 + Math.cos(a) * 20, -44 + bob + Math.sin(a) * 30, 6, '#eab308');
      C(52 - Math.cos(a) * 20, -44 + bob + Math.sin(a) * 30, 6, '#eab308');
    }
    R(-10, 6 + bob, 20, 34, '#eab308'); R(-36, 40 + bob, 72, 16, '#92400e');
    P([[0, -58 + bob], [8, -40 + bob], [26, -40 + bob], [12, -28 + bob],
      [17, -10 + bob], [0, -20 + bob], [-17, -10 + bob], [-12, -28 + bob],
      [-26, -40 + bob], [-8, -40 + bob]], '#fff7ed');
  } else if (prop === 'clock') {
    C(0, bob, 66, '#ffffff'); C(0, bob, 58, '#f8fafc');
    for (let i = 0; i < 12; i++) {
      const a = i / 12 * Math.PI * 2;
      C(Math.cos(a) * 48, bob + Math.sin(a) * 48, i % 3 ? 3.5 : 6, '#334155');
    }
    const ha = t * 0.5 - Math.PI / 2; const ma = t * 2.2 - Math.PI / 2;
    L(0, bob, Math.cos(ha) * 30, bob + Math.sin(ha) * 30, 9, '#1f2937');
    L(0, bob, Math.cos(ma) * 46, bob + Math.sin(ma) * 46, 6, '#dc2626');
    C(0, bob, 8, '#dc2626');
  } else if (prop === 'sun_morning' || prop === 'moon_night') {
    if (prop === 'sun_morning') {
      for (let i = 0; i < 12; i++) {
        const a = i / 12 * Math.PI * 2 + t * 0.25;
        L(Math.cos(a) * 52, bob + Math.sin(a) * 52,
          Math.cos(a) * 74, bob + Math.sin(a) * 74, 8, '#f59e0b');
      }
      C(0, bob, 48, '#facc15'); C(-14, -12 + bob, 14, '#fef3c7', 0.9);
    } else {
      C(0, bob, 56, '#f8fafc'); C(26, -18 + bob, 48, bd, 0.92);
      for (let i = 0; i < 10; i++) {
        C(-70 + (i * 29) % 140, -80 + (i * 37) % 150 + bob, 4, '#fde68a');
      }
    }
    E(0, 84 + bob, 70, 16, '#14532d', 0.85);
  } else if (prop === 'food_plate') {
    E(0, 44 + bob, 70, 22, '#f8fafc'); E(0, 38 + bob, 56, 17, '#e2e8f0');
    C(-26, 26 + bob, 24, '#f59e0b'); C(24, 22 + bob, 27, '#dc2626');
    C(0, 8 + bob, 22, '#facc15');
    for (let i = 0; i < 8; i++) C(-34 + i * 10, 18 + bob + (i % 3) * 7, 4, '#16a34a');
    for (const sx of [-24, 18]) {
      for (let i = 0; i < 6; i++) {
        C(sx + Math.sin(t * 4 + i + sx) * 6, -34 - i * 11 + bob, 5, '#ffffff', 0.5);
      }
    }
  } else if (prop === 'bird') {
    E(0, 16 + bob, 52, 38, '#38bdf8');
    C(42, -22 + bob, 27, '#7dd3fc');
    P([[66, -24 + bob], [94, -14 + bob], [64, -6 + bob]], '#f59e0b');
    C(48, -30 + bob, 5, '#0f172a');
    const flap = Math.sin(t * 9) * 22;
    P([[-6, 2 + bob], [-62, -34 - flap + bob], [-38, 30 + bob]], '#2563eb');
    L(-52, 34 + bob, -84, 52 + bob, 9, '#1d4ed8');
    L(-8, 52 + bob, -8, 78 + bob, 5, '#f59e0b');
    L(16, 52 + bob, 16, 78 + bob, 5, '#f59e0b');
  } else if (prop === 'water_bowl') {
    // Bartan ka shareer: sirf rim ellipse UFO lagta tha.
    P([[-58, 6], [58, 6], [40, 44], [-40, 44]], '#2563eb');
    // Paani ka katora + boondein — madad/seva wali line ka hero.
    E(0, 34 + bob, 68, 26, '#0369a1'); E(0, 26 + bob, 58, 19, '#38bdf8');
    E(0, 24 + bob, 44, 13, '#bae6fd');
    for (let i = 0; i < 5; i++) {
      const dy = ((t * 60 + i * 26) % 90);
      C(-36 + i * 18, -70 + dy + bob, 5, '#7dd3fc', 0.9);
    }
  } else if (prop === 'letter') {
    R(-68, -42 + bob, 136, 88, '#ffffff');
    P([[-68, -42 + bob], [0, 16 + bob], [68, -42 + bob]], '#fda4af');
    P([[-68, 46 + bob], [0, -2 + bob], [68, 46 + bob]], '#fecdd3');
    C(0, 8 + bob, 15, '#e11d48');
  } else if (prop === 'cycle' || prop === 'car') {
    if (prop === 'cycle') {
      for (const px of [-46, 46]) {
        for (let i = 0; i < 20; i++) {
          const a = i / 20 * Math.PI * 2;
          C(px + Math.cos(a) * 30, 48 + bob + Math.sin(a) * 30, 4.5, '#1f2937');
        }
        C(px, 48 + bob, 7, '#64748b');
      }
      L(-46, 48 + bob, -8, -8 + bob, 7, '#dc2626');
      L(-8, -8 + bob, 34, -2 + bob, 7, '#dc2626');
      L(34, -2 + bob, 46, 48 + bob, 7, '#dc2626');
      L(-8, -8 + bob, 6, 48 + bob, 7, '#dc2626');
      L(-24, -24 + bob, 6, -24 + bob, 8, '#1f2937');
      L(34, -2 + bob, 44, -30 + bob, 6, '#1f2937');
    } else {
      R(-72, 6 + bob, 144, 44, '#2563eb');
      P([[-44, 8 + bob], [-24, -34 + bob], [34, -34 + bob], [56, 8 + bob]], '#3b82f6');
      R(-20, -28 + bob, 24, 30, '#bae6fd'); R(10, -28 + bob, 24, 30, '#bae6fd');
      for (const px of [-44, 44]) { C(px, 54 + bob, 20, '#111827'); C(px, 54 + bob, 9, '#d1d5db'); }
      C(66, 26 + bob, 8, '#fde68a');
    }
  } else if (prop === 'health') {
    R(-58, -70 + bob, 116, 140, '#ffffff');
    R(-16, -46 + bob, 32, 92, '#dc2626'); R(-46, -16 + bob, 92, 32, '#dc2626');
  } else if (prop === 'tree_nature' || prop === 'home') {
    if (prop === 'home') {
      R(-56, -2 + bob, 112, 80, '#fde68a');
      P([[-68, -2 + bob], [0, -66 + bob], [68, -2 + bob]], '#b45309');
      R(-16, 28 + bob, 32, 50, '#92400e');
      R(-46, 16 + bob, 24, 24, '#bae6fd'); R(24, 16 + bob, 24, 24, '#bae6fd');
    } else {
      R(-9, 22 + bob, 18, 62, '#92400e');
      C(0, -34 + bob, 52, '#16a34a'); C(-40, -6 + bob, 36, '#15803d');
      C(40, -6 + bob, 36, '#22c55e');
      for (let i = 0; i < 9; i++) C(-42 + (i * 19) % 84, -62 + (i * 23) % 76 + bob, 6, '#f97316');
    }
  } else { // lightbulb — generic idea, sirf jab script me kuch na mile
    C(0, -22 + bob, 48, '#fde68a'); C(0, -22 + bob, 48, '#facc15', 0.45);
    R(-18, 22 + bob, 36, 12, '#64748b'); R(-18, 38 + bob, 36, 12, '#475569');
    R(-12, 54 + bob, 24, 14, '#334155');
    for (let i = 0; i < 8; i++) {
      const a = i / 8 * Math.PI * 2 + t * 0.4;
      L(Math.cos(a) * 58, -22 + bob + Math.sin(a) * 58,
        Math.cos(a) * 76, -22 + bob + Math.sin(a) * 76, 6, '#f59e0b');
    }
  }
  // Dusra prop chhota, dusri taraf — line ki dusri cheez bhi dikhe.
  const second = (scene.props || [])[1];
  if (second && second !== prop) {
    const keep = { ...scene, prop: second, props: [second],
      variant: { ...variant, propSide: side > 0 ? 'left' : 'right' } };
    // Chhota version: wahi drawing, aadha scale via unit trick nahi —
    // seedha badge circle + prop naam ka rang, bheed nahi badhegi.
    // Khaali gola badge hata diya — bina matlab ka disc dikhta tha.
    void keep;
  }
  return 1;
}

/* ---- BLENDER-STYLE REALISTIC ENGINE (Cycles-inspired, apna code) ---- */
// PBR-style material table: roughness = kitna matte, metallic =
// metal jaisa reflection, specular = chamak ki taqat. Render inhi
// values se highlight/shadow/texture ki strength decide karta hai.
const MATERIALS = {
  brickWall: { roughness: 0.92, metallic: 0, specular: 0.12 },
  roofTile: { roughness: 0.78, metallic: 0, specular: 0.28 },
  glassWindow: { roughness: 0.08, metallic: 0.1, specular: 0.95 },
  leaf: { roughness: 0.85, metallic: 0, specular: 0.18 },
  bark: { roughness: 0.97, metallic: 0, specular: 0.05 },
  ground: { roughness: 0.95, metallic: 0, specular: 0.08 },
  wetPath: { roughness: 0.22, metallic: 0.05, specular: 0.82 },
  skin: { roughness: 0.55, metallic: 0, specular: 0.35, subsurface: 0.6 },
  fabric: { roughness: 0.9, metallic: 0, specular: 0.1 },
  hair: { roughness: 0.42, metallic: 0, specular: 0.55 },
  metalProp: { roughness: 0.3, metallic: 0.85, specular: 0.9 },
};
function dotPx(cv, x, y, r, c, a = 1) {
  const k = cv.k; const cx = x * k; const cy = y * k; const rr = Math.max(0.6, r * k);
  const x0 = Math.max(0, Math.floor(cx - rr)); const x1 = Math.min(cv.W - 1, Math.ceil(cx + rr));
  const y0 = Math.max(0, Math.floor(cy - rr)); const y1 = Math.min(cv.H - 1, Math.ceil(cy + rr));
  for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) {
    const dx = (xx - cx) / rr; const dy = (yy - cy) / rr;
    if (dx * dx + dy * dy <= 1) cv.px(xx, yy, c, a);
  }
}
/** Scene-level realistic pass: procedural textures, smooth shading,
 * AO, GI bounce, reflections, volumetrics. Returns element count. */
function realisticScenePass(cv, ctx) {
  const { style, scene, t, seed, pro, project, facades, trees,
    charInfo, polys, sunX, sunY } = ctx;
  const inten = ctx.intensity ?? 1; // Clean Director budget
  const W = cv.designW || 360; const H = cv.designH || 640;
  let n = 0;
  const rnd = mulberry32(seed + 20261226);
  // GI bounce: neeche ground ka rang upar ki taraf halka bounce,
  // upar sky ka thanda rang — Cycles global illumination jaisa feel.
  for (let gi = 0; gi < 12; gi++) { // gradient, koi hard line nahi
    cv.rect(0, H * 0.52 + gi * H * 0.04, W, H * 0.04 + 1,
      rgb(style.ground), 0.006 + gi * 0.002);
    cv.rect(0, gi * H * 0.033, W, H * 0.033 + 1,
      rgb(style.sky[1]), 0.016 - gi * 0.001);
    n += 2;
  }
  // Horizon haze (atmospheric perspective): door ki cheezein dhundli.
  for (let i = 0; i < 5; i++) {
    cv.ellipse(W / 2, H * 0.5 + i * 6, W * 0.62, 13 - i * 1.6,
      rgb(style.fog), 0.075 - i * 0.012); n++;
  }
  // Volumetric light shafts suraj se (god rays, Cycles volume jaisa).
  for (let i = 0; i < Math.round((pro ? 7 : 5) * inten); i++) {
    const a = -0.62 + i * 0.21 + Math.sin(t * 0.7 + i) * 0.02;
    cv.polygon([[sunX, sunY],
      [sunX + Math.sin(a - 0.045) * 680, sunY + Math.cos(a - 0.045) * 680],
      [sunX + Math.sin(a + 0.045) * 680, sunY + Math.cos(a + 0.045) * 680]],
    rgb(style.sun), 0.032);
    n++;
  }
  // Buildings: brick courses + noise texture + AO base + bevel light
  // edge + roof specular sheen (roughness ke hisab se).
  for (const f of facades) {
    const tl = project([f.x - f.bw / 2, f.h, f.faceZ]);
    const tr = project([f.x + f.bw / 2, f.h, f.faceZ]);
    const bl = project([f.x - f.bw / 2, 0, f.faceZ]);
    const br = project([f.x + f.bw / 2, 0, f.faceZ]);
    if (!tl || !tr || !bl || !br) continue;
    const wPx = Math.abs(tr[0] - tl[0]); const hPx = Math.abs(bl[1] - tl[1]);
    if (wPx < 8 || hPx < 12) continue;
    const rows = Math.min(16, Math.max(4, Math.round(f.h * 3)));
    for (let rI = 1; rI < rows; rI++) {
      const yy = tl[1] + hPx * rI / rows;
      cv.line(tl[0] + 1, yy, tr[0] - 1, yy, 0.9, rgb('#000000'), 0.08);
      const off = (rI % 2) * wPx / 8;
      for (let cI = 0; cI < 4; cI++) {
        const xx = tl[0] + off + cI * wPx / 4;
        if (xx < tr[0] - 2) cv.line(xx, yy - hPx / rows, xx, yy, 0.8,
          rgb('#000000'), 0.09);
      }
      n += 5;
    }
    const speck = Math.round((pro ? 46 : 28) * inten);
    for (let sI = 0; sI < speck; sI++) {
      dotPx(cv, tl[0] + rnd() * wPx, tl[1] + rnd() * hPx,
        0.8 + rnd() * 1.6, rnd() > 0.5 ? rgb('#ffffff') : rgb('#000000'),
        0.05 + rnd() * 0.07);
      n++;
    }
    // Ambient occlusion: deewar ke neeche andhera, upar halki roshni.
    cv.polygon([[bl[0], bl[1]], [br[0], br[1]],
      [br[0], br[1] - hPx * 0.22], [bl[0], bl[1] - hPx * 0.22]],
    rgb('#000000'), 0.2);
    cv.line(tl[0], tl[1], tr[0], tr[1], 2.2, rgb('#ffffff'),
      0.35 * MATERIALS.roofTile.specular + 0.12); // bevel highlight
    cv.line(tl[0], tl[1], bl[0], bl[1], 1.6, rgb('#ffffff'), 0.14);
    n += 3;
  }
  // Window glass: diagonal reflection streak (low roughness = tez chamak).
  for (const p of polys) {
    if (!p.win) continue;
    const s = Math.max(2, p.win[3] * 0.3);
    cv.line(p.win[0] - s * 0.4, p.win[1] + s * 0.55,
      p.win[0] + s * 0.15, p.win[1] - s * 0.6, Math.max(1, s * 0.22),
      rgb('#ffffff'), 0.24 * MATERIALS.glassWindow.specular);
    n++;
  }
  // Trees: leaf speckle texture + sun-side rim light.
  for (const tr2 of trees) {
    const top = project([tr2.x, tr2.topY, tr2.z - 0.7]);
    if (!top) continue;
    const R = Math.max(6, tr2.r * top[3]);
    const leaves = Math.round((pro ? 60 : 36) * inten);
    for (let lI = 0; lI < leaves; lI++) {
      const a = rnd() * Math.PI * 2; const d = Math.sqrt(rnd()) * R;
      const lx = top[0] + Math.cos(a) * d; const ly = top[1] + Math.sin(a) * d * 0.82;
      const lit = lx > top[0] ? 0.32 : 0.1; // suraj wali side zyada roshan
      dotPx(cv, lx, ly, 1 + rnd() * 2.2,
        shade(style.tree, 0.75 + rnd() * 0.8, style.fog, 0, 0), 0.5);
      if (rnd() < lit) dotPx(cv, lx, ly, 1.1, rgb(style.sun), 0.4);
      n++;
    }
    for (let rI = 0; rI < 12; rI++) { // rim light arc
      const a = -1.25 + rI / 11 * 1.5;
      dotPx(cv, top[0] + Math.cos(a) * R, top[1] + Math.sin(a) * R * 0.82,
        1.7, rgb(style.sun), 0.55);
      n++;
    }
  }
  // Ground procedural texture: mitti/ghaas ke hazaron chhote daane,
  // perspective ke hisab se neeche bade, upar chhote.
  const groundDots = Math.round((pro ? 1100 : 700) * inten);
  for (let gI = 0; gI < groundDots; gI++) {
    const gy = H * 0.53 + Math.pow(rnd(), 1.6) * H * 0.47;
    const persp = (gy - H * 0.53) / (H * 0.47);
    const gx = rnd() * W;
    const onPath = Math.abs(gx - W / 2) < 15 + persp * 54;
    dotPx(cv, gx, gy, 0.5 + persp * 1.7,
      shade(onPath ? style.path : (rnd() > 0.42 ? style.tree : style.ground),
        0.82 + rnd() * 0.42, style.fog, (1 - persp) * 0.4, 0),
      0.16 + persp * 0.22);
    n++;
  }
  // Foreground grass blades (camera ke paas, DOF se halke dhundhle).
  const blades = Math.round((pro ? 240 : 150) * inten);
  for (let bI = 0; bI < blades; bI++) {
    const bx = rnd() * W; const by = H * 0.945 + rnd() * H * 0.055;
    const bh = 6 + rnd() * 17; const sway = Math.sin(t * 2.2 + bx * 0.11) * 3;
    cv.line(bx, by, bx + sway + (rnd() - 0.5) * 7, by - bh, 1.7,
      shade(style.tree, 0.62 + rnd() * 0.5, style.fog, 0, 0), 0.85);
    n++;
  }
  // Wet path reflection: suraj ki chamak path par, animated glitter.
  cv.polygon([[W / 2 - 16, H * 0.55], [W / 2 + 16, H * 0.55],
    [W / 2 + 66, H], [W / 2 - 66, H]], rgb(style.sun),
  0.06 * MATERIALS.wetPath.specular + 0.02);
  n++;
  for (let sI = 0; sI < Math.round((pro ? 130 : 80) * inten); sI++) {
    const gy = H * 0.56 + Math.pow(rnd(), 1.4) * H * 0.44;
    const halfW = 14 + (gy - H * 0.53) / (H * 0.47) * 52;
    const tw = 0.3 + 0.7 * Math.abs(Math.sin(t * 5 + sI * 1.7));
    dotPx(cv, W / 2 + (rnd() - 0.5) * 2 * halfW, gy,
      0.8 + rnd() * 1.8, rgb('#fff7d6'), 0.4 * tw);
    n++;
  }
  // Character smooth shading: gol sir par radial light, skin
  // subsurface warm rim, baalon par specular, kapdon par fold lines.
  if (charInfo) {
    const head = project([0, 3.08 + charInfo.bob, charInfo.cz - 0.47]);
    const chest = project([0, 1.95 + charInfo.bob, charInfo.cz - 0.39]);
    if (head) {
      const s = head[3]; const hx = head[0]; const hy = head[1];
      for (let ring = 5; ring >= 1; ring--) {
        cv.ellipse(hx + s * 0.1, hy + s * 0.12, s * 0.5 * ring / 5,
          s * 0.52 * ring / 5, rgb('#8a4a2e'), 0.055);
        n++;
      }
      cv.ellipse(hx - s * 0.17, hy - s * 0.2, s * 0.26, s * 0.2,
        rgb('#ffffff'), 0.2 * MATERIALS.skin.specular + 0.08); n++;
      for (let rI = 0; rI < 14; rI++) { // subsurface rim (suraj side)
        const a = -1.15 + rI / 13 * 1.9;
        dotPx(cv, hx + Math.cos(a) * s * 0.5, hy + Math.sin(a) * s * 0.52,
          Math.max(1.2, s * 0.035), rgb('#ffb37a'),
          0.5 * MATERIALS.skin.subsurface);
        n++;
      }
      for (let hI = 0; hI < 10; hI++) { // hair specular streak
        const a = Math.PI * (1.08 + hI / 9 * 0.62);
        dotPx(cv, hx + Math.cos(a) * s * 0.44, hy - s * 0.34 + Math.sin(a) * s * 0.3,
          Math.max(1.1, s * 0.03), rgb('#cfe4ff'),
          0.55 * MATERIALS.hair.specular);
        n++;
      }
    }
    if (chest) {
      const s = chest[3]; const cx3 = chest[0]; const cy3 = chest[1];
      for (let fI = -2; fI <= 2; fI++) { // fabric folds
        cv.line(cx3 + fI * s * 0.24, cy3 - s * 0.72,
          cx3 + fI * s * 0.3 + Math.sin(t * 3 + fI) * 2, cy3 + s * 0.6,
          Math.max(1.2, s * 0.035), rgb('#000000'), 0.16);
        cv.line(cx3 + fI * s * 0.24 + s * 0.07, cy3 - s * 0.72,
          cx3 + fI * s * 0.3 + s * 0.07, cy3 + s * 0.6,
          Math.max(1, s * 0.025), rgb('#ffffff'), 0.07);
        n += 2;
      }
      cv.ellipse(cx3 - s * 0.3, cy3 - s * 0.55, s * 0.34, s * 0.16,
        rgb('#ffffff'), 0.12); n++; // shoulder light
    }
  }
  // Hero prop gloss + soft contact shadow (metal/plastic chamak).
  const variant = scene.variant || variantFor(scene.line || '');
  const side = variant.propSide === 'right' ? 1 : -1;
  const px = 180 + side * ((ctx.heroSideOffset) || 88);
  for (let sh = 4; sh >= 1; sh--) {
    cv.ellipse(px + 8, 408, 58 * sh / 4 + 14, 11 * sh / 4 + 3,
      rgb('#000000'), 0.09);
    n++;
  }
  cv.polygon([[px - 52, 392], [px - 8, 196], [px + 16, 196], [px - 24, 392]],
    rgb('#ffffff'), 0.045 * MATERIALS.metalProp.specular + 0.015);
  n++;
  // Foreground bokeh leaves (DOF): kone par bade dhundhle gole.
  const bokeh = [[18, 596, 34], [52, 628, 24], [338, 590, 38],
    [312, 630, 26], [24, 52, 20], [340, 44, 22]];
  for (const [bx, by, br] of bokeh) {
    cv.circle(bx, by, br, shade(style.tree, 0.8, style.fog, 0.1, 0), 0.1 * inten);
    cv.circle(bx, by, br * 0.62, shade(style.tree, 1.05, style.fog, 0, 0), 0.08 * inten);
    n += 2;
  }
  // Corner ambient occlusion.
  for (const [ax, ay] of [[0, H], [W, H], [0, 0], [W, 0]]) {
    cv.ellipse(ax, ay, 150, 105, rgb('#000000'), 0.13 * inten); n++;
  }
  return n;
}
/** Post: bloom (bright glow) + depth-of-field band blur + ACES
 * filmic tone mapping + saturation + grain + vignette. */
function realisticPost(cv, t, seed, pro, plan) {
  const { W, H, buf } = cv;
  // Bloom: bright pass ko chhota karke blur, phir wapas jodo.
  const bw = Math.max(2, W >> 2); const bh = Math.max(2, H >> 2);
  let glow = new Float32Array(bw * bh * 3);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    const i = ((y * 4) * W + x * 4) * 3; const o = (y * bw + x) * 3;
    const lum = (buf[i] + buf[i + 1] + buf[i + 2]) / 3;
    const k = lum > 165 ? (lum - 165) / 90 : 0;
    glow[o] = buf[i] * k; glow[o + 1] = buf[i + 1] * k; glow[o + 2] = buf[i + 2] * k;
  }
  for (let pass = 0; pass < 2; pass++) {
    const src = glow; glow = new Float32Array(src.length);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const o = (y * bw + x) * 3;
      for (let c = 0; c < 3; c++) {
        let sum = 0; let cnt = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx; const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= bw || yy >= bh) continue;
          sum += src[(yy * bw + xx) * 3 + c]; cnt++;
        }
        glow[o + c] = sum / cnt;
      }
    }
  }
  const bloomK = (plan && plan.bloom) ?? (pro ? 0.15 : 0.11);
  for (let y = 0; y < H; y++) {
    const gy = Math.min(bh - 1, y >> 2);
    for (let x = 0; x < W; x++) {
      const gx = Math.min(bw - 1, x >> 2);
      const i = (y * W + x) * 3; const o = (gy * bw + gx) * 3;
      buf[i] = Math.min(255, buf[i] + glow[o] * bloomK);
      buf[i + 1] = Math.min(255, buf[i + 1] + glow[o + 1] * bloomK);
      buf[i + 2] = Math.min(255, buf[i + 2] + glow[o + 2] * bloomK);
    }
  }
  // Depth of field: sabse paas (neeche) aur sabse door (upar) band
  // halka blur — camera focus beech me rehta hai.
  const srcBuf = Uint8Array.from(buf);
  const blurBand = (y0, y1) => {
    for (let y = y0; y < y1; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      for (let c = 0; c < 3; c++) {
        let sum = 0; let cnt = 0;
        for (let dy = -2; dy <= 2; dy += 2) for (let dx = -2; dx <= 2; dx += 2) {
          const xx = x + dx; const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
          sum += srcBuf[(yy * W + xx) * 3 + c]; cnt++;
        }
        buf[i + c] = sum / cnt;
      }
    }
  };
  blurBand(Math.floor(H * 0.9), H);
  blurBand(0, Math.floor(H * 0.055));
  // ACES filmic tone map (Blender Filmic jaisa) + saturation + grain.
  const cx = W / 2; const cy = H / 2; const maxD = Math.hypot(cx, cy);
  const frame = Math.floor(t * 12);
  const aces = (v) => {
    // Clean Director exposure: frame andhera nahi, subah jaisa.
    const x = Math.max(0, v - 5) / 248 * (plan ? 1.0 : 0.88);
    return Math.max(0, Math.min(255,
      255 * (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)));
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      let r = aces(buf[i]); let g = aces(buf[i + 1]); let b = aces(buf[i + 2]);
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const sat = (plan && plan.saturation) ?? 1.18;
      r = lum + (r - lum) * sat; g = lum + (g - lum) * sat;
      b = lum + (b - lum) * sat;
      const d = Math.hypot(x - cx, y - cy) / maxD;
      const vig = 1 - 0.3 * Math.max(0, d - 0.58) ** 2 * 2.2;
      let hsh = (x * 374761393 + y * 668265263 + frame * 2246822519
        + seed * 3266489917) | 0;
      hsh = Math.imul(hsh ^ (hsh >>> 13), 1274126177);
      const grain = (((hsh ^ (hsh >>> 16)) >>> 0) / 4294967295 - 0.5)
        * ((plan && plan.grain) ?? (pro ? 7 : 5.5));
      const lift = plan ? 6 : 0;
      buf[i] = Math.max(0, Math.min(255, r * vig + lift + grain));
      buf[i + 1] = Math.max(0, Math.min(255, g * vig + lift + grain));
      buf[i + 2] = Math.max(0, Math.min(255, b * vig + lift + grain));
    }
  }
}
function realisticStatus() {
  return { engine: 'god_ai_blender_style_realistic',
    inspiredBy: 'Blender/Cycles render features, original code',
    actualBlender: false, premiumDefault: true,
    normalOnRequest: "backgroundStyle='blender'",
    materials: Object.keys(MATERIALS),
    features: ['pbr_materials_roughness_metallic_specular',
      'smooth_shading', 'soft_shadows_penumbra', 'ambient_occlusion',
      'gi_bounce_light', 'procedural_textures_brick_ground_leaf_fabric',
      'reflective_wet_path_sun_glitter', 'volumetric_light_shafts',
      'subsurface_skin_glow', 'rim_light', 'depth_of_field_bokeh',
      'bloom', 'aces_filmic_tone_mapping', 'atmospheric_haze'],
    honestNote: 'Blender/Cycles-inspired realistic code render, not actual Blender and not camera-photoreal; free-server safe' };
}

function drawScene3d(cv, style, scene, t, seed, pro) {
  const W = cv.designW || 360; const H = cv.designH || 640; const dur = 4;
  cv.sky(style.sky[0], style.sky[1], style.sky[2]);
  const rnd = mulberry32(seed);
  const cam = cameraFor(scene.camera, t, dur);
  const F = 300 * Math.sqrt(H / 640); // focal height se bandha: landscape me character giant bhi nahi, cheenti bhi nahi
  const cosY = Math.cos(cam.yaw); const sinY = Math.sin(cam.yaw);
  const project = ([x, y, z]) => {
    let dx = x - cam.x; const dy = y - cam.y; let dz = z - cam.z;
    const rx = dx * cosY - dz * sinY; const rz = dx * sinY + dz * cosY;
    dx = rx; dz = rz;
    if (dz < 0.6) return null;
    const s = F / dz;
    return [W / 2 + dx * s, H * 0.52 - (dy + cam.pitch * dz) * s, dz, s];
  };
  const polys = [];
  const realistic = !!scene.realistic;
  // CLEAN DIRECTOR: har scene ka layer budget yahi se aata hai.
  const plan = director.directScene(scene, { pro });
  cv._director = plan;
  const facades = []; const treeTops = []; let charInfo = null;
  const quad = (pts, hex, normal) => {
    const pr = pts.map(project);
    if (pr.some((p) => !p)) return;
    const light = Math.max(0.32, Math.min(1.18,
      0.62 + 0.55 * (normal[0] * -0.45 + normal[1] * 0.8 + normal[2] * -0.35)));
    const depth = pr.reduce((a, p) => a + p[2], 0) / pr.length;
    polys.push({ pts: pr.map((p) => [p[0], p[1]]), depth,
      color: shade(hex, light * (1 - (scene.dark || 0)),
        style.fog, Math.max(0, (depth - 14) / 55), scene.warmth || 0) });
  };
  const box = (x, y, z, w, h, d, hex, roofHex) => {
    const x0 = x - w / 2; const x1 = x + w / 2; const y1 = y + h;
    const z0 = z - d / 2; const z1 = z + d / 2;
    quad([[x0, y, z0], [x1, y, z0], [x1, y1, z0], [x0, y1, z0]], hex, [0, 0, -1]);
    quad([[x1, y, z0], [x1, y, z1], [x1, y1, z1], [x1, y1, z0]], hex, [1, 0, 0]);
    quad([[x0, y, z1], [x0, y, z0], [x0, y1, z0], [x0, y1, z1]], hex, [-1, 0, 0]);
    if (roofHex) { // pyramid roof
      const apex = [x, y1 + h * 0.38, z];
      quad([[x0, y1, z0], [x1, y1, z0], apex], roofHex, [0, 0.6, -0.8]);
      quad([[x1, y1, z0], [x1, y1, z1], apex], roofHex, [0.8, 0.6, 0]);
      quad([[x0, y1, z1], [x0, y1, z0], apex], roofHex, [-0.8, 0.6, 0]);
    } else quad([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], hex, [0, 1, 0]);
  };
  const cone = (x, y, z, r, h, hex) => {
    const apex = [x, y + h, z]; const seg = 7;
    for (let i = 0; i < seg; i++) {
      const a1 = i / seg * Math.PI * 2; const a2 = (i + 1) / seg * Math.PI * 2;
      quad([[x + r * Math.cos(a1), y, z + r * Math.sin(a1)],
        [x + r * Math.cos(a2), y, z + r * Math.sin(a2)], apex], hex,
      [Math.cos((a1 + a2) / 2), 0.35, Math.sin((a1 + a2) / 2)]);
    }
  };
  // Sun / moon disc (screen space, behind world).
  const sunX = W * 0.72; const sunY = H * style.sunY;
  cv.circle(sunX, sunY, pro ? 40 : 34, rgb(style.sun), 0.16);
  cv.circle(sunX, sunY, 24, rgb(style.sun), 0.92);
  // DETAIL: layered glow, drifting shaded clouds, two mountain ranges
  // with snow caps behind the world (screen space, seamless drift).
  const D = detailProfile(pro, plan);
  let detailCount = 0;
  cv.circle(sunX, sunY, pro ? 62 : 52, rgb(style.sun), 0.035); detailCount++;
  const crnd = mulberry32(seed + 913);
  for (let i = 0; i < D.clouds; i++) {
    // Gole puffy badal (owner review 27 Dec: chapte ellipse disc
    // UFO jaise lagte the, har video me wahi dikhta tha). Ab 5 gole
    // hisse, upar aasmaan me hi, halke — kahani se dhyaan nahi hatate.
    const cw = (20 + crnd() * 16) * Math.sqrt(H / 640); const cy2 = 34 * (H / 640) + crnd() * H * 0.13;
    const cx2 = ((crnd() * (W + 200) + t * (4 + crnd() * 5)) % (W + 200)) - 100;
    const puff = [[-1.15, 0.18, 0.62], [-0.55, -0.22, 0.85],
      [0.05, -0.42, 1], [0.62, -0.18, 0.82], [1.12, 0.2, 0.58]];
    for (const [ox, oy, rr] of puff) {
      cv.circle(cx2 + ox * cw, cy2 + oy * cw, cw * rr,
        rgb('#ffffff'), 0.82);
    }
    cv.ellipse(cx2, cy2 + cw * 0.42, cw * 1.25, cw * 0.34,
      rgb('#ffffff'), 0.82); // neeche ka samtal hissa
    detailCount += puff.length + 1;
  }
  const horizonY = H * 0.52;
  const mScale = Math.sqrt(H / 640);
  for (const [base, amp0, kk, fogK] of [[horizonY - 58 * mScale, 74, 0.72, 0.55],
    [horizonY - 26 * mScale, 52, 0.88, 0.34]]) {
    const amp = amp0 * mScale;
    const mrnd = mulberry32(seed + Math.round(base));
    const peaks = [];
    for (let x = -30; x <= W + 30; x += 34) {
      peaks.push([x, base - mrnd() * amp]);
    }
    const mCol = shade(style.tree, kk, style.fog, fogK, scene.warmth || 0);
    cv.polygon([...peaks, [W + 30, horizonY + 30], [-30, horizonY + 30]], mCol, 0.62);
    detailCount++;
    for (const [px2, py2] of peaks) { // snow caps: sirf barf/pahad
      if (/snow|mountain/.test(style.id) && py2 < base - amp * 0.62) {
        cv.polygon([[px2 - 9, py2 + 13], [px2, py2], [px2 + 9, py2 + 13],
          [px2 + 4, py2 + 10], [px2, py2 + 15], [px2 - 4, py2 + 10]],
        rgb('#ffffff'), 0.85);
        detailCount++;
      }
    }
  }
  // Ground + centre path stretching to horizon.
  quad([[-60, 0, -10.5], [60, 0, -10.5], [60, 0, 90], [-60, 0, 90]], style.ground, [0, 1, 0]);
  quad([[-1.7, 0.02, -10.5], [1.7, 0.02, -10.5], [1.7, 0.02, 60], [-1.7, 0.02, 60]], style.path, [0, 1, 0]);
  // Field rows so the foreground ground is never one flat colour.
  for (let i = 3; i < 9; i++) { // foreground saaf: bade hare triangle band
    const z0 = -9 + i * 6;
    quad([[-60, 0.01, z0], [-1.7, 0.01, z0], [-1.7, 0.01, z0 + 2.4], [-60, 0.01, z0 + 2.4]], style.tree, [0, 1, 0]);
    quad([[1.7, 0.01, z0 + 2.4], [60, 0.01, z0 + 2.4], [60, 0.01, z0 + 4.8], [1.7, 0.01, z0 + 4.8]], style.tree, [0, 1, 0]);
  }
  // World rows: houses/temple blocks + trees + lamps, both sides.
  const items = [];
  for (let i = 0; i < 18; i++) items.push([rnd(), rnd(), rnd(), rnd()]);
  const shadowAt = (x, z, rx, rz) => { // soft ground shadow
    const p = project([x, 0.03, z]);
    if (p) polys.push({ pts: null, depth: p[2] + 0.02, shadow: p,
      rx: rx * p[3], ry: Math.max(2, rz * p[3] * 0.32) });
  };
  items.forEach(([r1, r2, r3, r4], i) => {
    const side = i % 2 ? 1 : -1;
    const z = 2 + Math.floor(i / 2) * 4.6 + r1 * 2;
    const x = side * (3.9 + r2 * 3.8) * (W > H ? 1.55 : 1); // landscape me world chauda
    if (r3 < 0.52) {
      const h = 2.2 + r4 * 3.4; const bw = 2.4 + r2 * 1.6;
      shadowAt(x + 0.5, z + 0.4, bw * 0.72, 1.6); detailCount++;
      box(x, 0, z, bw, h, 2.4, style.build[i % 3],
        r4 > 0.35 ? style.roof : null);
      // DETAIL: window grid (lit + dark), door, awning, signboard,
      // wall bands — drawn on the path-facing front face.
      const faceZ = z - 1.21;
      if (realistic) facades.push({ x, bw, h, faceZ });
      const cols = pro ? 3 : 2; const rows = Math.max(2, Math.round(h / 1.15));
      for (let cxI = 0; cxI < cols; cxI++) {
        for (let ry = 0; ry < rows; ry++) {
          const wx = x - bw / 2 + bw * (cxI + 0.5) / cols;
          const wy = 0.75 + ry * (h - 1.1) / Math.max(1, rows - 0.4);
          if (wy > h - 0.45) continue;
          const wp = project([wx, wy, faceZ]);
          if (wp) {
            const lit = ((i * 7 + cxI * 3 + ry * 5) % 3) === 0;
            polys.push({ pts: null, depth: wp[2] - 0.05, win: wp,
              color: rgb(lit ? '#ffd76a' : '#2e3a4a') });
            detailCount++;
          }
        }
      }
      const doorP = project([x, 0.55, faceZ]);
      if (doorP) { polys.push({ pts: null, depth: doorP[2] - 0.06,
        door: doorP }); detailCount++; }
      const awnP = project([x, 1.28, faceZ - 0.25]);
      if (awnP) { polys.push({ pts: null, depth: awnP[2] - 0.06,
        awning: awnP, awnW: bw * awnP[3] * 0.8,
        color: shade(style.roof, 1.05, style.fog, 0, 0) }); detailCount++; }
      if (i % 3 === 0) { // chimney + drifting smoke puffs
        box(x + bw * 0.28, h + 0.5, z, 0.34, 0.9, 0.34, '#8a6a55', null);
        for (let sI = 0; sI < 3; sI++) {
          const sp = project([x + bw * 0.28 + Math.sin(t * 1.4 + sI * 2) * 0.22,
            h + 1.25 + sI * 0.55 + (t * 0.35 + sI * 0.33) % 0.6, z]);
          if (sp) { polys.push({ pts: null, depth: sp[2] - 0.04,
            smoke: sp, smokeR: (0.16 + sI * 0.1) * sp[3] }); detailCount++; }
        }
      }
    } else {
      shadowAt(x + 0.4, z + 0.3, 1.25, 1.1); detailCount++;
      box(x, 0, z, 0.32, 1.1, 0.32, '#5e4632', null); // trunk
      cone(x, 0.9, z, 1.15 + r2 * 0.7, 2.6 + r4 * 1.8, style.tree);
      cone(x, 2.1, z, 0.8 + r2 * 0.5, 2.0 + r4, style.tree);
      // DETAIL: layered foliage blobs (3 shades) + fruit dots.
      const frnd = mulberry32(seed + i * 37);
      const topY = 2.2 + r4 * 1.4;
      if (realistic) treeTops.push({ x, topY, z, r: 1.05 + r2 * 0.55 });
      for (let b = 0; b < (pro ? 5 : 4); b++) {
        const bx = x + (frnd() - 0.5) * 1.9;
        const by = topY + (frnd() - 0.35) * 1.7;
        const bp = project([bx, by, z - 0.5 - frnd() * 0.6]);
        if (bp) {
          polys.push({ pts: null, depth: bp[2] - 0.05, blob: bp,
            blobR: (0.34 + frnd() * 0.34) * bp[3],
            color: shade(style.tree, 0.78 + frnd() * 0.55, style.fog, 0,
              scene.warmth || 0) });
          detailCount++;
        }
      }
      for (let fI = 0; fI < (pro ? 3 : 2); fI++) {
        const fp = project([x + (frnd() - 0.5) * 1.8,
          topY + (frnd() - 0.4) * 1.5, z - 1.05]);
        if (fp) { polys.push({ pts: null, depth: fp[2] - 0.07,
          fruit: fp }); detailCount++; }
      }
    }
    // Lamp sirf raat/shaam me — din ki kahani me jalta diya jaisa
    // lamp har scene me aa raha tha (owner review 27 Dec).
    const lampTime = (scene.world && ['night', 'dusk'].includes(scene.world.timeOfDay))
      || scene.setting === 'temple' || scene.setting === 'night';
    if (lampTime && i % 4 === 0) { // lamp post near path + light pool
      const lx = side * 2.3; const lz = z;
      box(lx, 0, lz, 0.14, 2.5, 0.14, '#2e2a33', null);
      const pool = project([lx, 0.04, lz]);
      if (pool) { polys.push({ pts: null, depth: pool[2] + 0.01,
        pool, poolR: 1.15 * pool[3] }); detailCount++; }
      const lp = project([lx, 2.65, lz]);
      if (lp) polys.push({ pts: null, depth: lp[2] - 0.05, lamp: lp,
        color: rgb('#ffe29a') });
    }
  });
  // DETAIL: fence posts + rails along both sides of the path.
  for (let fI = 0; fI < D.fencePosts; fI++) {
    const fz = 0.5 + fI * 2.6;
    for (const side of [-1, 1]) {
      box(side * 2.05, 0, fz, 0.11, 0.85, 0.11, '#7d5a3b', null);
      detailCount++;
    }
  }
  // DETAIL: bushes, rocks, grass tufts, flowers, path stones.
  const grnd = mulberry32(seed + 4242);
  const groundDot = (kind, x, z, size, color) => {
    const p = project([x, 0.05, z]);
    if (p && p[0] > -30 && p[0] < W + 30 && p[1] < H + 20) {
      polys.push({ pts: null, depth: p[2] - 0.03, [kind]: p,
        dotR: Math.min(15, Math.max(1.2, size * p[3])), color });
      detailCount++;
    }
  };
  for (let i = 0; i < D.bushes; i++) {
    const side = grnd() > 0.5 ? 1 : -1;
    groundDot('bush', side * (2.5 + grnd() * 5.5), -2 + grnd() * 34,
      0.34 + grnd() * 0.3,
      shade(style.tree, 0.85 + grnd() * 0.4, style.fog, 0, 0));
  }
  for (let i = 0; i < D.rocks; i++) {
    const side = grnd() > 0.5 ? 1 : -1;
    groundDot('rock', side * (2.1 + grnd() * 6), -2 + grnd() * 30,
      0.16 + grnd() * 0.22, shade('#8a8f98', 0.8 + grnd() * 0.45, style.fog, 0, 0));
  }
  for (let i = 0; i < D.grass; i++) {
    const side = grnd() > 0.5 ? 1 : -1;
    groundDot('grass', side * (1.85 + grnd() * 7.5), -8 + grnd() * 36,
      0.13 + grnd() * 0.16,
      shade(style.tree, 0.95 + grnd() * 0.6, style.fog, 0, 0));
  }
  const flowerCols = ['#ff8fab', '#ffd166', '#ffffff', '#c77dff', '#ff6b6b'];
  for (let i = 0; i < D.flowers; i++) {
    const side = grnd() > 0.5 ? 1 : -1;
    groundDot('flower', side * (1.9 + grnd() * 6.5), -6 + grnd() * 30,
      0.07 + grnd() * 0.06, rgb(flowerCols[i % flowerCols.length]));
  }
  for (let i = 0; i < D.stones; i++) {
    groundDot('stone', (grnd() - 0.5) * 3.1, -8 + grnd() * 40,
      0.12 + grnd() * 0.18, shade(style.path, 0.72 + grnd() * 0.5, style.fog, 0, 0));
  }
  // Distant hills; mandir silhouette sirf bhakti scene me, warna
  // saada ghar — har kahani ke peeche mandir nahi (owner review).
  cone(-16, 0, 52, 15, 11, style.tree);
  cone(17, 0, 58, 17, 13, style.tree);
  box(0, 0, 46, 7, 6, 7, style.build[0], style.roof);
  if (scene.setting === 'temple' || scene.prop === 'temple') {
    cone(0, 8.2, 46, 2.2, 5, style.roof);
  } else {
    box(0, 6, 46, 8.4, 0.5, 8.4, style.roof, null);
  }
  // Character walking on the path (low-poly: body, head, swinging arms).
  const walk = Math.sin(t * Math.PI * 2 / dur * 2);
  const cz = -3.1 + Math.sin(t * Math.PI * 2 / dur) * 0.45;
  const bob = Math.abs(Math.sin(t * Math.PI * 2 / dur * 2)) * 0.09;
  // Character hero prop ke opposite side — dono ek dusre ko dhake nahi.
  const heroSide = scene.variant && scene.variant.propSide === 'right' ? 1 : -1;
  const charX = plan.showHero ? -heroSide * 1.25 : 0;
  const isGirl = scene.world && (scene.world.characters || []).includes('girl');
  const isTenali = scene.character === 'tenali'
    || (scene.world && (scene.world.characters || []).includes('tenali'));
  shadowAt(charX + 0.25, cz + 0.25, 1.05, 0.8); detailCount++;
  charInfo = { cz, bob, walk, charX, character: isTenali ? 'tenali' : null };
  if (isTenali) {
    // TENALI RAMA: safed dhoti + cream kurta + kesariya pagdi.
    // Generic coat/pant/belt/pocket bilkul nahi — pehchan yahi hai.
    box(charX - 0.3, bob, cz + walk * 0.3, 0.42, 1.15, 0.42, '#f7f0dc', null); // dhoti pair
    box(charX + 0.3, bob, cz - walk * 0.3, 0.42, 1.15, 0.42, '#efe3c2', null);
    box(charX, 0.92 + bob, cz, 1.18, 0.42, 0.72, '#fbf6e7', null); // dhoti kamar band
    box(charX - 0.3, bob, cz + walk * 0.3 - 0.12, 0.44, 0.16, 0.62, '#8a5a33', null); // chappal
    box(charX + 0.3, bob, cz - walk * 0.3 - 0.12, 0.44, 0.16, 0.62, '#8a5a33', null);
    box(charX, 1.3 + bob, cz, 1.24, 1.32, 0.72, '#fff3d6', null); // kurta
    box(charX - 0.9, 1.72 + bob, cz - walk * 0.4, 0.36, 0.72, 0.36, '#fff3d6', null); // kurta baanh
    box(charX + 0.9, 1.72 + bob, cz + walk * 0.4, 0.36, 0.72, 0.36, '#fff3d6', null);
    box(charX - 0.9, 1.18 + bob, cz - walk * 0.4, 0.32, 0.6, 0.32, '#e8a86e', null); // haath
    box(charX + 0.9, 1.18 + bob, cz + walk * 0.4, 0.32, 0.6, 0.32, '#e8a86e', null);
  } else {
    box(charX - 0.3, bob, cz + walk * 0.3, 0.4, 1.15, 0.4, '#2e3a6e', null); // legs
    box(charX + 0.3, bob, cz - walk * 0.3, 0.4, 1.15, 0.4, '#2e3a6e', null);
    box(charX - 0.3, bob, cz + walk * 0.3 - 0.12, 0.44, 0.22, 0.62, '#1d1d2e', null); // shoes
    box(charX + 0.3, bob, cz - walk * 0.3 - 0.12, 0.44, 0.22, 0.62, '#1d1d2e', null);
    box(charX, 1.15 + bob, cz, 1.3, 1.45, 0.75, (scene.variant && scene.variant.outfit) || '#e63946', null); // body
    box(charX - 0.92, 1.3 + bob, cz - walk * 0.4, 0.35, 1.15, 0.35, '#f2b880', null); // arms
    box(charX + 0.92, 1.3 + bob, cz + walk * 0.4, 0.35, 1.15, 0.35, '#f2b880', null);
  }
  box(charX, 2.65 + bob, cz, 0.98, 0.98, 0.92, isTenali ? '#e8a86e' : '#f2b880', null); // head
  if (isTenali) {
    // Pagdi: kesariya lapet + sunehri kinari + upar ganth + ratna.
    box(charX, 3.42 + bob, cz, 1.22, 0.42, 1.08, '#e8590c', null);
    box(charX, 3.8 + bob, cz, 1.02, 0.34, 0.94, '#f76707', null);
    box(charX + 0.28, 4.08 + bob, cz, 0.52, 0.34, 0.6, '#d9480f', null);
    box(charX, 3.38 + bob, cz - 0.02, 1.26, 0.12, 1.12, '#ffd43b', null);
  } else if (!isGirl) cone(charX, 3.58 + bob, cz, 0.75, 0.65, '#1d1d2e'); // hair cap
  // Ladki character: lambe baal + dress — kahani ladki ki ho toh
  // character bhi ladki dikhe, har baar wahi ladka nahi.
  if (isGirl) {
    box(charX, 3.45 + bob, cz + 0.08, 1.05, 0.42, 0.95, '#1d1d2e', null); // baal upar
    box(charX - 0.58, 2.1 + bob, cz + 0.1, 0.3, 1.7, 0.5, '#1d1d2e', null);
    box(charX + 0.58, 2.1 + bob, cz + 0.1, 0.3, 1.7, 0.5, '#1d1d2e', null);
    cone(charX, 0.75 + bob, cz, 0.95, 1.25,
      (scene.variant && scene.variant.outfit) || '#e63946');
  }
  // DETAIL: face (eyes, brows, nose, smile, cheeks), collar, pocket,
  // buttons, belt, flowing scarf — screen-space on the front face.
  const faceP = project([charX, 3.08 + bob, cz - 0.47]);
  if (faceP) {
    polys.push({ pts: null, depth: faceP[2] - 0.08, face: faceP,
      faceS: faceP[3], tenali: isTenali });
    detailCount += 9;
  }
  const chestP = project([charX, 1.95 + bob, cz - 0.39]);
  if (chestP) {
    polys.push({ pts: null, depth: chestP[2] - 0.08, chest: chestP,
      chestS: chestP[3], tenali: isTenali });
    detailCount += 6;
  }
  if (!isTenali) {
    const scarfWave = Math.sin(t * Math.PI * 2 / dur * 2) * 0.16;
    quad([[charX + 0.3, 2.62 + bob, cz + 0.3], [charX + 1.25 + scarfWave, 2.35 + bob, cz + 0.85],
      [charX + 1.35 + scarfWave, 1.95 + bob, cz + 0.9], [charX + 0.35, 2.25 + bob, cz + 0.35]],
    (scene.variant && scene.variant.accent) || '#ffd166', [0, 0.4, -0.9]);
    detailCount++;
  }
  // Painter's algorithm: far first.
  polys.sort((a, b) => b.depth - a.depth);
  for (const p of polys) {
    if (p.pts) cv.polygon(p.pts, p.color);
    else if (p.shadow) {
      if (realistic) { // soft shadow penumbra: 4 halki paratein
        for (let sh = 4; sh >= 1; sh--) {
          cv.ellipse(p.shadow[0] + p.rx * 0.12, p.shadow[1],
            p.rx * (0.55 + sh * 0.22), p.ry * (0.55 + sh * 0.22),
            rgb('#000000'), 0.085);
        }
      } else cv.ellipse(p.shadow[0], p.shadow[1], p.rx, p.ry, rgb('#000000'), 0.26);
    }
    else if (p.pool) cv.ellipse(p.pool[0], p.pool[1], p.poolR, p.poolR * 0.3, rgb('#ffe29a'), 0.2);
    else if (p.win) { const s = Math.max(2, p.win[3] * 0.3); cv.rect(p.win[0] - s / 2 - 1, p.win[1] - s * 0.65 - 1, s + 2, s * 1.3 + 2, rgb('#3a2e26'), 0.9); cv.rect(p.win[0] - s / 2, p.win[1] - s * 0.65, s, s * 1.3, p.color, 0.94); cv.line(p.win[0], p.win[1] - s * 0.65, p.win[0], p.win[1] + s * 0.65, 1.2, rgb('#3a2e26'), 0.75); }
    else if (p.door) { const s = Math.max(3, p.door[3] * 0.42); cv.rect(p.door[0] - s / 2, p.door[1] - s * 1.15, s, s * 2.3, rgb('#5e3a26'), 0.96); cv.circle(p.door[0] + s * 0.3, p.door[1], Math.max(1.2, s * 0.09), rgb('#ffd76a')); }
    else if (p.awning) { const w2 = Math.max(6, p.awnW); const h2 = Math.max(2.5, p.awning[3] * 0.2); for (let sI = 0; sI < 6; sI++) cv.rect(p.awning[0] - w2 / 2 + sI * w2 / 6, p.awning[1], w2 / 6, h2, sI % 2 ? rgb('#ffffff') : p.color, 0.95); }
    else if (p.smoke) cv.circle(p.smoke[0], p.smoke[1], Math.max(2, p.smokeR), rgb('#e8e4de'), 0.32);
    else if (p.blob) { cv.circle(p.blob[0], p.blob[1], Math.max(2, p.blobR), p.color, 0.96); cv.circle(p.blob[0] - p.blobR * 0.3, p.blob[1] - p.blobR * 0.35, Math.max(1.2, p.blobR * 0.45), shade('#ffffff', 0.35, '#ffffff', 0, 0), 0.18); }
    else if (p.fruit) cv.circle(p.fruit[0], p.fruit[1], Math.max(1.4, p.fruit[3] * 0.07), rgb('#ff8c42'), 0.95);
    else if (p.bush) { cv.ellipse(p.bush[0], p.bush[1] - p.dotR * 0.55, p.dotR, p.dotR * 0.72, p.color, 0.97); cv.ellipse(p.bush[0] - p.dotR * 0.35, p.bush[1] - p.dotR * 0.85, p.dotR * 0.55, p.dotR * 0.4, p.color, 0.9); }
    else if (p.rock) cv.ellipse(p.rock[0], p.rock[1] - p.dotR * 0.3, p.dotR, p.dotR * 0.62, p.color, 0.97);
    else if (p.grass) { const g = p.dotR; cv.polygon([[p.grass[0] - g * 0.5, p.grass[1]], [p.grass[0] - g * 0.12, p.grass[1] - g * 1.7], [p.grass[0] + g * 0.12, p.grass[1]]], p.color, 0.95); cv.polygon([[p.grass[0], p.grass[1]], [p.grass[0] + g * 0.4, p.grass[1] - g * 1.45], [p.grass[0] + g * 0.55, p.grass[1]]], p.color, 0.9); }
    else if (p.flower) { cv.circle(p.flower[0], p.flower[1] - p.dotR * 1.6, Math.max(1.3, p.dotR), p.color, 0.96); cv.circle(p.flower[0], p.flower[1] - p.dotR * 1.6, Math.max(0.8, p.dotR * 0.42), rgb('#fff3b0')); }
    else if (p.stone) cv.ellipse(p.stone[0], p.stone[1], p.dotR, p.dotR * 0.42, p.color, 0.9);
    else if (p.face) {
      const s = p.faceS; const fx = p.face[0]; const fy = p.face[1];
      const eye = Math.max(1.6, s * 0.055);
      cv.circle(fx - s * 0.19, fy - s * 0.05, eye, rgb('#1d1d2e'));
      cv.circle(fx + s * 0.19, fy - s * 0.05, eye, rgb('#1d1d2e'));
      cv.circle(fx - s * 0.19 + eye * 0.35, fy - s * 0.05 - eye * 0.35, eye * 0.38, rgb('#ffffff'));
      cv.circle(fx + s * 0.19 + eye * 0.35, fy - s * 0.05 - eye * 0.35, eye * 0.38, rgb('#ffffff'));
      cv.line(fx - s * 0.27, fy - s * 0.17, fx - s * 0.11, fy - s * 0.19, Math.max(1.4, s * 0.03), rgb('#1d1d2e'));
      cv.line(fx + s * 0.11, fy - s * 0.19, fx + s * 0.27, fy - s * 0.17, Math.max(1.4, s * 0.03), rgb('#1d1d2e'));
      cv.line(fx, fy + s * 0.02, fx - s * 0.03, fy + s * 0.13, Math.max(1.2, s * 0.025), rgb('#c97d4e'));
      for (let i = 0; i <= 8; i++) { const a = Math.PI * (0.18 + 0.64 * i / 8); cv.circle(fx + s * 0.17 * Math.cos(a), fy + s * 0.16 + s * 0.11 * Math.sin(a), Math.max(1.3, s * 0.028), rgb('#8a3a2e')); }
      cv.circle(fx - s * 0.33, fy + s * 0.14, s * 0.09, rgb('#ff9d76'), 0.55);
      cv.circle(fx + s * 0.33, fy + s * 0.14, s * 0.09, rgb('#ff9d76'), 0.55);
      if (p.tenali) { // tilak + moonchh + pagdi ratna
        cv.line(fx, fy - s * 0.34, fx, fy - s * 0.16, Math.max(2, s * 0.07), rgb('#ffffff'));
        cv.line(fx, fy - s * 0.34, fx, fy - s * 0.2, Math.max(1.2, s * 0.03), rgb('#e8590c'));
        for (const sd of [-1, 1]) {
          cv.line(fx, fy + s * 0.24, fx + sd * s * 0.3, fy + s * 0.3,
            Math.max(2.2, s * 0.075), rgb('#2a2118'));
          cv.line(fx + sd * s * 0.3, fy + s * 0.3, fx + sd * s * 0.38, fy + s * 0.22,
            Math.max(1.8, s * 0.06), rgb('#2a2118'));
        }
        cv.circle(fx, fy - s * 0.52, Math.max(2.4, s * 0.085), rgb('#ffd43b'));
        cv.circle(fx, fy - s * 0.52, Math.max(1.3, s * 0.045), rgb('#c2255c'));
      }
    } else if (p.chest && p.tenali) {
      const s = p.chestS; const cx3 = p.chest[0]; const cy3 = p.chest[1];
      // Angavastram: kandhe se tirchha kesariya-sunehra sash.
      cv.polygon([[cx3 - s * 0.58, cy3 - s * 0.72], [cx3 - s * 0.18, cy3 - s * 0.78],
        [cx3 + s * 0.62, cy3 + s * 0.58], [cx3 + s * 0.24, cy3 + s * 0.72]],
      rgb('#e8590c'), 0.96);
      cv.polygon([[cx3 - s * 0.34, cy3 - s * 0.76], [cx3 - s * 0.24, cy3 - s * 0.77],
        [cx3 + s * 0.52, cy3 + s * 0.62], [cx3 + s * 0.42, cy3 + s * 0.66]],
      rgb('#ffd43b'), 0.95);
      cv.line(cx3 - s * 0.62, cy3 + s * 0.66, cx3 + s * 0.62, cy3 + s * 0.66,
        Math.max(2, s * 0.07), rgb('#d9480f')); // dhoti kinari
    } else if (p.chest) {
      const s = p.chestS; const cx3 = p.chest[0]; const cy3 = p.chest[1];
      cv.polygon([[cx3 - s * 0.3, cy3 - s * 0.62], [cx3, cy3 - s * 0.28], [cx3 + s * 0.3, cy3 - s * 0.62], [cx3 + s * 0.42, cy3 - s * 0.78], [cx3 - s * 0.42, cy3 - s * 0.72]], rgb('#ffffff'), 0.95); // collar
      for (let b = 0; b < 3; b++) cv.circle(cx3, cy3 - s * 0.1 + b * s * 0.3, Math.max(1.4, s * 0.045), rgb('#ffffff'));
      cv.rect(cx3 + s * 0.24, cy3 - s * 0.22, s * 0.3, s * 0.34, rgb('#c1272d'), 0.95); // pocket
      cv.rect(cx3 - s * 0.64, cy3 + s * 0.62, s * 1.28, s * 0.16, rgb('#1d1d2e'), 0.95); // belt
      cv.rect(cx3 - s * 0.11, cy3 + s * 0.62, s * 0.22, s * 0.16, rgb('#ffd76a')); // buckle
    } else if (p.lamp) { const s = Math.max(2.5, p.lamp[3] * 0.16); cv.circle(p.lamp[0], p.lamp[1], s * 2.4, p.color, 0.3); cv.circle(p.lamp[0], p.lamp[1], s, p.color, 0.95); }
  }
  let realisticCount = 0;
  if (realistic) {
    realisticCount = realisticScenePass(cv, { style, scene, t, seed,
      pro, project, facades, trees: treeTops, charInfo, polys,
      sunX, sunY, intensity: plan.realisticIntensity,
      heroSideOffset: plan.heroSideOffset });
    detailCount += realisticCount;
  }
  // WORLD background: place, elements, crowd, day-night.
  let worldCount = 0;
  if (scene.world) {
    worldCount += world.drawWorldBackground(cv, scene.world,
      { t, seed, pro, clean: true, crowd: plan.crowd,
        placeOverlay: plan.placeOverlay, elements: plan.elements });
  }
  // SCRIPT-MATCH hero prop: script ki cheez saaf dikhti hai,
  // director scale par — aadhi screen kha kar nahi.
  if (plan.showHero) {
    detailCount += drawHeroProp(cv, scene, t, seed, pro, plan) * 24;
  }
  // WORLD foreground: cast, animals, vehicles, format overlay,
  // main character lip-sync/face/hands/hair/clothes movement.
  if (scene.world) {
    worldCount += world.drawWorldForeground(cv, scene.world,
      { t, seed, pro, clean: true, castLimit: plan.castLimit,
        animalLimit: plan.animalLimit,
        vehicleLimit: plan.vehicleLimit });
    worldCount += world.drawMainCharacterLife(cv, scene.world,
      { project, charInfo, t });
    detailCount += worldCount;
  }
  cv._worldElements = worldCount;
  // Weather / atmosphere particles (screen space, periodic = seamless).
  const prnd = mulberry32(seed + 77);
  const partCount = Math.max(16,
    Math.round((pro ? 90 : 60) * plan.particleScale));
  const parts = Array.from({ length: partCount }, () =>
    [prnd() * W, prnd() * H, 0.5 + prnd(), prnd() * 6.28]);
  const w = scene.weather;
  for (const [px, py, sp, ph] of parts) {
    if (w === 'rain') {
      const y = ((py + t * 520 * sp) % (H + 40)) - 20;
      cv.line(px + y * 0.06, y, px + y * 0.06 - 3, y + 15, 1.6, rgb('#cfe4f7'), 0.55);
    } else if (w === 'snow') {
      const y = ((py + t * 55 * sp) % (H + 20)) - 10;
      cv.circle(px + Math.sin(t * 2 + ph) * 9, y, 2.4 * sp, rgb('#ffffff'), 0.9);
    } else if (w === 'petals') {
      const y = ((py + t * 42 * sp) % (H + 20)) - 10;
      cv.ellipse(px + Math.sin(t * 1.7 + ph) * 16, y, 5 * sp, 3 * sp, rgb('#ffb3c9'), 0.5);
    } else if (w === 'stars' || w === 'sparkles') {
      const tw = 0.35 + 0.65 * Math.abs(Math.sin(t * 2.4 + ph));
      if (py < H * 0.62) cv.circle(px, py * 0.9, 1.7 * sp, rgb('#fff7d6'), tw);
    } else if (w === 'fireflies') {
      cv.circle(px + Math.sin(t * 1.3 + ph) * 22,
        H * 0.45 + (py % (H * 0.45)) + Math.cos(t * 1.7 + ph) * 12,
        2.6, rgb('#e8ffb0'), 0.35 + 0.6 * Math.abs(Math.sin(t * 3 + ph)));
    } else if (w === 'birds') {
      if (py < H * 0.3) {
        const bx = ((px + t * 34 * sp) % (W + 60)) - 30;
        const flap = Math.sin(t * 9 + ph) * 4;
        cv.line(bx - 8, py - flap, bx, py, 2, rgb('#22303e'), 0.8);
        cv.line(bx, py, bx + 8, py - flap, 2, rgb('#22303e'), 0.8);
      }
    } else if (w === 'mist' || w === 'dust') {
      const x = ((px + t * 26 * sp) % (W + 160)) - 80;
      cv.ellipse(x, H * 0.55 + (py % (H * 0.35)), 70 * sp, 13,
        rgb(w === 'mist' ? '#ffffff' : '#f2d8a0'), 0.13);
    }
  }
  // Golden rays sirf virtual graphics se — duplicate layer band.
  // VIRTUAL GRAPHICS (owner: "jitna jada milay utna aatsha"): god
  // rays, lens flare, bokeh, light leak, bloom, dust, sparkles,
  // haze, depth fog, reflection sheen — sab free code layers.
  const vgCount = vgraphics.drawVirtualGraphics(cv, {
    t, seed, pro, sunX, sunY, sunColour: style.sun,
    fogColour: style.fog, dark: scene.dark || 0,
    intensity: plan.vgIntensity });
  detailCount += vgCount;
  cv._vgraphicsElements = vgCount;
  cv._realisticElements = realisticCount;
  if (realistic) realisticPost(cv, t, seed, pro, plan);
  else filmFinish(cv, t, seed, pro);
  cv._detailCount = detailCount;
  cv._detailLevel = D.level;
  return cv;
}

/** Generate one PNG-sequence scene per adapted script chunk.
 * Returns scenes in the same shape render.js already encodes. */
async function generateStyle3dScenes({ dir, id, plan, seed = 1, pro = false, landscape = false } = {}) {
  const outDir = path.join(dir, `style3d-${id}`);
  fs.mkdirSync(outDir, { recursive: true });
  const fps = pro ? 12 : 10; const dur = 4; const frames = fps * dur;
  const scenes = [];
  for (let si = 0; si < plan.scenes.length; si++) {
    const sceneDir = path.join(outDir, `s${si}`);
    fs.mkdirSync(sceneDir, { recursive: true });
    let detailCount = 0; let vgElements = 0; let realisticElements = 0;
    let worldElements = 0;
    // REMAKE LOOP (training): 3 seed attempt, frame score
    // (clutter/saturation/brightness) se sabse saaf chuno.
    // Aatsha na bane toh fir banao — best hi rakho.
    const attempts = [];
    for (let a = 0; a < 3; a++) {
      const trial = new Canvas(1, landscape ? 640 : 360, landscape ? 360 : 640);
      drawScene3d(trial, plan.style, plan.scenes[si], 1.3,
        seed + si * 131 + a * 7919, pro);
      attempts.push({ cv: trial, seedOffset: a * 7919 });
      await new Promise((r) => setImmediate(r));
    }
    const best = director.pickBestFrame(attempts);
    const sceneSeed = seed + si * 131 + best.seedOffset;
    const frameScore = best.frameScore;
    const directorPlan = best.cv._director || null;
    attempts.length = 0; // trial canvas RAM se chhodo, best ka kaam ho gaya
    for (let i = 0; i < frames; i++) {
      const cv = new Canvas(pro ? 1.5 : 1, landscape ? 640 : 360, landscape ? 360 : 640);
      drawScene3d(cv, plan.style, plan.scenes[si], i / fps, sceneSeed, pro);
      detailCount = cv._detailCount || 0;
      vgElements = cv._vgraphicsElements || 0;
      realisticElements = cv._realisticElements || 0;
      worldElements = cv._worldElements || 0;
      await fs.promises.writeFile(
        path.join(sceneDir, `f-${String(i).padStart(3, '0')}.png`), encodePng(cv));
      if (i % 2 === 1) await new Promise((r) => setImmediate(r)); // health-safe
    }
    scenes.push({
      cartoon: { dir: sceneDir, pattern: path.join(sceneDir, 'f-%03d.png'),
        frames, fps, seconds: dur, pro: !!pro,
        width: landscape ? (pro ? 960 : 640) : (pro ? 540 : 360),
        height: landscape ? (pro ? 540 : 360) : (pro ? 960 : 640),
        landscape: !!landscape, theme: plan.style.id, style3d: true,
        style: plan.style.id, styleLabel: plan.style.label,
        mood: plan.scenes[si].mood, camera: plan.scenes[si].camera,
        shotIndex: plan.scenes[si].shotIndex ?? si,
        shotScale: plan.scenes[si].shotScale || 1,
        shotFocusY: plan.scenes[si].shotFocusY || 0.6,
        weather: plan.scenes[si].weather, beat: `scene_${si + 1}`,
        setting: plan.scenes[si].setting || null,
        prop: plan.scenes[si].prop || null,
        props: plan.scenes[si].props || [],
        action: plan.scenes[si].action || null,
        scriptMatched: !!plan.scenes[si].matched,
        lineStart: plan.scenes[si].lineStart ?? null,
        lineEnd: plan.scenes[si].lineEnd ?? null,
        detailLevel: pro ? 'ultra_clean' : 'high_clean',
        detailElements: detailCount,
        director: directorPlan, frameScore,
        remakeAttempts: attempts.length,
        virtualGraphics: pro ? 'max' : 'high',
        virtualGraphicsElements: vgElements,
        realistic: !!plan.scenes[si].realistic,
        realisticEngine: plan.scenes[si].realistic
          ? 'god_ai_blender_style_realistic' : null,
        realisticElements,
        world: plan.scenes[si].world || null,
        character: plan.scenes[si].character || plan.character || null,
        worldElements,
        duration: 0, startsAt: null },
      stock: { source: plan.scenes[si].realistic
          ? (pro ? 'code_blender_style_realistic_pro'
            : 'code_blender_style_realistic')
          : (pro ? 'code_3d_style_animation_pro'
            : 'code_3d_style_animation'),
        isImage: false, credit: null, license: 'original_code_animation',
        sourcePage: null },
      path: null,
    });
  }
  return { dir: outDir, scenes, style: plan.style, suggestions: plan.suggestions, landscape: !!landscape };
}

function style3dStatus() {
  return { engine: 'god_ai_3d_style_engine', styles: STYLES.length,
    styleIds: STYLES.map((s) => s.id),
    suggestTop: 3, renderer: 'original_low_poly_perspective',
    premiumDefault: true, normalOnRequest: true, watermark: false,
    detailEngine: { premium: 'ultra_clean', normal: 'high_clean',
      elementsPerScene: 'hundreds',
      includes: ['layered_clouds', 'mountain_ranges_snow_caps',
        'window_grids_lit_dark', 'doors_awnings_signboards',
        'fences_bushes_rocks_grass_flowers_path_stones',
        'soft_shadows', 'lamp_light_pools', 'chimney_smoke',
        'detailed_character_face_clothes_scarf',
        'film_grain_vignette_warm_grade'],
      honestNote: 'rich realistic-feel code 3D, not photoreal/camera' },
    scriptMatch: { engine: 'god_ai_script_match', heroPropPerScene: true,
      props: PROP_RULES.map((r) => r[0]),
      sceneTiming: 'voice_line_start', perUserVariant: true,
      honestNote: 'script ke shabd se prop/setting banta hai; jo cheez script me nahi, woh nahi dikhegi' },
    realisticEngine: realisticStatus(),
    cleanDirector: director.directorStatus(),
    worldEngine: world.worldStatus(),
    virtualGraphics: vgraphics.vgraphicsStatus() };
}

module.exports = { STYLES, suggestStyles, styleById, adaptScene,
  detectScriptVisual, variantFor, planStyle3d, drawScene3d,
  drawHeroProp, generateStyle3dScenes, style3dStatus,
  MATERIALS, realisticStatus, realisticScenePass, realisticPost, world,
  director };
