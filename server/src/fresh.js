'use strict';
/**
 * FRESH ILLUSTRATION ENGINE — GOD AI ko sikhaya gaya naya system
 * (owner approval 27 Dec 2026: "Barhiyan, normal user ke liye
 * achha hai" -> "Sikhao").
 *
 * Ye wahi saaf flat-illustration style hai jo pehle 0 se alag
 * banakar owner ko dikhaya gaya tha (fresh-video/engine.py), ab
 * GOD AI ke apne server code me port kiya gaya hai taaki GOD AI
 * KHUD aisa video banaye — koi bahar ka code/copy nahi, apna
 * original design. Normal plan ka default background ab yahi hai;
 * Premium par 3D realistic rehta hai, backgroundStyle='fresh' se
 * Premium par bhi yehi style zyada saaf (bade canvas) par banta hai.
 *
 * Design rules (owner review se seekha, kabhi todna mat):
 *  - Ek scene = ek hero. Layer par layer nahi.
 *  - Character sahi proportion me, giant prop nahi.
 *  - Koi counter (2/6), koi chapta disc-badal, bina-matlab
 *    paani patti nahi.
 *  - Jo script bole, wahi scene dikhe (line padh kar scene chunta hai).
 *  - Subtitle chhota neeche (render.js captionFontSize), kahani
 *    nahi dhakta. Koi watermark nahi.
 * Sach: ye saaf 2D illustration animation hai, photoreal/3D nahi.
 */
const fs = require('node:fs');
const path = require('node:path');
const cartoon = require('./cartoon');
const { Canvas, encodePng, mulberry32 } = cartoon._internals;

const LOOP_SECONDS = 8;
const FPS = 12;
const SCENE_TYPES = ['walk', 'find', 'care', 'fly', 'sunrise', 'prop'];

/* Design canvas 720x1280 (fresh sample jaisa); cartoon Canvas
 * 360x640 design par chalta hai, isliye har coord aadha. k=1.5
 * Normal (540x960), k=2 Premium (720x1280) — ffmpeg upscale
 * karke output size banata hai, aspect kabhi kheenchta nahi. */
class FreshCanvas {
  constructor(k) { this.cv = new Canvas(k); }
  ellipseBox(x0, y0, x1, y1, c, a = 1) {
    this.cv.ellipse((x0 + x1) / 4, (y0 + y1) / 4,
      Math.abs(x1 - x0) / 4, Math.abs(y1 - y0) / 4, c, a);
  }
  ellipse(cx, cy, rx, ry, c, a = 1) { this.cv.ellipse(cx / 2, cy / 2, rx / 2, ry / 2, c, a); }
  circle(cx, cy, r, c, a = 1) { this.ellipse(cx, cy, r, r, c, a); }
  polygon(pts, c, a = 1) { this.cv.polygon(pts.map(([x, y]) => [x / 2, y / 2]), c, a); }
  rect(x0, y0, x1, y1, c, a = 1) {
    this.cv.rect(x0 / 2, y0 / 2, (x1 - x0) / 2, (y1 - y0) / 2, c, a);
  }
  line(pts, w, c, a = 1) {
    for (let i = 0; i + 1 < pts.length; i++) {
      this.cv.line(pts[i][0] / 2, pts[i][1] / 2,
        pts[i + 1][0] / 2, pts[i + 1][1] / 2, w / 2, c, a);
    }
  }
  arc(cx, cy, rx, ry, a0, a1, w, c, alpha = 1) {
    let prev = null;
    for (let i = 0; i <= 16; i++) {
      const ang = a0 + (a1 - a0) * i / 16;
      const p = [cx + rx * Math.cos(ang), cy + ry * Math.sin(ang)];
      if (prev) this.line([prev, p], w, c, alpha);
      prev = p;
    }
  }
  pieslice(cx, cy, rx, ry, a0, a1, c) {
    const pts = [[cx, cy]];
    for (let i = 0; i <= 20; i++) {
      const ang = a0 + (a1 - a0) * i / 20;
      pts.push([cx + rx * Math.cos(ang), cy + ry * Math.sin(ang)]);
    }
    this.polygon(pts, c);
  }
  sky(top, mid, bot) {
    const hex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
    this.cv.sky(hex(top), hex(mid), hex(bot));
  }
}

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const ease = (t) => { t = clamp(t); return t * t * (3 - 2 * t); };

const PALETTES = {
  dawn: [[255, 183, 140], [255, 214, 170], [255, 238, 205]],
  morning: [[135, 196, 235], [190, 226, 248], [240, 248, 240]],
  noon: [[110, 185, 240], [175, 222, 250], [235, 248, 238]],
  golden: [[255, 170, 120], [255, 205, 155], [255, 236, 200]],
  night: [[24, 30, 78], [44, 52, 110], [86, 92, 140]],
};
/* Har user ka character rang alag (seed se), roz wohi. */
const DRESSES = [
  [[20, 150, 150], [16, 122, 128]], [[214, 84, 120], [178, 62, 98]],
  [[96, 110, 210], [74, 88, 178]], [[232, 140, 44], [198, 112, 30]],
  [[122, 84, 190], [98, 64, 158]], [[52, 160, 92], [38, 132, 74]],
];

/* ---------- background tukde ---------- */
function cloud(d, cx, cy, s, alpha = 0.92) {
  const col = [255, 255, 255];
  for (const [dx, dy, r] of [[-46, 8, 30], [-18, -8, 40], [18, -12, 44], [48, 6, 32], [0, 10, 38]]) {
    d.ellipse(cx + dx * s, cy + dy * s, r * s, r * s * 0.72, col, alpha);
  }
}
function hills(d, baseY, color, amp = 36, phase = 0, freq = 0.011) {
  const pts = [];
  for (let x = -20; x <= 740; x += 20) pts.push([x, baseY + Math.sin(x * freq + phase) * amp]);
  pts.push([740, 1280], [-20, 1280]);
  d.polygon(pts, color);
}
function tree(d, x, groundY, s = 1) {
  const leaf = [62, 145, 82]; const leaf2 = [82, 168, 96]; const trunk = [110, 76, 52];
  d.polygon([[x - 13 * s, groundY], [x - 6 * s, groundY - 150 * s],
    [x + 8 * s, groundY - 150 * s], [x + 15 * s, groundY]], trunk);
  for (const [dx, dy] of [[-52, -196], [48, -205], [0, -225]]) {
    d.line([[x, groundY - 140 * s], [x + dx * s, groundY + dy * s]], 9 * s, trunk);
  }
  for (const [dx, dy, r, c] of [[-62, -215, 58, leaf], [58, -222, 62, leaf],
    [0, -262, 74, leaf2], [-30, -190, 52, leaf2], [36, -186, 50, leaf]]) {
    d.circle(x + dx * s, groundY + dy * s, r * s, c);
  }
  for (const [dx, dy] of [[-40, -230], [20, -260], [52, -205], [-8, -205]]) {
    d.circle(x + dx * s, groundY + dy * s, 6 * s, [240, 120, 90]);
  }
}
function house(d, x, groundY, s = 1, wall = [252, 240, 220], roof = [198, 92, 70]) {
  const w = 150 * s; const h = 110 * s;
  d.rect(x - w / 2, groundY - h, x + w / 2, groundY, wall);
  d.polygon([[x - w / 2 - 16 * s, groundY - h], [x, groundY - h - 62 * s],
    [x + w / 2 + 16 * s, groundY - h]], roof);
  d.rect(x - 20 * s, groundY - 66 * s, x + 20 * s, groundY, [128, 84, 56]);
  for (const dx of [-46, 46]) {
    d.rect(x + dx * s - 17 * s, groundY - 82 * s, x + dx * s + 17 * s,
      groundY - 48 * s, [255, 214, 120]);
    d.line([[x + dx * s, groundY - 82 * s], [x + dx * s, groundY - 48 * s]], 4 * s, wall);
  }
}
function flowers(d, seed, groundY = 1180, n = 26) {
  const rng = mulberry32(seed * 7919 + 13);
  const cols = [[244, 114, 140], [255, 190, 80], [255, 255, 255], [196, 140, 240]];
  for (let i = 0; i < n; i++) {
    const x = 16 + rng() * 688; const y = groundY + rng() * (1252 - groundY);
    const r = 4 + rng() * 4;
    d.line([[x, y + 12], [x, y]], 3, [70, 150, 85]);
    for (let a = 0; a < 5; a++) {
      const ang = a / 5 * Math.PI * 2;
      d.circle(x + Math.cos(ang) * r, y + Math.sin(ang) * r, r * 0.62, cols[i % cols.length]);
    }
    d.circle(x, y, 3, [255, 214, 90]);
  }
}
function sun(d, cx, cy, r) {
  d.circle(cx, cy, r * 1.9, [255, 214, 130], 0.12);
  d.circle(cx, cy, r * 1.45, [255, 214, 130], 0.18);
  d.circle(cx, cy, r, [255, 205, 92]);
}
function birdsFar(d, t, n = 4, y0 = 210) {
  for (let i = 0; i < n; i++) {
    const x = ((i * 190 + t * 26) % 820) - 50;
    const y = y0 + i * 34 + Math.sin(t * 1.4 + i) * 8;
    const flap = Math.sin(t * 7 + i * 1.7) * 7;
    d.line([[x - 15, y + flap], [x, y], [x + 15, y + flap]], 3.4, [70, 80, 100]);
  }
}
function groundLayers(d, y = 980) {
  hills(d, y - 270, [168, 216, 160], 30, 1.2);
  hills(d, y - 150, [132, 200, 128], 24, 3.4);
  d.rect(-20, y, 740, 1280, [104, 182, 104]);
  d.polygon([[250, 1280], [330, y], [430, y], [540, 1280]], [238, 220, 180]);
}

