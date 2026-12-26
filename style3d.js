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
 */
const fs = require('node:fs');
const path = require('node:path');
const cartoon = require('./cartoon');
const { Canvas, rgb, lerpC, encodePng, mulberry32 } = cartoon._internals;

/* ---------------- 1. style library (24 original styles) ---------------- */
// sky:[top,mid,bottom] fog, sun colour+pos, ground/path, building/tree
// colours, weather, camera, tags for story matching.
const STYLES = [
  { id: 'golden_mandir_dawn', label: 'Golden Mandir Dawn', sky: ['#2b1a5e', '#c65d7b', '#ffb347'], fog: '#e8a37c', sun: '#ffd76a', sunY: 0.34, ground: '#4a2c4f', path: '#8a5a3b', build: ['#f2d5a0', '#e8b06a', '#fff3d6'], roof: '#b33a3a', tree: '#2e6b3a', weather: 'petals', camera: 'dolly_in', tags: 'mandir temple bhagwan bhakti devotional aarti diya shiva krishna ram hanuman puja prarthana subah' },
  { id: 'monsoon_rain_city', label: 'Monsoon Rain City', sky: ['#1d2b45', '#3d5a73', '#7d97a8'], fog: '#5a7488', sun: '#cfd8dc', sunY: 0.2, ground: '#2c3540', path: '#46525e', build: ['#5a6b7d', '#71879a', '#42505e'], roof: '#2e3a46', tree: '#2e5b45', weather: 'rain', camera: 'pan_left', tags: 'baarish rain monsoon sheher city sadak road bheeg chhata umbrella' },
  { id: 'village_sunset', label: 'Village Sunset', sky: ['#3b2a7a', '#e06a4e', '#ffc46b'], fog: '#e8956d', sun: '#ffdf8e', sunY: 0.42, ground: '#5b4a2e', path: '#a87b4f', build: ['#e8c39a', '#d9a066', '#f7e3c3'], roof: '#8a4a2e', tree: '#3f7a35', weather: 'birds', camera: 'orbit', tags: 'gaon village khet farm sunset shaam ped tree ghar home' },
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
  { id: 'hope_sunrise', label: 'Hope Sunrise', sky: ['#3b2a7a', '#c65d7b', '#ffb347'], fog: '#e8958a', sun: '#ffd76a', sunY: 0.4, ground: '#3a2b45', path: '#7d5a6e', build: ['#c9a8ba', '#a8829e', '#e3c9d8'], roof: '#6e3a5e', tree: '#2e5b45', weather: 'petals', camera: 'rise', tags: 'umeed hope nayi shuruaat subah sunrise safalta success motivation' },
];