/* ---------- character ---------- */
const SKIN = [246, 198, 160]; const HAIR = [52, 36, 30];
function meera(d, x, groundY, s = 1, o = {}) {
  const { walk = 0, armL = 0.25, armR = -0.25, bend = 0,
    lookUp = 0, sitting = false, wave = 0, dress = DRESSES[0],
    male = false, turban = false } = o;
  const bob = walk ? Math.abs(Math.sin(walk)) * 7 * s : 0;
  const hipY = groundY - (sitting ? 118 : 168) * s - bob;
  const shY = hipY - 104 * s;
  const headCy = shY - 62 * s;
  const lean = bend * 46 * s;
  const hx = x + lean; const sx = x + lean * 0.55;
  if (!male) { // ladki ki choti; ladke ke chhote baal / pagdi
    d.line([[hx - 30 * s, headCy + 6 * s], [hx - 44 * s, headCy + 92 * s]], 17 * s, HAIR);
    d.circle(hx - 44 * s, headCy + 93 * s, 9 * s, [244, 114, 140]);
  }
  if (sitting) {
    d.line([[x - 16 * s, hipY + 40 * s], [x - 74 * s, groundY - 8 * s]], 21 * s, male ? [245, 238, 220] : [90, 70, 120]);
    d.line([[x + 16 * s, hipY + 40 * s], [x + 74 * s, groundY - 8 * s]], 21 * s, male ? [245, 238, 220] : [90, 70, 120]);
  } else {
    const sw = walk ? Math.sin(walk) * 40 * s : 13 * s;
    for (const [sgn, ph] of [[1, sw], [-1, -sw]]) {
      const knee = [x + ph * 0.55, hipY + 82 * s];
      const foot = [x + ph, groundY - (walk && sgn > 0 ? Math.abs(Math.cos(walk)) * 10 * s : 2 * s)];
      d.line([[x + sgn * 15 * s, hipY + 26 * s], knee, foot], 20 * s, male ? [245, 238, 220] : [90, 70, 120]);
      d.ellipse(foot[0] + 2 * s, foot[1] - 2 * s, 15 * s, 6 * s, [240, 120, 90]);
    }
  }
  const flare = sitting ? 86 : male ? 44 : 58;
  d.polygon([[sx - 40 * s, shY], [sx + 40 * s, shY],
    [x + flare * s, hipY + 52 * s], [x - flare * s, hipY + 52 * s]], dress[0]);
  d.polygon([[sx - 40 * s, shY], [sx + 40 * s, shY],
    [sx + 30 * s, shY + 34 * s], [sx - 30 * s, shY + 34 * s]], dress[1]);
  d.line([[sx - 36 * s, shY + 8 * s], [x + 44 * s, hipY + 38 * s]], 13 * s, [255, 190, 80]);
  for (const [sgn, ang0] of [[-1, armL], [1, armR]]) {
    let ang = ang0;
    if (sgn > 0 && wave) ang = 2.55 + Math.sin(wave) * 0.35;
    const sh = [sx + sgn * 38 * s, shY + 14 * s];
    const el = [sh[0] + Math.sin(ang) * 62 * s + sgn * 8 * s, sh[1] + Math.cos(ang) * 62 * s];
    const ha = [el[0] + Math.sin(ang + 0.25) * 56 * s, el[1] + Math.cos(ang + 0.25) * 56 * s];
    d.line([sh, el], 21 * s, dress[1]);
    d.line([el, ha], 16 * s, SKIN);
    d.circle(ha[0], ha[1], 10 * s, SKIN);
  }
  const r = 42 * s;
  d.circle(hx, headCy, r, SKIN);
  d.pieslice(hx, headCy - 2 * s, r + 3 * s, r + 3 * s, Math.PI, Math.PI * 1.96, HAIR);
  if (!male) d.ellipse(hx - r + 7 * s, headCy + r * 0.1, 9 * s, r * 0.65, HAIR);
  if (turban) { // Tenali/Raja wali pagdi
    d.ellipse(hx, headCy - r * 0.72, r * 1.12, r * 0.52, [255, 150, 50]);
    d.ellipse(hx, headCy - r * 0.98, r * 0.78, r * 0.42, [255, 175, 70]);
    d.circle(hx + r * 0.55, headCy - r * 1.05, 9 * s, [220, 60, 80]);
  }
  const ey = headCy + 4 * s - lookUp * 7 * s;
  for (const dx of [-16, 16]) {
    d.ellipse(hx + dx * s, ey, 4.6 * s, 6 * s, [40, 30, 28]);
    d.circle(hx + dx * s + 2.5 * s, ey - 2.5 * s, 1.8 * s, [255, 255, 255]);
  }
  d.arc(hx, headCy + 12 * s, 15 * s, 12 * s, Math.PI * 0.1, Math.PI * 0.9, 4 * s, [170, 80, 70]);
  if (male) d.arc(hx, headCy + 16 * s, 17 * s, 9 * s, Math.PI * 0.15, Math.PI * 0.85, 6 * s, HAIR); // moonchh
  else for (const dx of [-27, 27]) d.ellipse(hx + dx * s, headCy + 18 * s, 8 * s, 5 * s, [248, 170, 155]);
}
function bird(d, x, y, s = 1, o = {}) {
  const { flap = 0, sad = false, flip = 1 } = o;
  d.polygon([[x - 34 * s * flip, y + 4 * s], [x - 62 * s * flip, y - 14 * s],
    [x - 58 * s * flip, y + 16 * s]], [70, 130, 200]);
  d.ellipse(x, y, 40 * s, 30 * s, [96, 165, 230]);
  d.ellipse(x + 9 * s, y + 13 * s, 25 * s, 15 * s, [225, 242, 252]);
  const wy = Math.sin(flap) * 30 * s;
  d.polygon([[x - 6 * s, y - 8 * s], [x - 52 * s * flip, y - 44 * s - wy],
    [x - 14 * s, y + 16 * s]], [70, 130, 200]);
  const hx = x + 34 * s * flip; const hy = y - 26 * s;
  d.circle(hx, hy, 24 * s, [96, 165, 230]);
  d.polygon([[hx + 20 * s * flip, hy - 4 * s], [hx + 42 * s * flip, hy + 3 * s],
    [hx + 20 * s * flip, hy + 10 * s]], [255, 170, 60]);
  if (sad) {
    d.arc(hx + 9 * s, hy, 7 * s, 8 * s, Math.PI * 1.1, Math.PI * 1.9, 3.4 * s, [40, 40, 50]);
  } else {
    d.ellipse(hx + 10 * s, hy - 3 * s, 5 * s, 6 * s, [35, 35, 45]);
    d.circle(hx + 11 * s, hy - 5 * s, 2 * s, [255, 255, 255]);
  }
  d.line([[hx - 6 * s, hy - 22 * s], [hx - 12 * s, hy - 38 * s]], 5 * s, [70, 130, 200]);
}

/* ---------- scenes (ek scene = ek hero) ---------- */
function base(palette) {
  const d = new FreshCanvas(base.k || 1.5);
  d.sky(...PALETTES[palette]);
  return d;
}
const SCENES = {
  walk(t, dur, o) {
    const d = base('dawn');
    sun(d, 560, 300, 62);
    cloud(d, 170 + t * 7, 210, 0.95); cloud(d, 520 + t * 5, 130, 0.7);
    birdsFar(d, t, 3, 300);
    groundLayers(d, 980);
    house(d, 128, 990, 0.92);
    house(d, 612, 985, 0.78, [255, 232, 210], [170, 110, 80]);
    tree(d, 660, 1010, 0.72);
    const x = lerp(150, 470, ease(t / dur));
    meera(d, x, 1128, 1.34, { walk: t * 6.4,
      armL: Math.sin(t * 6.4) * 0.5, armR: -Math.sin(t * 6.4) * 0.5, dress: o.dress, male: o.male, turban: o.turban });
    flowers(d, 7, 1190, 18);
    return d;
  },
  find(t, dur, o) {
    const d = base('morning');
    sun(d, 620, 210, 50);
    cloud(d, 180 + t * 6, 170, 0.85);
    groundLayers(d, 1000);
    tree(d, 215, 1085, 1.28);
    d.ellipse(355, 1088, 83, 20, [150, 190, 110]);
    const p = ease(clamp(t / (dur * 0.45)));
    const x = lerp(640, 500, p);
    const bend = ease(clamp((t / dur - 0.5) / 0.3));
    meera(d, x, 1128, 1.34, { walk: p < 1 ? t * 6.4 : 0, bend: bend * 0.75,
      armL: 0.3 + bend * 0.7, armR: 0.3 + bend * 0.7, dress: o.dress, male: o.male, turban: o.turban });
    const hop = t > dur * 0.55 ? Math.abs(Math.sin(t * 3.2)) * 5 : 0;
    bird(d, 352, 1062 - hop, 1.18, { flap: 0.4, sad: true });
    flowers(d, 11, 1200, 16);
    return d;
  },
  care(t, dur, o) {
    const d = base('noon');
    sun(d, 130, 200, 48);
    cloud(d, 500 + t * 6, 180, 0.8);
    groundLayers(d, 1010);
    tree(d, 640, 1090, 1.05);
    d.ellipse(370, 1166, 250, 46, [250, 205, 150]);
    d.ellipse(370, 1166, 220, 34, [255, 220, 175]);
    meera(d, 285, 1140, 1.38, { sitting: true, armL: 0.95, armR: 0.95,
      bend: 0.28, dress: o.dress, male: o.male, turban: o.turban });
    const bx = 462; const by = 1096;
    d.polygon([[bx - 54, by], [bx + 54, by], [bx + 36, by + 34], [bx - 36, by + 34]],
      [200, 90, 80]);
    d.ellipse(bx, by, 54, 11, [140, 205, 245]);
    d.ellipse(bx, by, 40, 7, [175, 222, 250]);
    const dip = Math.sin(t * 2.6) * 7;
    bird(d, 540, 1062 + dip * 0.4, 1.15, { flap: Math.sin(t * 2.6) * 0.25, flip: -1 });
    for (let i = 0; i < 3; i++) {
      const yy = by - 34 - ((t * 46 + i * 22) % 46);
      d.ellipse(bx - 26 + i * 26, yy + 5, 4, 6, [140, 205, 245], 0.8);
    }
    for (let i = 0; i < 3; i++) {
      const hx = 420 + i * 52;
      const prog = ((t * 38 + i * 60) % 150) / 150;
      const hy = 880 - prog * 150;
      const a = 0.86 * (1 - prog); const s = 11;
      d.circle(hx - s / 2, hy - s * 0.15, s * 0.55, [244, 114, 140], a);
      d.circle(hx + s / 2, hy - s * 0.15, s * 0.55, [244, 114, 140], a);
      d.polygon([[hx - s + 2, hy], [hx + s - 2, hy], [hx, hy + s * 1.25]],
        [244, 114, 140], a);
    }
    flowers(d, 13, 1210, 14);
    return d;
  },
  fly(t, dur, o) {
    const d = base('morning');
    sun(d, 590, 250, 56);
    cloud(d, 170 + t * 8, 200, 0.9); cloud(d, 470 + t * 6, 120, 0.65);
    groundLayers(d, 1000);
    tree(d, 120, 1080, 1.0);
    house(d, 618, 995, 0.8);
    meera(d, 285, 1128, 1.36, { armL: 0.2, wave: t * 7, lookUp: 1, dress: o.dress, male: o.male, turban: o.turban });
    const p = ease(clamp(t / dur));
    const bx = lerp(430, 610, p);
    const by = lerp(1010, 330, p) + Math.sin(t * 5) * 10;
    for (let i = 1; i <= 6; i++) {
      const q = clamp(p - i * 0.045);
      const r = 7 - i * 0.8;
      d.circle(lerp(430, 610, q), lerp(1010, 330, q), r, [255, 255, 255], 0.6 - i * 0.07);
    }
    bird(d, bx, by, 1.0, { flap: t * 16 });
    flowers(d, 17, 1200, 18);
    return d;
  },
  sunrise(t, dur, o) {
    const d = base('golden');
    const rise = ease(clamp(t / dur));
    sun(d, 235, lerp(720, 500, rise), 70); // suraj sir ke peeche halo na bane
    cloud(d, 150 + t * 6, 240, 0.85); cloud(d, 560 + t * 5, 330, 0.7);
    hills(d, 900, [150, 198, 140], 34, 0.6);
    d.rect(-20, 990, 740, 1280, [96, 172, 100]);
    tree(d, 105, 1085, 0.95); tree(d, 632, 1095, 0.8);
    meera(d, 360, 1132, 1.38, { armL: 0.55, armR: 0.55, lookUp: 1, dress: o.dress, male: o.male, turban: o.turban });
    const p = clamp(t / dur);
    bird(d, lerp(120, 600, ease(p)), 380 - Math.sin(p * Math.PI) * 90, 0.62,
      { flap: t * 15 });
    birdsFar(d, t, 3, 250);
    flowers(d, 19, 1185, 30);
    return d;
  },
};


/* ---------- script-match props (QA 27 Dec: har topic me wahi
 * ladki-chidiya scene aa raha tha — cake kahani me cake nahi,
 * phone kahani me phone nahi. Ab line ka hero prop bada saaf
 * dikhega, character uske paas, jagah kahani ke hisab se.) --- */