/* ---------------- 2. suggest 3 styles from the story ---------------- */
function suggestStyles(text, n = 3) {
  const s = ` ${String(text || '').toLowerCase()} `;
  const scored = STYLES.map((st) => {
    let score = 0;
    for (const tag of st.tags.split(' ')) if (s.includes(tag)) score += 2;
    return { id: st.id, label: st.label, score };
  }).sort((a, b) => b.score - a.score);
  const top = scored.slice(0, n);
  if (!top[0] || top[0].score === 0) {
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
function adaptScene(line, style, index) {
  const text = String(line || '');
  let mood = 'neutral'; let adj = { weather: style.weather, camera: style.camera, warmth: 0, dark: 0 };
  for (const [name, re, a] of MOODS) if (re.test(text)) { mood = name; adj = { ...adj, ...a }; break; }
  // Scene variety: camera rotates so consecutive scenes never look same.
  const cams = ['dolly_in', 'pan_left', 'orbit', 'pan_right', 'rise', 'track'];
  if (mood === 'neutral') adj.camera = cams[index % cams.length];
  return { line: text, mood, ...adj };
}
function planStyle3d({ topic, title, lines, styleId } = {}) {
  const text = `${topic || ''} ${title || ''} ${(lines || []).join(' ')}`;
  const suggestions = suggestStyles(text, 3);
  const style = styleById(styleId || suggestions[0].id);
  const clean = (lines && lines.length ? lines : [title || 'GOD AI'])
    .map((l) => String(l || '').trim()).filter(Boolean);
  const count = Math.max(1, Math.min(4, clean.length));
  const per = Math.ceil(clean.length / count);
  const scenes = Array.from({ length: count }, (_, i) =>
    adaptScene(clean.slice(i * per, (i + 1) * per).join(' '), style, i));
  return { style, suggestions, scenes };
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
function drawScene3d(cv, style, scene, t, seed, pro) {
  const W = 360; const H = 640; const dur = 4;
  cv.sky(style.sky[0], style.sky[1], style.sky[2]);
  const rnd = mulberry32(seed);
  const cam = cameraFor(scene.camera, t, dur);
  const F = 300; // focal length in design px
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
  cv.circle(sunX, sunY, pro ? 46 : 40, rgb(style.sun), 0.28);
  cv.circle(sunX, sunY, 27, rgb(style.sun), 0.95);
  // Ground + centre path stretching to horizon.
  quad([[-60, 0, -4], [60, 0, -4], [60, 0, 90], [-60, 0, 90]], style.ground, [0, 1, 0]);
  quad([[-1.7, 0.02, -4], [1.7, 0.02, -4], [1.7, 0.02, 60], [-1.7, 0.02, 60]], style.path, [0, 1, 0]);
  // Field rows so the foreground ground is never one flat colour.
  for (let i = 0; i < 9; i++) {
    const z0 = -3 + i * 5;
    quad([[-60, 0.01, z0], [-1.7, 0.01, z0], [-1.7, 0.01, z0 + 2.4], [-60, 0.01, z0 + 2.4]], style.tree, [0, 1, 0]);
    quad([[1.7, 0.01, z0 + 2.4], [60, 0.01, z0 + 2.4], [60, 0.01, z0 + 4.8], [1.7, 0.01, z0 + 4.8]], style.tree, [0, 1, 0]);
  }
  // World rows: houses/temple blocks + trees + lamps, both sides.
  const items = [];
  for (let i = 0; i < 26; i++) items.push([rnd(), rnd(), rnd(), rnd()]);
  items.forEach(([r1, r2, r3, r4], i) => {
    const side = i % 2 ? 1 : -1;
    const z = 2 + Math.floor(i / 2) * 4.6 + r1 * 2;
    const x = side * (3.9 + r2 * 3.8);
    if (r3 < 0.52) {
      const h = 2.2 + r4 * 3.4;
      box(x, 0, z, 2.4 + r2 * 1.6, h, 2.4, style.build[i % 3],
        r4 > 0.35 ? style.roof : null);
      // Lit window on the path-facing side.
      const wp = project([x - side * (1.25 + r2 * 0.8), h * 0.55, z - 0.4]);
      if (wp) polys.push({ pts: null, depth: wp[2] - 0.05, win: wp,
        color: rgb('#ffd76a') });
    } else {
      box(x, 0, z, 0.32, 1.1, 0.32, '#5e4632', null); // trunk
      cone(x, 0.9, z, 1.15 + r2 * 0.7, 2.6 + r4 * 1.8, style.tree);
      cone(x, 2.1, z, 0.8 + r2 * 0.5, 2.0 + r4, style.tree);
    }
    if (i % 4 === 0) { // lamp post near path
      const lx = side * 2.3; const lz = z;
      box(lx, 0, lz, 0.14, 2.5, 0.14, '#2e2a33', null);
      const lp = project([lx, 2.65, lz]);
      if (lp) polys.push({ pts: null, depth: lp[2] - 0.05, lamp: lp,
        color: rgb('#ffe29a') });
    }
  });
  // Distant hills / temple silhouette.
  cone(-16, 0, 52, 15, 11, style.tree);
  cone(17, 0, 58, 17, 13, style.tree);
  box(0, 0, 46, 7, 6, 7, style.build[0], style.roof);
  cone(0, 8.2, 46, 2.2, 5, style.roof);
  // Character walking on the path (low-poly: body, head, swinging arms).
  const walk = Math.sin(t * Math.PI * 2 / dur * 2);
  const cz = -2.6 + Math.sin(t * Math.PI * 2 / dur) * 0.5;
  const bob = Math.abs(Math.sin(t * Math.PI * 2 / dur * 2)) * 0.09;
  box(-0.3, bob, cz + walk * 0.3, 0.4, 1.15, 0.4, '#2e3a6e', null); // legs
  box(0.3, bob, cz - walk * 0.3, 0.4, 1.15, 0.4, '#2e3a6e', null);
  box(0, 1.15 + bob, cz, 1.3, 1.45, 0.75, '#e63946', null); // body
  box(-0.92, 1.3 + bob, cz - walk * 0.4, 0.35, 1.15, 0.35, '#f2b880', null); // arms
  box(0.92, 1.3 + bob, cz + walk * 0.4, 0.35, 1.15, 0.35, '#f2b880', null);
  box(0, 2.65 + bob, cz, 0.98, 0.98, 0.92, '#f2b880', null); // head
  cone(0, 3.58 + bob, cz, 0.75, 0.65, '#1d1d2e'); // hair cap
  // Painter's algorithm: far first.
  polys.sort((a, b) => b.depth - a.depth);
  for (const p of polys) {
    if (p.pts) cv.polygon(p.pts, p.color);
    else if (p.win) { const s = Math.max(2, p.win[3] * 0.32); cv.rect(p.win[0] - s / 2, p.win[1] - s / 2, s, s * 1.3, p.color, 0.92); }
    else if (p.lamp) { const s = Math.max(2.5, p.lamp[3] * 0.16); cv.circle(p.lamp[0], p.lamp[1], s * 2.4, p.color, 0.3); cv.circle(p.lamp[0], p.lamp[1], s, p.color, 0.95); }
  }
  // Weather / atmosphere particles (screen space, periodic = seamless).
  const prnd = mulberry32(seed + 77);
  const parts = Array.from({ length: pro ? 90 : 60 }, () =>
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
      cv.ellipse(px + Math.sin(t * 1.7 + ph) * 16, y, 5 * sp, 3 * sp, rgb('#ffb3c9'), 0.85);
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
  if (pro) { // Premium: golden light rays + vignette feel.
    for (let i = 0; i < 5; i++) {
      const a = -0.5 + i * 0.25 + Math.sin(t * 0.8) * 0.03;
      cv.polygon([[sunX, sunY],
        [sunX + Math.sin(a - 0.035) * 620, sunY + Math.cos(a - 0.035) * 620],
        [sunX + Math.sin(a + 0.035) * 620, sunY + Math.cos(a + 0.035) * 620]],
      rgb('#ffd76a'), 0.07);
    }
  }
  return cv;
}

/** Generate one PNG-sequence scene per adapted script chunk.
 * Returns scenes in the same shape render.js already encodes. */
async function generateStyle3dScenes({ dir, id, plan, seed = 1, pro = false } = {}) {
  const outDir = path.join(dir, `style3d-${id}`);
  fs.mkdirSync(outDir, { recursive: true });
  const fps = pro ? 12 : 10; const dur = 4; const frames = fps * dur;
  const scenes = [];
  for (let si = 0; si < plan.scenes.length; si++) {
    const sceneDir = path.join(outDir, `s${si}`);
    fs.mkdirSync(sceneDir, { recursive: true });
    for (let i = 0; i < frames; i++) {
      const cv = new Canvas(pro ? 1.5 : 1);
      drawScene3d(cv, plan.style, plan.scenes[si], i / fps, seed + si * 131, pro);
      await fs.promises.writeFile(
        path.join(sceneDir, `f-${String(i).padStart(3, '0')}.png`), encodePng(cv));
      if (i % 2 === 1) await new Promise((r) => setImmediate(r)); // health-safe
    }
    scenes.push({
      cartoon: { dir: sceneDir, pattern: path.join(sceneDir, 'f-%03d.png'),
        frames, fps, seconds: dur, pro: !!pro, width: pro ? 540 : 360,
        height: pro ? 960 : 640, theme: plan.style.id, style3d: true,
        style: plan.style.id, styleLabel: plan.style.label,
        mood: plan.scenes[si].mood, camera: plan.scenes[si].camera,
        weather: plan.scenes[si].weather, beat: `scene_${si + 1}`,
        duration: 0, startsAt: null },
      stock: { source: pro ? 'code_3d_style_animation_pro' : 'code_3d_style_animation',
        isImage: false, credit: null, license: 'original_code_animation',
        sourcePage: null },
      path: null,
    });
  }
  return { dir: outDir, scenes, style: plan.style, suggestions: plan.suggestions };
}

function style3dStatus() {
  return { engine: 'god_ai_3d_style_engine', styles: STYLES.length,
    styleIds: STYLES.map((s) => s.id),
    suggestTop: 3, renderer: 'original_low_poly_perspective',
    premiumDefault: true, normalOnRequest: true, watermark: false };
}

module.exports = { STYLES, suggestStyles, styleById, adaptScene,
  planStyle3d, drawScene3d, generateStyle3dScenes, style3dStatus };