const INDOOR = new Set(['fridge','cake','chai','board','pot','tiffin','spice','sofa','door','letter','clock','gift','book','box','phone','battery','shield']);
function indoorBg(d, wall = [255, 240, 222]) {
  d.rect(-20, -20, 740, 1280, wall);
  d.rect(-20, 980, 740, 1280, [222, 186, 150]);
  d.rect(-20, 968, 740, 984, [198, 158, 120]);
  d.rect(70, 150, 250, 380, [190, 225, 245]);           // khidki
  d.rect(58, 138, 262, 152, [170, 120, 90]); d.rect(58, 380, 262, 394, [170, 120, 90]);
  d.line([[160, 150], [160, 380]], 8, [170, 120, 90]);
  d.circle(205, 215, 26, [255, 205, 92]); cloud(d, 130, 300, 0.45);
  d.rect(520, 170, 660, 310, [255, 252, 246]);          // photo frame
  d.rect(534, 184, 646, 296, [200, 232, 205]);
  tree(d, 590, 300, 0.34);
}
function sparkle(d, cx, cy, t, n = 5) {
  for (let i = 0; i < n; i++) {
    const a = i / n * Math.PI * 2 + t * 0.7;
    const x = cx + Math.cos(a) * 165; const y = cy + Math.sin(a) * 150;
    const s = 9 + Math.sin(t * 4 + i) * 3;
    d.line([[x - s, y], [x + s, y]], 4, [255, 200, 70]);
    d.line([[x, y - s], [x, y + s]], 4, [255, 200, 70]);
  }
}
const PROPS = {
  fridge(d, x, gy, t) {
    d.rect(x - 105, gy - 430, x + 105, gy, [210, 228, 238]);
    d.rect(x - 105, gy - 430, x + 105, gy - 300, [228, 240, 248]);
    d.line([[x - 105, gy - 300], [x + 105, gy - 300]], 6, [150, 175, 195]);
    d.line([[x + 78, gy - 400], [x + 78, gy - 330]], 10, [120, 150, 175]);
    d.line([[x + 78, gy - 270], [x + 78, gy - 170]], 10, [120, 150, 175]);
    const open = 0.5 + Math.sin(t * 1.6) * 0.5;
    d.polygon([[x + 105, gy - 430], [x + 105 + 70 * open, gy - 400],
      [x + 105 + 70 * open, gy - 20], [x + 105, gy]], [240, 248, 252], 0.95);
    d.circle(x - 40, gy - 365, 15, [244, 114, 140]); d.circle(x + 25, gy - 350, 12, [255, 190, 80]);
  },
  cake(d, x, gy, t) {
    d.ellipse(x, gy - 12, 150, 22, [190, 200, 215]);
    d.rect(x - 118, gy - 150, x + 118, gy - 22, [255, 190, 205]);
    d.rect(x - 118, gy - 150, x + 118, gy - 112, [255, 225, 235]);
    d.rect(x - 82, gy - 238, x + 82, gy - 150, [255, 170, 195]);
    d.rect(x - 82, gy - 238, x + 82, gy - 205, [255, 232, 240]);
    for (const dx of [-48, 0, 48]) {
      d.rect(x + dx - 6, gy - 300, x + dx + 6, gy - 238, [255, 240, 200]);
      const fl = Math.sin(t * 9 + dx) * 4;
      d.ellipse(x + dx + fl, gy - 318, 10, 17, [255, 180, 60]);
      d.ellipse(x + dx + fl, gy - 314, 5, 9, [255, 225, 130]);
    }
    for (const dx of [-95, -30, 35, 95]) d.circle(x + dx, gy - 128, 13, [220, 60, 90]);
  },
  phone(d, x, gy, t) {
    const bob = Math.sin(t * 2.2) * 8;
    d.rect(x - 92, gy - 420 + bob, x + 92, gy - 30 + bob, [45, 50, 70]);
    d.rect(x - 76, gy - 392 + bob, x + 76, gy - 66 + bob, [170, 220, 250]);
    d.circle(x, gy - 48 + bob, 11, [120, 130, 155]);
    d.arc(x, gy - 250 + bob, 44, 44, -0.4, Math.PI * 1.5, 13, [70, 170, 110]);
    d.polygon([[x + 30, gy - 310 + bob], [x + 62, gy - 268 + bob], [x + 8, gy - 262 + bob]], [70, 170, 110]);
    for (let i = 0; i < 3; i++) d.circle(x - 34 + i * 34, gy - 150 + bob, 10, [255, 255, 255]);
  },
  chai(d, x, gy, t) {
    d.ellipse(x, gy - 14, 145, 20, [190, 200, 215]);
    d.polygon([[x - 105, gy - 190], [x + 105, gy - 190], [x + 78, gy - 26], [x - 78, gy - 26]], [255, 252, 246]);
    d.ellipse(x, gy - 190, 105, 20, [190, 120, 70]);
    d.ellipse(x, gy - 192, 84, 14, [215, 150, 95]);
    d.arc(x + 128, gy - 115, 42, 52, -1.2, 1.2, 15, [240, 235, 225]);
    for (let i = 0; i < 3; i++) {
      const yy = gy - 250 - ((t * 55 + i * 42) % 120);
      d.arc(x - 45 + i * 45, yy, 17, 24, Math.PI * 0.15, Math.PI * 0.85, 6, [190, 200, 210], 0.75);
    }
  },
  board(d, x, gy, t) {
    d.rect(x - 190, gy - 150, x + 190, gy, [205, 170, 135]);
    d.rect(x - 165, gy - 330, x + 165, gy - 150, [232, 196, 150]);
    d.rect(x - 165, gy - 330, x + 165, gy - 302, [244, 214, 172]);
    d.circle(x + 128, gy - 288, 14, [255, 240, 222]);
    const cols = [[230, 80, 70], [90, 180, 90], [255, 170, 60], [230, 80, 70], [90, 180, 90]];
    cols.forEach((c, i) => d.circle(x - 105 + i * 48, gy - 225 + (i % 2) * 26, 27, c));
    const cut = Math.abs(Math.sin(t * 3.4)) * 26;
    d.polygon([[x + 62, gy - 420 - cut], [x + 150, gy - 358 - cut], [x + 66, gy - 348 - cut]], [200, 210, 220]);
    d.line([[x + 62, gy - 420 - cut], [x + 18, gy - 468 - cut]], 17, [120, 84, 56]);
  },
  pot(d, x, gy, t) {
    d.rect(x - 130, gy - 60, x + 130, gy, [90, 95, 115]);
    for (const dx of [-62, 62]) d.circle(x + dx, gy - 34, 22, [60, 65, 85]);
    d.polygon([[x - 118, gy - 250], [x + 118, gy - 250], [x + 96, gy - 62], [x - 96, gy - 62]], [185, 198, 212]);
    d.ellipse(x, gy - 252, 122, 20, [150, 165, 185]);
    d.circle(x, gy - 282, 17, [90, 95, 115]);
    for (let i = 0; i < 4; i++) {
      const yy = gy - 330 - ((t * 70 + i * 36) % 130);
      d.ellipse(x - 66 + i * 44, yy, 15, 21, [225, 238, 248], 0.8);
    }
  },
  tiffin(d, x, gy, t) {
    const cols = [[240, 130, 90], [255, 195, 90], [120, 200, 140]];
    cols.forEach((c, i) => {
      d.rect(x - 108, gy - 92 - i * 84, x + 108, gy - 14 - i * 84, c);
      d.rect(x - 108, gy - 92 - i * 84, x + 108, gy - 70 - i * 84, [255, 255, 255], 0.35);
    });
    d.arc(x, gy - 262, 74, 58, Math.PI, Math.PI * 2, 11, [130, 140, 160]);
    d.circle(x - 38, gy - 52, 15, [255, 240, 200]); d.circle(x + 30, gy - 136, 15, [255, 240, 200]);
  },
  spice(d, x, gy) {
    const cols = [[225, 90, 60], [245, 180, 50], [110, 175, 80], [170, 90, 60]];
    cols.forEach((c, i) => {
      const jx = x - 132 + i * 88;
      d.rect(jx - 36, gy - 168, jx + 36, gy - 16, [250, 246, 238]);
      d.rect(jx - 30, gy - 120, jx + 30, gy - 24, c);
      d.rect(jx - 40, gy - 196, jx + 40, gy - 166, [150, 105, 70]);
      d.rect(jx - 24, gy - 96, jx + 24, gy - 62, [255, 255, 255]);
    });
  },
  sofa(d, x, gy) {
    d.rect(x - 180, gy - 215, x + 180, gy - 60, [110, 150, 205]);
    d.rect(x - 196, gy - 170, x - 140, gy, [95, 135, 190]);
    d.rect(x + 140, gy - 170, x + 196, gy, [95, 135, 190]);
    d.rect(x - 140, gy - 118, x - 6, gy - 44, [135, 175, 225]);
    d.rect(x + 6, gy - 118, x + 140, gy - 44, [135, 175, 225]);
    d.rect(x - 92, gy - 196, x - 28, gy - 132, [255, 205, 110]);
    d.rect(x + 34, gy - 196, x + 98, gy - 132, [244, 150, 170]);
  },
  door(d, x, gy, t) {
    d.rect(x - 105, gy - 440, x + 105, gy, [150, 105, 70]);
    d.rect(x - 82, gy - 410, x + 82, gy - 240, [168, 120, 82]);
    d.rect(x - 82, gy - 205, x + 82, gy - 40, [168, 120, 82]);
    const open = 0.5 + Math.sin(t * 1.4) * 0.5;
    d.polygon([[x + 105, gy - 440], [x + 105 + 86 * open, gy - 405],
      [x + 105 + 86 * open, gy - 30], [x + 105, gy]], [255, 238, 200], 0.9);
    d.circle(x + 72, gy - 215, 13, [255, 205, 92]);
  },
  letter(d, x, gy, t) {
    const bob = Math.sin(t * 2) * 7;
    d.rect(x - 165, gy - 300 + bob, x + 165, gy - 60 + bob, [255, 250, 238]);
    d.polygon([[x - 165, gy - 300 + bob], [x, gy - 168 + bob], [x + 165, gy - 300 + bob]], [250, 236, 210]);
    d.circle(x, gy - 178 + bob, 27, [220, 80, 90]);
    d.polygon([[x - 11, gy - 188 + bob], [x + 11, gy - 188 + bob], [x, gy - 162 + bob]], [255, 255, 255]);
  },
  clock(d, x, gy, t) {
    d.circle(x, gy - 240, 148, [250, 246, 238]);
    d.arc(x, gy - 240, 148, 148, 0, Math.PI * 2, 14, [150, 105, 70]);
    for (let i = 0; i < 12; i++) {
      const a = i / 12 * Math.PI * 2;
      d.circle(x + Math.cos(a) * 122, gy - 240 + Math.sin(a) * 122, i % 3 ? 5 : 9, [120, 100, 85]);
    }
    const ma = -Math.PI / 2 + t * 0.9; const ha = -Math.PI / 2 + t * 0.075 + 2.2;
    d.line([[x, gy - 240], [x + Math.cos(ha) * 72, gy - 240 + Math.sin(ha) * 72]], 13, [70, 60, 55]);
    d.line([[x, gy - 240], [x + Math.cos(ma) * 108, gy - 240 + Math.sin(ma) * 108]], 8, [220, 90, 80]);
    d.circle(x, gy - 240, 13, [70, 60, 55]);
  },
  gift(d, x, gy, t) {
    const bob = Math.abs(Math.sin(t * 2.6)) * 10;
    d.rect(x - 118, gy - 230 - bob, x + 118, gy - 16 - bob, [225, 90, 130]);
    d.rect(x - 136, gy - 282 - bob, x + 136, gy - 228 - bob, [240, 120, 160]);
    d.rect(x - 22, gy - 282 - bob, x + 22, gy - 16 - bob, [255, 215, 110]);
    d.ellipse(x - 42, gy - 312 - bob, 44, 24, [255, 215, 110]);
    d.ellipse(x + 42, gy - 312 - bob, 44, 24, [255, 215, 110]);
  },
  book(d, x, gy, t) {
    d.polygon([[x, gy - 250], [x - 155, gy - 285], [x - 155, gy - 55], [x, gy - 22]], [255, 252, 244]);
    d.polygon([[x, gy - 250], [x + 155, gy - 285], [x + 155, gy - 55], [x, gy - 22]], [250, 244, 230]);
    d.polygon([[x - 168, gy - 300], [x, gy - 262], [x, gy - 10], [x - 168, gy - 42]], [90, 150, 210], 0.0);
    for (let i = 0; i < 5; i++) {
      d.line([[x - 128, gy - 240 + i * 40], [x - 28, gy - 218 + i * 40]], 7, [190, 200, 215]);
      d.line([[x + 28, gy - 218 + i * 40], [x + 128, gy - 240 + i * 40]], 7, [190, 200, 215]);
    }
    d.line([[x, gy - 250], [x, gy - 22]], 8, [200, 190, 175]);
  },
  box(d, x, gy) {
    d.rect(x - 140, gy - 240, x + 140, gy - 14, [215, 175, 125]);
    d.polygon([[x - 140, gy - 240], [x - 196, gy - 320], [x - 40, gy - 320], [x, gy - 240]], [232, 196, 150]);
    d.polygon([[x + 140, gy - 240], [x + 196, gy - 320], [x + 40, gy - 320], [x, gy - 240]], [198, 155, 105]);
    d.rect(x - 26, gy - 240, x + 26, gy - 14, [185, 140, 95]);
  },
  umbrella(d, x, gy, t) {
    for (let i = 0; i < 26; i++) {
      const rx = ((i * 97 + t * 320) % 760) - 20;
      const ry = ((i * 173 + t * 620) % 980);
      d.line([[rx, ry], [rx - 9, ry + 42]], 4, [140, 190, 235], 0.75);
    }
    d.pieslice(x, gy - 330, 205, 150, Math.PI, Math.PI * 2, [235, 100, 110]);
    d.pieslice(x, gy - 330, 128, 96, Math.PI, Math.PI * 2, [255, 170, 90]);
    d.line([[x, gy - 480], [x, gy - 120]], 11, [90, 70, 60]);
    d.arc(x + 30, gy - 120, 30, 34, 0, Math.PI, 10, [90, 70, 60]);
  },
  cycle(d, x, gy, t) {
    const spin = t * 5;
    for (const dx of [-128, 128]) {
      d.arc(x + dx, gy - 92, 88, 88, 0, Math.PI * 2, 11, [60, 65, 80]);
      for (let i = 0; i < 4; i++) {
        const a = spin + i * Math.PI / 2;
        d.line([[x + dx, gy - 92], [x + dx + Math.cos(a) * 82, gy - 92 + Math.sin(a) * 82]], 4, [170, 180, 195]);
      }
      d.circle(x + dx, gy - 92, 13, [90, 95, 110]);
    }
    d.line([[x - 128, gy - 92], [x - 18, gy - 240], [x + 96, gy - 238], [x + 128, gy - 92]], 13, [225, 80, 80]);
    d.line([[x - 18, gy - 240], [x + 6, gy - 92], [x - 128, gy - 92]], 11, [225, 80, 80]);
    d.line([[x - 52, gy - 262], [x + 14, gy - 262]], 15, [90, 70, 60]);
    d.line([[x + 96, gy - 238], [x + 122, gy - 292]], 11, [90, 95, 110]);
    d.arc(x + 122, gy - 292, 30, 22, Math.PI * 0.9, Math.PI * 1.9, 9, [90, 95, 110]);
  },
  train(d, x, gy, t) {
    d.rect(x - 230, gy - 300, x + 190, gy - 70, [80, 140, 215]);
    d.rect(x - 230, gy - 300, x + 190, gy - 248, [255, 190, 80]);
    d.polygon([[x + 190, gy - 300], [x + 252, gy - 190], [x + 252, gy - 70], [x + 190, gy - 70]], [65, 120, 195]);
    for (let i = 0; i < 4; i++) d.rect(x - 198 + i * 96, gy - 228, x - 132 + i * 96, gy - 150, [215, 240, 252]);
    d.rect(x + 196, gy - 272, x + 240, gy - 196, [215, 240, 252]);
    for (const dx of [-170, -60, 60, 190]) { d.circle(x + dx, gy - 48, 34, [55, 60, 75]); d.circle(x + dx, gy - 48, 13, [160, 170, 185]); }
    d.line([[x - 280, gy - 12], [x + 300, gy - 12]], 9, [120, 110, 100]);
    for (let i = 0; i < 7; i++) d.line([[x - 260 + i * 86, gy - 22], [x - 260 + i * 86, gy - 2]], 12, [150, 120, 95]);
    d.circle(x + 238, gy - 120, 17, [255, 225, 130]);
  },
  mandir(d, x, gy, t) {
    d.rect(x - 150, gy - 190, x + 150, gy, [255, 240, 218]);
    d.polygon([[x - 88, gy - 190], [x, gy - 470], [x + 88, gy - 190]], [250, 205, 140]);
    d.polygon([[x - 52, gy - 300], [x, gy - 470], [x + 52, gy - 300]], [245, 185, 105]);
    d.line([[x, gy - 470], [x, gy - 540]], 8, [200, 150, 70]);
    const wv = Math.sin(t * 5) * 8;
    d.polygon([[x, gy - 540], [x + 66, gy - 522 + wv], [x, gy - 500]], [240, 130, 50]);
    d.pieslice(x, gy - 60, 56, 120, Math.PI, Math.PI * 2, [150, 100, 65]);
    d.rect(x - 56, gy - 60, x + 56, gy, [150, 100, 65]);
    for (const dx of [-118, 118]) {
      d.ellipse(x + dx, gy - 26, 34, 13, [180, 110, 60]);
      const fl = Math.sin(t * 8 + dx) * 3;
      d.ellipse(x + dx + fl, gy - 52, 10, 18, [255, 180, 60]);
    }
  },
  money(d, x, gy, t) {
    for (let i = 0; i < 3; i++) {
      const bob = Math.sin(t * 2.4 + i) * 7;
      d.rect(x - 150 + i * 26, gy - 120 - i * 62 + bob, x + 96 + i * 26, gy - 62 - i * 62 + bob, [120, 200, 140]);
      d.circle(x - 27 + i * 26, gy - 91 - i * 62 + bob, 21, [255, 240, 190]);
    }
    for (const [dx, dy] of [[-150, -300], [130, -340], [60, -420]]) {
      const bob = Math.sin(t * 3 + dx) * 9;
      d.circle(x + dx, gy + dy + bob, 34, [255, 205, 80]);
      d.arc(x + dx, gy + dy + bob, 24, 24, 0, Math.PI * 2, 5, [225, 165, 50]);
    }
  },
  trophy(d, x, gy, t) {
    const bob = Math.sin(t * 2.2) * 8;
    d.polygon([[x - 105, gy - 400 + bob], [x + 105, gy - 400 + bob], [x + 62, gy - 215 + bob], [x - 62, gy - 215 + bob]], [255, 205, 80]);
    d.arc(x - 128, gy - 330 + bob, 44, 62, Math.PI * 0.55, Math.PI * 1.55, 15, [240, 185, 60]);
    d.arc(x + 128, gy - 330 + bob, 44, 62, -Math.PI * 0.55, Math.PI * 0.45, 15, [240, 185, 60]);
    d.rect(x - 24, gy - 215 + bob, x + 24, gy - 120 + bob, [240, 185, 60]);
    d.rect(x - 86, gy - 122 + bob, x + 86, gy - 58 + bob, [150, 105, 70]);
    d.polygon([[x, gy - 368 + bob], [x + 17, gy - 322 + bob], [x + 58, gy - 320 + bob],
      [x + 26, gy - 292 + bob], [x + 38, gy - 250 + bob], [x, gy - 276 + bob],
      [x - 38, gy - 250 + bob], [x - 26, gy - 292 + bob], [x - 58, gy - 320 + bob],
      [x - 17, gy - 322 + bob]], [255, 240, 190]);
  },
  battery(d, x, gy, t) {
    d.rect(x - 175, gy - 300, x + 145, gy - 90, [250, 250, 246]);
    d.rect(x + 145, gy - 248, x + 182, gy - 142, [170, 180, 195]);
    const lvl = 0.35 + (0.5 + Math.sin(t * 1.8) * 0.5) * 0.6;
    d.rect(x - 158, gy - 283, x - 158 + 286 * lvl, gy - 107, lvl > 0.6 ? [90, 200, 120] : [255, 180, 70]);
    d.polygon([[x + 14, gy - 330], [x - 40, gy - 205], [x - 2, gy - 205],
      [x - 26, gy - 80], [x + 48, gy - 222], [x + 4, gy - 222]], [255, 205, 60]);
  },
  shield(d, x, gy, t) {
    const bob = Math.sin(t * 2) * 7;
    d.polygon([[x, gy - 440 + bob], [x + 140, gy - 392 + bob], [x + 140, gy - 230 + bob],
      [x, gy - 60 + bob], [x - 140, gy - 230 + bob], [x - 140, gy - 392 + bob]], [80, 170, 120]);
    d.polygon([[x, gy - 402 + bob], [x + 108, gy - 364 + bob], [x + 108, gy - 238 + bob],
      [x, gy - 104 + bob], [x - 108, gy - 238 + bob], [x - 108, gy - 364 + bob]], [115, 205, 155]);
    d.line([[x - 52, gy - 258 + bob], [x - 14, gy - 196 + bob], [x + 62, gy - 330 + bob]], 22, [255, 255, 255]);
  },
  rainbow(d, x, gy) {
    const cols = [[240, 90, 90], [255, 170, 70], [255, 225, 90], [110, 205, 120], [90, 170, 240], [170, 130, 230]];
    cols.forEach((c, i) => d.arc(x, gy - 40, 300 - i * 34, 330 - i * 34, Math.PI, Math.PI * 2, 32, c));
    cloud(d, x - 295, gy - 60, 0.8); cloud(d, x + 295, gy - 60, 0.8);
  },
  diya(d, x, gy, t) {
    d.ellipse(x, gy - 70, 175, 52, [185, 105, 60]);
    d.ellipse(x, gy - 92, 175, 40, [215, 140, 85]);
    d.ellipse(x, gy - 96, 140, 28, [255, 190, 90]);
    const fl = Math.sin(t * 7) * 6;
    d.ellipse(x + fl, gy - 180, 30, 62, [255, 170, 55]);
    d.ellipse(x + fl, gy - 168, 16, 40, [255, 225, 130]);
    d.circle(x, gy - 180, 130, [255, 200, 90], 0.14);
  },
  rangoli(d, x, gy) {
    const cols = [[240, 90, 120], [255, 180, 70], [110, 205, 140], [100, 170, 240]];
    cols.forEach((c, i) => d.ellipse(x, gy - 60, 230 - i * 48, 62 - i * 12, c));
    for (let i = 0; i < 12; i++) {
      const a = i / 12 * Math.PI * 2;
      d.circle(x + Math.cos(a) * 196, gy - 60 + Math.sin(a) * 52, 15, cols[i % 4]);
    }
    d.circle(x, gy - 60, 30, [255, 240, 200]);
  },
  pottery(d, x, gy, t) {
    d.ellipse(x, gy - 30, 165, 30, [150, 130, 120]);
    d.ellipse(x, gy - 48, 130, 22, [175, 155, 145]);
    const w = 96 + Math.sin(t * 2) * 4;
    d.polygon([[x - 42, gy - 330], [x + 42, gy - 330], [x + w, gy - 200],
      [x + 78, gy - 62], [x - 78, gy - 62], [x - w, gy - 200]], [205, 130, 90]);
    d.ellipse(x, gy - 332, 46, 13, [170, 100, 68]);
    d.arc(x, gy - 195, w - 8, 66, Math.PI * 0.08, Math.PI * 0.92, 9, [240, 200, 160]);
  },
  painting(d, x, gy, t) {
    d.line([[x - 130, gy], [x, gy - 520]], 16, [150, 110, 75]);
    d.line([[x + 130, gy], [x, gy - 520]], 16, [150, 110, 75]);
    d.line([[x, gy - 300], [x, gy]], 13, [135, 98, 66]);
    d.rect(x - 175, gy - 560, x + 175, gy - 200, [255, 252, 246]);
    d.line([[x - 175, gy - 560], [x + 175, gy - 560], [x + 175, gy - 200],
      [x - 175, gy - 200], [x - 175, gy - 560]], 13, [170, 125, 85]);
    d.circle(x + 92, gy - 472, 44, [255, 205, 92]);
    d.polygon([[x - 175, gy - 290], [x - 70, gy - 380], [x + 30, gy - 300],
      [x + 110, gy - 360], [x + 175, gy - 300], [x + 175, gy - 200],
      [x - 175, gy - 200]], [140, 205, 145]);
    tree(d, x - 92, gy - 215, 0.52);
    const bx = x + 70 + Math.sin(t * 2.6) * 60;
    const by = gy - 330 + Math.cos(t * 2.6) * 36;
    d.line([[bx, by], [bx + 84, by + 104]], 16, [140, 100, 65]);
    d.polygon([[bx - 15, by + 13], [bx + 15, by - 13], [bx + 5, by + 33]], [90, 160, 230]);
  },
  garden(d, x, gy, t) { // bagh + khudai ki mitti + belcha
    tree(d, x - 150, gy, 1.05);
    d.ellipse(x + 60, gy - 18, 190, 42, [165, 120, 85]);
    d.ellipse(x + 60, gy - 34, 140, 34, [185, 140, 100]);
    d.ellipse(x - 40, gy - 12, 90, 24, [150, 108, 78]);
    const dig = Math.sin(t * 3.2) * 14;
    d.line([[x + 150, gy - 250 + dig], [x + 70, gy - 60]], 17, [150, 110, 75]);
    d.polygon([[x + 38, gy - 78], [x + 104, gy - 78], [x + 88, gy - 8], [x + 54, gy - 8]], [120, 130, 145]);
    for (let i = 0; i < 10; i++) {
      const fx = x - 220 + i * 46, fy = gy - 6 - (i % 3) * 10;
      d.line([[fx, fy], [fx, fy - 34]], 6, [70, 150, 80]);
      d.circle(fx, fy - 42, 13, [[244,114,140],[255,190,80],[200,140,240]][i % 3]);
      d.circle(fx, fy - 42, 5, [255, 240, 180]);
    }
  },
  school(d, x, gy) {
    d.rect(x - 210, gy - 300, x + 210, gy, [255, 236, 205]);
    d.polygon([[x - 235, gy - 300], [x, gy - 430], [x + 235, gy - 300]], [215, 105, 85]);
    d.rect(x - 46, gy - 168, x + 46, gy, [140, 95, 65]);
    for (const dx of [-140, 140]) { d.rect(x + dx - 44, gy - 252, x + dx + 44, gy - 168, [190, 228, 248]); }
    d.line([[x, gy - 430], [x, gy - 510]], 8, [150, 140, 130]);
    d.polygon([[x, gy - 510], [x + 82, gy - 492], [x, gy - 472]], [255, 160, 70]);
    d.circle(x, gy - 345, 30, [255, 252, 246]);
  },
};
const PROP_RULES = [
  ['fridge', /fridge|फ्रिज/i], ['cake', /cake|केक|janamdin|birthday/i],
  ['shield', /otp|fake call|fraud|dhokha|scam/i],
  ['battery', /battery|brightness|charge slow|charging/i],
  ['phone', /phone|mobile|restart|\bapps?\b|setting|storage|screen|फोन/i],
  ['board', /chopping|board|sabzi kaat|knife|chaku/i],
  ['spice', /masala|spice/i], ['pot', /ubalna|ubal|bhaap|bartan|gas par/i],
  ['chai', /chai|चाय/i], ['tiffin', /tiffin|khana baant|aadha khana/i],
  ['umbrella', /baarish|chhata|rain|umbrella|भीग/i],
  ['cycle', /cycle|tyre|puncture/i], ['train', /train|station|platform/i],
  ['mandir', /mandir|bhagwan|puja|aarti|मंदिर/i],
  ['diya', /diya jal|deepak jal|diya rakha|दिया जल/i], ['rangoli', /rangoli|रंगोली/i],
  ['rainbow', /indradhanush|rainbow|saat rang/i],
  ['money', /paisa|paise|rupay|money|salary|bank/i],
  ['trophy', /trophy|jeet gaya|jeet gayi|winner|medal/i],
  ['gift', /gift|tohfa|surprise diya/i],
  ['letter', /chitthi|lifafa|letter/i],
  ['door', /darwaza|dastak|door/i],
  ['sofa', /mehman|sofa|guest/i],
  ['clock', /ghadi|clock|paanch minute|time par/i],
  ['book', /kitaab|kitab|padhai|book|exam|notes/i],
  ['school', /school|class|teacher/i],
  ['garden', /bagh|khudai|khodne|belcha|phool lagaye/i],
  ['pottery', /ghada|kumhar|mitti ka|chak par/i],
  ['painting', /painting|rang mil|brush|tasveer/i],
  ['box', /dabba khaali|khaali dabba|bag me|purana bag/i],
];
function propForLine(line) {
  const s = String(line || '');
  for (const [name, re] of PROP_RULES) if (re.test(s)) return name;
  return null;
}
function propScene(prop, t, dur, o, variant = 0) {
  const indoor = INDOOR.has(prop);
  const night = !!o.night && !indoor;
  const d = base(indoor ? 'morning' : night ? 'night' : 'noon');
  if (indoor) indoorBg(d, [[255,240,222],[238,246,235],[240,238,252],[255,244,230]][variant % 4]);
  else if (night) { // raat wali line par chaand-taare, suraj nahi
    d.circle(600, 190, 52, [250, 240, 200]);
    d.circle(578, 176, 44, [44, 52, 110]);
    for (let i = 0; i < 26; i++) {
      d.circle((i * 173) % 720, 60 + (i * 97) % 340, 3.2, [255, 250, 220], 0.9);
    }
    groundLayers(d, 1000); tree(d, 92, 1075, 0.85);
  } else {
    sun(d, variant % 2 ? 120 : 620, 200, 50); cloud(d, 180 + t * 6, 170, 0.85);
    groundLayers(d, 1000); tree(d, 92, 1075, 0.85);
  }
  const gy = 1128;
  const flip = variant % 2 === 1;
  const px = flip ? 268 : (prop === 'train' || prop === 'school' ? 430 : 455);
  (PROPS[prop] || PROPS.gift)(d, px, gy, t);
  sparkle(d, px, gy - 260, t, 4);
  meera(d, flip ? 560 : 168, gy, 1.3,
    { armL: flip ? 0.85 : 0.35, armR: flip ? 0.35 : 0.85, dress: o.dress, male: o.male, turban: o.turban });
  if (!indoor) flowers(d, 23, 1200, 14);
  return d;
}

/* ---------- script line -> scene (jo bola, wahi dikha) ---------- */
const SCENE_RULES = [
  ['fly', /ud gayi|ud gaya|udne lagi|pankh phail|aasman me ud|flew|fly away|soar/i],
  ['care', /paani pilaya|khana khilaya|araam diya|seva|ilaaj|dawa di|care|nursed|fed (the|him|her)/i],
  ['find', /ghayal|ped ke neeche|mili thi|mila tha|chidiya mili|janwar mila|injured|found (a|the)|ro rahi thi|ro raha tha/i],
  ['walk', /guzri|guzra|chali gayi|chala gaya|gali se|raaste|gaon ki|gaon me|safar|walked|walking|village road/i],
  ['sunrise', /duniya badal|seekh|moral|nayi subah|umeed|roshni|suraj uga|sunrise|new hope|chhoti si madad/i],
];
function sceneForLine(line, index, total) {
  const s = String(line || '');
  for (const [type, re] of SCENE_RULES) if (re.test(s)) return type;
  // Line se saaf na ho toh kahani ka arc: shuru walk, beech
  // find/care, aakhir sunrise — har scene alag, repeat nahi.
  if (index === 0) return 'walk';
  if (index === total - 1 && total > 1) return 'sunrise';
  return index % 2 ? 'find' : 'care';
}
function planFreshScenes({ title, lines } = {}) {
  const all = (lines && lines.length ? lines : [title || 'GOD AI']).filter(Boolean);
  // Har line ka scene, lineStart asli index (pehle cap par last
  // scene ka lineStart galat tha, cake scene timing miss hota tha).
  const idx = all.length > 8
    ? [...Array(7).keys(), all.length - 1] : all.map((_, i) => i);
  const props = idx.map((i) => propForLine(all[i]));
  const anyProp = props.some(Boolean);
  let lastProp = null;
  const scenes = idx.map((lineIdx, i) => {
    const line = all[lineIdx];
    let prop = props[i];
    if (prop) lastProp = prop;
    // Filler line par chidiya scene na aaye (QA: comedy/tech me
    // bird aa gaya tha) — kahani ka hero prop hi variant me rahe.
    if (!prop && anyProp && lastProp && i < idx.length - 1) prop = lastProp;
    if (!prop && anyProp && i === idx.length - 1 && lastProp) prop = lastProp;
    const night = /\braat\b|aadhi raat|andhera|chaand/i.test(line);
    return prop
      ? { type: 'prop', prop, line, lineStart: lineIdx, night }
      : { type: sceneForLine(line, i, idx.length), line, lineStart: lineIdx, night };
  });
  // Kahani ka hero ladka hai ya ladki — naam/shabd se pehchano
  // (Tenali Rama kahani me ladki dikhe toh match bigadta hai).
  const text = `${title || ''} ${all.join(' ')}`.toLowerCase();
  const maleHits = (text.match(/tenali|krishnadevaraya|\braja\b|maharaja|ladka|aadmi|\bpapa\b|\bbhai\b|kisan|sipahi|mantri/g) || []).length;
  const femaleHits = (text.match(/meera|ladki|\bmaa\b|mummy|behen|\brani\b|aurat/g) || []).length;
  const male = maleHits > femaleHits;
  const turban = male && /tenali|raja|darbar|pagdi|maharaja|krishnadevaraya/.test(text);
  return { title: title || '', scenes, engine: 'fresh_illustration',
    character: { male, turban } };
}
function isFreshStyle(backgroundStyle) {
  return ['fresh', 'clean', 'illustration', 'fresh_illustration']
    .includes(String(backgroundStyle || '').toLowerCase());
}
function freshStatus() {
  return { engine: 'fresh_illustration', sceneTypes: SCENE_TYPES, props: Object.keys(PROPS),
    normalDefault: true, premiumOnRequest: "backgroundStyle='fresh'",
    rules: ['one_scene_one_hero', 'no_counter', 'no_disc_clouds',
      'no_unrelated_water', 'small_subtitle', 'no_watermark'],
    honest: 'clean 2D illustration animation, not photoreal or 3D' };
}

function drawFreshFrame(type, t, dur = LOOP_SECONDS, { pro = false, seed = 1, prop = null, variant = 0, male = false, turban = false, night = false } = {}) {
  base.k = pro ? 2 : 1.5;
  const dress = DRESSES[Math.abs(seed | 0) % DRESSES.length];
  if (type === 'prop' && prop) return propScene(prop, clamp(t, 0, dur), dur, { dress, male, turban, night }, variant).cv;
  const fn = SCENES[type] || SCENES.walk;
  return fn(clamp(t, 0, dur), dur, { dress, male, turban }).cv;
}

/** Har script line ka ek scene, PNG sequence (render.js shape).
 * Loop 8s @12fps; scene voice line ke saath badalta hai
 * (boundaries render.js lagata hai), lambi line par loop chalega. */
async function generateFreshScenes({ dir, id, plan, seed = 1, pro = false } = {}) {
  const story = plan || planFreshScenes({});
  const root = path.join(dir, `fresh-${id}`);
  fs.mkdirSync(root, { recursive: true });
  const frames = LOOP_SECONDS * FPS;
  const scenes = [];
  for (let i = 0; i < story.scenes.length; i++) {
    const sc = story.scenes[i];
    const outDir = path.join(root, `${i}-${sc.type}${sc.prop ? '-' + sc.prop : ''}`);
    fs.mkdirSync(outDir, { recursive: true });
    for (let f = 0; f < frames; f++) {
      const cv = drawFreshFrame(sc.type, f / FPS, LOOP_SECONDS, { pro, seed, prop: sc.prop, variant: i, male: !!(story.character && story.character.male), turban: !!(story.character && story.character.turban), night: !!sc.night });
      await fs.promises.writeFile(
        path.join(outDir, `f-${String(f).padStart(3, '0')}.png`), encodePng(cv));
      // Health-hang fix: sync raster loop /health ko na atkaye.
      if (f % 2 === 1) await new Promise((r) => setImmediate(r));
    }
    scenes.push({
      cartoon: {
        dir: root, pattern: path.join(outDir, 'f-%03d.png'),
        frames, fps: FPS, seconds: LOOP_SECONDS, pro: !!pro,
        width: pro ? 720 : 540, height: pro ? 1280 : 960,
        theme: `fresh_${sc.type}`, fresh: true, beat: sc.type, prop: sc.prop || null,
        lineStart: sc.lineStart, scriptMatched: true,
        character: story.character || null,
      },
      stock: {
        source: pro ? 'code_fresh_illustration_pro' : 'code_fresh_illustration',
        isImage: false, credit: null, license: 'original_code_animation',
        sourcePage: null,
      },
      path: null,
    });
  }
  return { dir: root, scenes, plan: story, fps: FPS,
    types: story.scenes.map((s) => s.type), pro: !!pro };
}

module.exports = { SCENE_TYPES, LOOP_SECONDS, FPS, sceneForLine, propForLine, PROPS,
  planFreshScenes, isFreshStyle, freshStatus, drawFreshFrame,
  generateFreshScenes };
