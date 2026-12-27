'use strict';
/**
 * Flat cartoon animation, poora code se (owner rule 26 Dec 2026):
 * Normal plan ka background ab original flat-cartoon animated scene hoga
 * — uploaded flat style jaisa, lekin apna original design, koi copied
 * character/art nahi. Premium par real HD stock + cinematic editing
 * rehta hai, isliye Normal vs Premium sach me alag dikhta hai.
 *
 * Free-server safe mechanism: 360x640 par 6-second ka SEAMLESS loop
 * (12fps, 72 PNG frame) pure JS rasterizer se banta hai (koi canvas
 * library nahi, sirf zlib PNG). Saari movement periodic hai (sin/wrap),
 * isliye loop bina jhatke chalta hai; ffmpeg use upscale karke poori
 * video duration tak loop karta hai. Ek baar ka kharcha ~1-3s CPU.
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const CW = 360; const CH = 640;
const LOOP_SECONDS = 6; const LOOP_FPS = 12;

// Theme scoring (owner review 27 Dec: "araam diya" ke "diya" shabd
// se chidiya kahani me mandir aa gaya tha). Ab: shabd-ginti se score,
// mandir sirf asli bhakti shabdon par (diya = jalaya hua deepak hi,
// verb "diya" nahi; "ram" sirf poora shabd, "araam" nahi), aur
// nature/home/city ke zyada shabd mandir ko hara sakte hain.
const THEME_RULES = [
  ['mandir', /\b(mandir|temple|bhagwan|bhakti|devotional|aarti|shiva|krishna|ram|hanuman|durga|ganesh|puja|prarthana|ghanti|bhajan|kirtan)\b|diya jal|deepak|दिया जल|दीपक|मंदिर|आरती|भक्ति/gi, 3],
  ['city', /\b(city|sheher|traffic|auto|rickshaw|road|sadak|market|bazaar|office|phone|mobile|tech|app|gadget|charging)\b/gi, 2],
  ['home', /\b(ghar|home|family|parivar|mummy|papa|maa|kitchen|khana|recipe|bachcha|child|school|fridge|cake|chai)\b/gi, 2],
  ['nature', /\b(nature|ped|tree|gaon|village|khet|farm|baarish|rain|nadi|river|pahad|mountain|garden|phool|flower|janwar|animal|kutta|dog|cat|billi|chidiya|pakshi|bird|titli|subah|dhoop|suraj)\b/gi, 2],
];
function detectTheme(text) {
  const s = String(text || '');
  let best = 'generic'; let bestScore = 0;
  for (const [theme, re, weight] of THEME_RULES) {
    const hits = (s.match(re) || []).length;
    const score = hits * weight;
    if (score > bestScore) { bestScore = score; best = theme; }
  }
  return best;
}

/* ---------------- chhota rasterizer (RGB buffer) ---------------- */
const rgb = (hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16)];
const lerpC = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * k));

class Canvas {
  // k = scale: design coords hamesha 360x640, Pro k=1.5 (540x960) par
  // wahi scene zyada saaf banta hai.
  constructor(k = 1, designW = CW, designH = CH) {
    this.k = k; this.designW = designW; this.designH = designH;
    this.W = Math.round(designW * k); this.H = Math.round(designH * k);
    this.buf = new Uint8Array(this.W * this.H * 3);
  }
  px(x, y, c, alpha = 1) {
    x |= 0; y |= 0;
    if (x < 0 || y < 0 || x >= this.W || y >= this.H) return;
    const i = (y * this.W + x) * 3;
    if (alpha >= 1) { this.buf[i] = c[0]; this.buf[i + 1] = c[1]; this.buf[i + 2] = c[2]; }
    else {
      this.buf[i] += (c[0] - this.buf[i]) * alpha;
      this.buf[i + 1] += (c[1] - this.buf[i + 1]) * alpha;
      this.buf[i + 2] += (c[2] - this.buf[i + 2]) * alpha;
    }
  }
  sky(top, mid, bot) {
    const T = rgb(top); const M = rgb(mid); const B = rgb(bot);
    for (let y = 0; y < this.H; y++) {
      const p = y / this.H;
      const c = p < 0.55 ? lerpC(T, M, p / 0.55) : lerpC(M, B, (p - 0.55) / 0.45);
      for (let x = 0; x < this.W; x++) {
        const i = (y * this.W + x) * 3;
        this.buf[i] = c[0]; this.buf[i + 1] = c[1]; this.buf[i + 2] = c[2];
      }
    }
  }
  rect(x, y, w, h, c, alpha = 1) {
    x *= this.k; y *= this.k; w *= this.k; h *= this.k;
    const x0 = Math.max(0, Math.floor(x)); const x1 = Math.min(this.W, Math.ceil(x + w));
    const y0 = Math.max(0, Math.floor(y)); const y1 = Math.min(this.H, Math.ceil(y + h));
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) this.px(xx, yy, c, alpha);
  }
  ellipse(cx, cy, rx, ry, c, alpha = 1) {
    cx *= this.k; cy *= this.k; rx *= this.k; ry *= this.k;
    const x0 = Math.max(0, Math.floor(cx - rx)); const x1 = Math.min(this.W - 1, Math.ceil(cx + rx));
    const y0 = Math.max(0, Math.floor(cy - ry)); const y1 = Math.min(this.H - 1, Math.ceil(cy + ry));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const dx = (x - cx) / rx; const dy = (y - cy) / ry;
      if (dx * dx + dy * dy <= 1) this.px(x, y, c, alpha);
    }
  }
  circle(cx, cy, r, c, alpha = 1) { this.ellipse(cx, cy, r, r, c, alpha); }
  polygon(ptsIn, c, alpha = 1) {
    const pts = ptsIn.map(([x, y]) => [x * this.k, y * this.k]);
    let minY = this.H; let maxY = 0;
    for (const [, y] of pts) { minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    minY = Math.max(0, Math.floor(minY)); maxY = Math.min(this.H - 1, Math.ceil(maxY));
    for (let y = minY; y <= maxY; y++) {
      const xs = [];
      for (let i = 0; i < pts.length; i++) {
        const [x1, y1] = pts[i]; const [x2, y2] = pts[(i + 1) % pts.length];
        if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
          xs.push(x1 + (y - y1) / (y2 - y1) * (x2 - x1));
        }
      }
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        for (let x = Math.ceil(xs[i]); x <= xs[i + 1]; x++) this.px(x, y, c, alpha);
      }
    }
  }
  line(x1, y1, x2, y2, w, c, alpha = 1) {
    x1 *= this.k; y1 *= this.k; x2 *= this.k; y2 *= this.k; w *= this.k;
    const steps = Math.max(2, Math.ceil(Math.hypot(x2 - x1, y2 - y1)));
    for (let i = 0; i <= steps; i++) {
      this.ellipse((x1 + (x2 - x1) * i / steps) / this.k, (y1 + (y2 - y1) * i / steps) / this.k, w / 2 / this.k, w / 2 / this.k, c, alpha);
    }
  }
}

/* ---------------- PNG encoder (zlib, koi dependency nahi) ---------------- */
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePng(canvas) {
  const W = canvas.W; const H = canvas.H;
  const raw = Buffer.alloc(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 3)] = 0;
    Buffer.from(canvas.buf.buffer, y * W * 3, W * 3)
      .copy(raw, y * (1 + W * 3) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 3 })), // halka deflate: kam CPU/RAM, PNG thoda bada (disk par hai)
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ---------------- deterministic seed ---------------- */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

/* ---------------- shared flat elements ---------------- */
function sun(cv, x, y, r, t, face = false) {
  for (let i = 0; i < 12; i++) {
    const ang = t * (Math.PI * 2 / LOOP_SECONDS) * 0.5 + i * Math.PI / 6;
    cv.polygon([[x, y],
      [x + (r * 2.5) * Math.cos(ang - 0.07), y + (r * 2.5) * Math.sin(ang - 0.07)],
      [x + (r * 2.5) * Math.cos(ang + 0.07), y + (r * 2.5) * Math.sin(ang + 0.07)]],
    rgb('#ffd76a'), 0.35);
  }
  cv.circle(x, y, r * 1.25, rgb('#ffdf8e'), 0.55);
  cv.circle(x, y, r, rgb('#ffc93c'));
  cv.circle(x, y, r * 0.78, rgb('#ffe29a'));
  if (face) {
    cv.circle(x - r * 0.3, y - r * 0.1, 3.4, rgb('#7a4a12'));
    cv.circle(x + r * 0.3, y - r * 0.1, 3.4, rgb('#7a4a12'));
    for (let i = 0; i <= 10; i++) {
      const a = Math.PI * (0.15 + 0.7 * i / 10);
      cv.circle(x + r * 0.42 * Math.cos(a), y + r * 0.18 + r * 0.3 * Math.sin(a), 2.6, rgb('#7a4a12'));
    }
    cv.circle(x - r * 0.52, y + r * 0.22, r * 0.16, rgb('#ff9d76'), 0.8);
    cv.circle(x + r * 0.52, y + r * 0.22, r * 0.16, rgb('#ff9d76'), 0.8);
  }
}
function cloud(cv, x, y, s, alpha = 0.92) {
  // Gole puffy badal — chapta disc nahi (owner review 27 Dec).
  const c = rgb('#ffffff');
  cv.circle(x - 30 * s, y + 4 * s, 17 * s, c, alpha);
  cv.circle(x - 12 * s, y - 8 * s, 23 * s, c, alpha);
  cv.circle(x + 10 * s, y - 12 * s, 26 * s, c, alpha);
  cv.circle(x + 30 * s, y + 3 * s, 18 * s, c, alpha);
  cv.ellipse(x, y + 10 * s, 42 * s, 13 * s, c, alpha);
}
function clouds(cv, t, seedItems) {
  for (const [x0, y, s, speed] of seedItems) {
    const x = ((x0 + t * speed) % (CW + 220)) - 110;
    cloud(cv, x, y, s);
  }
}
function birds(cv, t, items) {
  for (const [x0, y0, speed, ph] of items) {
    const x = ((x0 + t * speed) % (CW + 160)) - 80;
    const y = y0 + 9 * Math.sin(t * 2.1 + ph);
    const flap = Math.sin(t * 9 + ph) * 5;
    cv.line(x - 13, y - flap, x, y + 3, 3.4, rgb('#33415c'));
    cv.line(x, y + 3, x + 13, y - flap, 3.4, rgb('#33415c'));
  }
}
function hills(cv, baseY, c1, c2) {
  cv.ellipse(40, baseY + 90, 230, 120, rgb(c1));
  cv.ellipse(330, baseY + 100, 240, 130, rgb(c1));
  cv.ellipse(180, baseY + 150, 300, 140, rgb(c2));
  cv.rect(0, baseY + 120, CW, CH - baseY, rgb(c2));
}
function flowers(cv, items) {
  for (const [x, y, col] of items) {
    cv.line(x, y, x, y - 9, 2.4, rgb('#2e7d46'));
    for (let i = 0; i < 5; i++) {
      const a = i * Math.PI * 2 / 5;
      cv.circle(x + 5 * Math.cos(a), y - 12 + 5 * Math.sin(a), 4.2, rgb(col));
    }
    cv.circle(x, y - 12, 3.4, rgb('#ffd76a'));
  }
}
function particles(cv, t, items, col = '#ffe9a8') {
  for (const [x0, y0, speed, r, ph] of items) {
    const y = ((y0 - t * speed) % CH + CH) % CH;
    const x = x0 + 13 * Math.sin(t * 1.6 + ph);
    cv.circle(x, y, r, rgb(col), 0.45 + 0.4 * Math.sin(t * 3 + ph));
  }
}
function character(cv, x, groundY, s, t, shirt = '#ff5d73', skin = '#f2b183', girl = false) {
  const bob = Math.sin(t * Math.PI * 2 / LOOP_SECONDS * 2) * 3 * s;
  const hipY = groundY - 52 * s + bob;
  // legs + shoes
  cv.line(x - 8 * s, hipY, x - 11 * s, groundY - 4 * s, 10 * s, rgb('#33518c'));
  cv.line(x + 8 * s, hipY, x + 12 * s, groundY - 4 * s, 10 * s, rgb('#33518c'));
  cv.ellipse(x - 13 * s, groundY - 2 * s, 10 * s, 4.5 * s, rgb('#263238'));
  cv.ellipse(x + 14 * s, groundY - 2 * s, 10 * s, 4.5 * s, rgb('#263238'));
  // body (ladki ho toh dress)
  if (girl) cv.polygon([[x - 34 * s, hipY + 34 * s], [x + 34 * s, hipY + 34 * s],
    [x + 19 * s, hipY - 48 * s], [x - 19 * s, hipY - 48 * s]], rgb(shirt));
  else cv.polygon([[x - 24 * s, hipY + 6 * s], [x + 24 * s, hipY + 6 * s],
    [x + 19 * s, hipY - 48 * s], [x - 19 * s, hipY - 48 * s]], rgb(shirt));
  cv.ellipse(x, hipY - 48 * s, 19 * s, 8 * s, rgb(shirt));
  // arms: ek wave karta hai
  const wave = Math.sin(t * 6) * 0.5;
  cv.line(x - 20 * s, hipY - 42 * s, x - 38 * s, hipY - 8 * s, 9 * s, rgb(skin));
  cv.line(x + 20 * s, hipY - 42 * s,
    x + (38 + 10 * wave) * s, hipY - (78 + 8 * Math.cos(t * 6)) * s, 9 * s, rgb(skin));
  cv.circle(x + (38 + 10 * wave) * s, hipY - (78 + 8 * Math.cos(t * 6)) * s, 6.5 * s, rgb(skin));
  // head + hair + face
  const hy = hipY - 76 * s;
  if (girl) { // lambe baal peeche
    cv.rect(x - 27 * s, hy - 22 * s, 13 * s, 78 * s, rgb('#3a2a20'));
    cv.rect(x + 14 * s, hy - 22 * s, 13 * s, 78 * s, rgb('#3a2a20'));
  }
  cv.circle(x, hy, 24 * s, rgb(skin));
  cv.ellipse(x, hy - 13 * s, 24 * s, 15 * s, rgb('#3a2a20'));
  cv.ellipse(x, hy - 4 * s, 23 * s, 13 * s, rgb(skin));
  cv.circle(x - 8 * s, hy + 1 * s, 2.8 * s, rgb('#263238'));
  cv.circle(x + 8 * s, hy + 1 * s, 2.8 * s, rgb('#263238'));
  for (let i = 0; i <= 8; i++) {
    const a = Math.PI * (0.2 + 0.6 * i / 8);
    cv.circle(x + 9 * s * Math.cos(a), hy + 6 * s + 6 * s * Math.sin(a), 2 * s, rgb('#8a4b2a'));
  }
  cv.circle(x - 15 * s, hy + 8 * s, 5 * s, rgb('#ff9d9d'), 0.75);
  cv.circle(x + 15 * s, hy + 8 * s, 5 * s, rgb('#ff9d9d'), 0.75);
}
function tree(cv, x, groundY, s, t, ph = 0) {
  const sway = Math.sin(t * Math.PI * 2 / LOOP_SECONDS + ph) * 4 * s;
  cv.polygon([[x - 9 * s, groundY], [x + 9 * s, groundY],
    [x + 5 * s, groundY - 78 * s], [x - 5 * s, groundY - 78 * s]], rgb('#7a4a2a'));
  const cy = groundY - 118 * s;
  cv.circle(x + sway, cy, 46 * s, rgb('#2e9e5b'));
  cv.circle(x - 34 * s + sway, cy + 24 * s, 33 * s, rgb('#37b96a'));
  cv.circle(x + 34 * s + sway, cy + 24 * s, 33 * s, rgb('#279452'));
  cv.circle(x + sway, cy - 30 * s, 34 * s, rgb('#43c977'));
  for (const [dx, dy] of [[-22, -6], [14, 12], [28, -22], [-6, 26], [4, -38]]) {
    cv.circle(x + dx * s + sway, cy + dy * s, 5 * s, rgb('#ff5d73'));
  }
}

/* ---------------- themes ---------------- */
function tower(cv, cx, baseY, topY, halfBase, halfTop, fill, line) {
  const tiers = 8; const left = []; const right = [];
  for (let i = 0; i <= tiers; i++) {
    const p = i / tiers;
    const y = baseY + (topY - baseY) * p;
    const half = halfBase + (halfTop - halfBase) * Math.pow(p, 0.82);
    left.push([cx - half, y]); right.push([cx + half, y]);
  }
  cv.polygon([...left, ...right.reverse()], rgb(fill));
  for (let i = 1; i < tiers; i++) {
    const p = i / tiers;
    const y = baseY + (topY - baseY) * p;
    const half = halfBase + (halfTop - halfBase) * Math.pow(p, 0.82);
    cv.line(cx - half, y, cx + half, y, 2.4, rgb(line));
  }
  cv.circle(cx, topY - 7, 7, rgb('#ffc93c'));
  cv.line(cx, topY - 12, cx, topY - 30, 3, rgb('#ffc93c'));
  return [cx, topY - 30];
}
function flag(cv, x, y, t, ph) {
  const pts = [];
  for (let i = 0; i <= 6; i++) {
    pts.push([x + i * 7.5, y + 6 + Math.sin(t * 6 + ph + i * 1.1) * 3.4 * (i / 6)]);
  }
  cv.polygon([...pts.map(([px, py]) => [px, py - 8]),
    ...pts.reverse().map(([px, py]) => [px, py + 8])], rgb('#ff7a1a'));
}
function diya(cv, x, y, s, t, ph) {
  const flick = 0.85 + 0.15 * Math.sin(t * 11 + ph) + 0.08 * Math.sin(t * 23 + ph * 2);
  cv.circle(x, y - 10 * s, 26 * s * flick, rgb('#ffb347'), 0.30);
  cv.polygon([[x - 17 * s, y], [x + 17 * s, y], [x + 10 * s, y + 9 * s], [x - 10 * s, y + 9 * s]],
    rgb('#a8502a'));
  cv.ellipse(x, y, 17 * s, 4 * s, rgb('#c96a38'));
  const fh = 24 * s * flick;
  cv.polygon([[x - 7 * s, y - 2 * s], [x + 7 * s, y - 2 * s],
    [x + 2 * s * Math.sin(t * 9 + ph), y - 2 * s - fh]], rgb('#ff8c1a'));
  cv.polygon([[x - 3.6 * s, y - 2 * s], [x + 3.6 * s, y - 2 * s],
    [x, y - 2 * s - fh * 0.62]], rgb('#ffe9a8'));
}

function sceneMandir(cv, t, rnd, opts = {}) {
  cv.sky('#3b2a7a', '#c65d7b', '#ffb347');
  sun(cv, 180, 330 + 12 * Math.sin(t * Math.PI * 2 / LOOP_SECONDS), 46, t);
  clouds(cv, t, [[40, 90, 0.8, 14], [250, 150, 0.65, 10], [150, 60, 0.55, 18]]);
  birds(cv, t, [[20, 130, 34, 0], [90, 180, 28, 2.2], [0, 90, 40, 4.1]]);
  hills(cv, 430, '#5b3a7a', '#3c2757');
  const poles = [
    tower(cv, 92, 478, 300, 44, 11, '#8a3b4f', '#6e2c3e'),
    tower(cv, 268, 478, 300, 44, 11, '#8a3b4f', '#6e2c3e'),
    tower(cv, 180, 486, 196, 62, 13, '#a8445a', '#7e3247'),
  ];
  cv.rect(36, 478, 288, 34, rgb('#6e2c3e'));
  cv.rect(58, 452, 244, 28, rgb('#7e3247'));
  poles.forEach(([x, y], i) => flag(cv, x, y, t, i * 1.7));
  const flick = 0.88 + 0.12 * Math.sin(t * 7.3);
  cv.polygon([[156, 512], [156, 438], [180, 414], [204, 438], [204, 512]],
    rgb('#ffb347'), flick);
  cv.polygon([[166, 512], [166, 448], [180, 432], [194, 448], [194, 512]], rgb('#ffe9a8'));
  for (const [wx, wy] of [[92, 420], [268, 420], [140, 360], [220, 360], [180, 292]]) {
    cv.ellipse(wx, wy, 6, 9, rgb('#ffd76a'), 0.75 + 0.25 * Math.sin(t * 5 + wx));
  }
  cv.rect(0, 512, CW, CH - 512, rgb('#2c1c42'));
  for (let i = 0; i < 4; i++) {
    const y = 512 + i * 30; const half = 52 + i * 22;
    cv.polygon([[180 - half, y], [180 + half, y], [180 + half + 10, y + 30], [180 - half - 10, y + 30]],
      rgb('#453064'));
    cv.line(180 - half, y, 180 + half, y, 2.4, rgb('#ffb347'), 0.7);
  }
  [42, 104, 256, 318].forEach((x, i) => diya(cv, x, 548, 1, t, i * 1.3));
  [72, 180, 288].forEach((x, i) => diya(cv, x, 606, 1.45, t, i * 2.1 + 0.6));
  const petals = Array.from({ length: 26 }, () => [rnd() * CW, rnd() * CH, 5 + rnd() * 6, rnd() * 6.28]);
  for (const [x0, y0, size, ph] of petals) {
    const y = ((y0 + t * 42) % (CH + 40)) - 20;
    const x = x0 + 22 * Math.sin(t * 1.4 + ph);
    cv.ellipse(x, y, size * (0.4 + 0.6 * Math.abs(Math.sin(t * 2.4 + ph))), size * 0.5,
      rgb('#ff9d5c'), 0.9);
  }
  particles(cv, t, Array.from({ length: 46 }, () =>
    [rnd() * CW, rnd() * CH, 16 + rnd() * 30, 1.2 + rnd() * 2.2, rnd() * 6.28]));
}

function sceneCity(cv, t, rnd, opts = {}) {
  cv.sky('#7ec8f7', '#bfe8ff', '#fff3c4');
  sun(cv, 292, 96, 38, t, true);
  clouds(cv, t, [[60, 80, 0.9, 16], [220, 140, 0.7, 12], [130, 46, 0.6, 20]]);
  birds(cv, t, [[30, 150, 36, 1], [110, 110, 30, 3.4]]);
  const buildings = [
    [0, 250, 64, '#ff8fa3'], [58, 190, 58, '#ffd166'], [112, 282, 52, '#8ecae6'],
    [196, 222, 60, '#95d5b2'], [252, 168, 56, '#f4a261'], [304, 262, 62, '#b8b8ff'],
  ];
  for (const [x, top, w, col] of buildings) {
    cv.rect(x, top, w, 500 - top, rgb(col));
    cv.rect(x - 3, top - 10, w + 6, 12, rgb('#5a4a6a'));
    for (let wy = top + 22; wy < 478; wy += 34) {
      for (let wx = x + 10; wx < x + w - 12; wx += 22) {
        const on = Math.sin(t * 2 + wx * 1.7 + wy) > -0.2;
        cv.rect(wx, wy, 12, 16, rgb(on ? '#fff3b0' : '#dbeafe'));
      }
    }
  }
  cv.rect(0, 500, CW, 34, rgb('#9aa5b1'));           // footpath
  cv.rect(0, 534, CW, CH - 534, rgb('#3d405b'));     // road
  for (let i = 0; i < 6; i++) {
    const x = ((i * 84 - t * 130) % (CW + 90) + CW + 90) % (CW + 90) - 45;
    cv.rect(x, 584, 46, 8, rgb('#ffe66d'));
  }
  tree(cv, 36, 512, 0.62, t, 0.4);
  tree(cv, 330, 512, 0.58, t, 2.1);
  // auto rickshaw chalta hua (wrap = seamless)
  const ax = ((t / LOOP_SECONDS) * (CW + 240)) - 120;
  const ay = 548 + Math.abs(Math.sin(t * 14)) * 2;
  cv.polygon([[ax - 52, ay + 26], [ax - 46, ay - 22], [ax - 12, ay - 44],
    [ax + 30, ay - 44], [ax + 52, ay - 8], [ax + 56, ay + 26]], rgb('#2ec4b6'));
  cv.polygon([[ax - 38, ay - 20], [ax - 10, ay - 38], [ax + 24, ay - 38], [ax + 38, ay - 16],
    [ax + 38, ay + 8], [ax - 38, ay + 8]], rgb('#e0fbfc'));
  cv.rect(ax - 54, ay + 20, 112, 12, rgb('#1a936f'));
  cv.circle(ax + 48, ay + 12, 7, rgb('#ffe66d'));
  for (const wx of [ax - 34, ax + 36]) {
    cv.circle(wx, ay + 38, 15, rgb('#263238'));
    cv.circle(wx, ay + 38, 6.5, rgb('#cfd8dc'));
    const a = t * 9;
    cv.line(wx - 12 * Math.cos(a), ay + 38 - 12 * Math.sin(a),
      wx + 12 * Math.cos(a), ay + 38 + 12 * Math.sin(a), 3.4, rgb('#90a4ae'));
  }
  if (!opts.noCharacter) character(cv, 92, 522, 0.72, t, '#4361ee');
}

function sceneNature(cv, t, rnd, opts = {}) {
  cv.sky('#8fd8ff', '#c9f2ff', '#fff7cc');
  sun(cv, 66, 92, 40, t, true);
  clouds(cv, t, [[170, 80, 0.95, 14], [300, 150, 0.7, 11], [60, 180, 0.6, 17]]);
  birds(cv, t, [[40, 140, 38, 0.6], [140, 100, 32, 2.8], [220, 170, 42, 4.6]]);
  hills(cv, 380, '#7bc96f', '#4da653');
  // gaon ka raasta (owner rule: bina matlab paani/nadi nahi —
  // paani sirf jab kahani bole, nature theme apne aap nadi nahi)
  cv.polygon([[128, 640], [196, 470], [232, 470], [286, 640]], rgb('#e8d8b8'));
  for (let i = 0; i < 7; i++) {
    const p = ((i / 7) + t / LOOP_SECONDS) % 1;
    const y = 478 + p * 152; const half = 12 + p * 44;
    cv.line(214 - half * 0.55, y, 214 + half * 0.55, y, 3.4, rgb('#c9b183'), 0.85);
  }
  tree(cv, 66, 540, 1.25, t, 0);
  tree(cv, 316, 556, 0.95, t, 1.9);
  tree(cv, 262, 500, 0.6, t, 3.7);
  flowers(cv, Array.from({ length: 20 }, () =>
    [rnd() * CW, 540 + rnd() * 92, ['#ff5d73', '#ffd166', '#c77dff', '#ff9e5c'][Math.floor(rnd() * 4)]]));
  // titliyan
  for (let i = 0; i < 4; i++) {
    const ph = i * 1.9;
    const x = 90 + i * 62 + 30 * Math.sin(t * 1.3 + ph);
    const y = 330 + 42 * Math.sin(t * 2.2 + ph) + i * 26;
    const flap = 0.35 + 0.65 * Math.abs(Math.sin(t * 13 + ph));
    const col = ['#ff5d73', '#c77dff', '#ffd166', '#4cc9f0'][i];
    cv.ellipse(x - 10 * flap, y, 11 * flap, 7, rgb(col));
    cv.ellipse(x + 10 * flap, y, 11 * flap, 7, rgb(col));
    cv.ellipse(x, y, 3, 8, rgb('#3a2a20'));
  }
  if (!opts.noCharacter) character(cv, 150, 606, 0.9, t, '#2ec4b6');
}

function sceneHome(cv, t, rnd, opts = {}) {
  cv.sky('#ffd9a0', '#ffeecf', '#fff7e0');
  sun(cv, 306, 88, 36, t, true);
  clouds(cv, t, [[70, 76, 0.85, 13], [210, 140, 0.65, 10]]);
  birds(cv, t, [[50, 150, 34, 1.4], [150, 110, 30, 3.9]]);
  hills(cv, 420, '#8fd07a', '#5da653');
  // ghar
  cv.rect(84, 330, 192, 180, rgb('#fff1d6'));
  cv.polygon([[62, 336], [180, 226], [298, 336]], rgb('#e4572e'));
  cv.polygon([[86, 336], [180, 250], [274, 336]], rgb('#f27059'));
  cv.rect(238, 252, 26, 52, rgb('#b08968'));   // chimney
  for (let i = 0; i < 4; i++) {
    const p = ((i / 4) + t / LOOP_SECONDS) % 1;
    cv.circle(251 + 16 * Math.sin(p * 9), 244 - p * 92, 8 + p * 17,
      rgb('#ffffff'), 0.75 * (1 - p));
  }
  cv.polygon([[158, 510], [158, 420], [180, 402], [202, 420], [202, 510]], rgb('#8a4b2a'));
  cv.circle(194, 462, 4, rgb('#ffd76a'));
  for (const wx of [108, 222]) {
    cv.rect(wx, 372, 42, 46, rgb('#ffe9a8'));
    cv.line(wx + 21, 372, wx + 21, 418, 4, rgb('#8a4b2a'));
    cv.line(wx, 395, wx + 42, 395, 4, rgb('#8a4b2a'));
    cv.rect(wx - 4, 368, 50, 6, rgb('#8a4b2a'));
  }
  cv.circle(180, 322, 17, rgb('#ffe9a8'));
  cv.circle(180, 322, 17, rgb('#8a4b2a'), 0); // ring illusion: chhota circle upar
  cv.circle(180, 322, 12, rgb('#fff7e0'));
  // raasta + baad (fence)
  cv.polygon([[158, 640], [172, 510], [188, 510], [212, 640]], rgb('#e8d8b8'));
  for (let x = 14; x < CW - 10; x += 30) {
    if (x > 140 && x < 215) continue;
    cv.rect(x, 516, 7, 40, rgb('#ffffff'));
    cv.polygon([[x - 1, 518], [x + 3.5, 506], [x + 8, 518]], rgb('#ffffff'));
  }
  cv.rect(8, 530, 132, 6, rgb('#ffffff')); cv.rect(220, 530, 132, 6, rgb('#ffffff'));
  tree(cv, 44, 540, 0.95, t, 0.8);
  tree(cv, 322, 548, 0.8, t, 2.6);
  flowers(cv, Array.from({ length: 16 }, () =>
    [rnd() * CW, 566 + rnd() * 66, ['#ff5d73', '#ffd166', '#c77dff'][Math.floor(rnd() * 3)]]));
  if (!opts.noCharacter) character(cv, 252, 612, 0.92, t, '#ff5d73');
}

function sceneGeneric(cv, t, rnd, opts = {}) {
  cv.sky('#aee7ff', '#dff7ff', '#fff3c4');
  // indradhanush
  const cols = ['#ff5d73', '#ff9e5c', '#ffd166', '#7bc96f', '#4cc9f0', '#c77dff'];
  cols.forEach((col, i) => cv.circle(180, 470, 252 - i * 17, rgb(col), 0.85));
  cv.circle(180, 470, 252 - cols.length * 17, rgb('#dff7ff'));
  sun(cv, 62, 84, 38, t, true);
  clouds(cv, t, [[210, 86, 0.9, 15], [96, 168, 0.65, 11], [300, 190, 0.6, 18]]);
  birds(cv, t, [[60, 150, 36, 2.4], [180, 110, 32, 5.1]]);
  hills(cv, 420, '#7bc96f', '#4da653');
  // gubbare upar jaate hue (wrap)
  const balloonCols = ['#ff5d73', '#ffd166', '#4cc9f0', '#c77dff', '#2ec4b6'];
  for (let i = 0; i < 5; i++) {
    const p = ((i / 5) + t / LOOP_SECONDS) % 1;
    const x = 52 + i * 64 + 16 * Math.sin(t * 1.8 + i * 2);
    const y = 600 - p * 560;
    cv.ellipse(x, y, 21, 26, rgb(balloonCols[i]));
    cv.ellipse(x - 7, y - 9, 7, 10, rgb('#ffffff'), 0.55);
    cv.polygon([[x - 4, y + 25], [x + 4, y + 25], [x, y + 34]], rgb(balloonCols[i]));
    cv.line(x, y + 34, x + 5 * Math.sin(t * 3 + i), y + 58, 2, rgb('#5a4a6a'));
  }
  tree(cv, 42, 556, 0.85, t, 1.2);
  tree(cv, 322, 562, 0.75, t, 3.1);
  flowers(cv, Array.from({ length: 18 }, () =>
    [rnd() * CW, 552 + rnd() * 80, ['#ff5d73', '#ffd166', '#ffffff'][Math.floor(rnd() * 3)]]));
  if (!opts.noCharacter) character(cv, 180, 618, 1.05, t, '#ff8c42');
  particles(cv, t, Array.from({ length: 34 }, () =>
    [rnd() * CW, rnd() * CH, 14 + rnd() * 26, 1.4 + rnd() * 2.4, rnd() * 6.28]), '#ffffff');
}


/* ---- CARTOON SCRIPT-MATCH (owner 27 Dec: "cartoon script match
 * karo") — pehle cartoon ek hi loop tha: chidiya kahani me bhi sirf
 * ped-raasta-ladka, har line par wahi frame. Ab har script line ka
 * apna scene: line ka hero prop zameen par saaf, character ladki/
 * ladka script ke hisab se, theme background ke peeche. ---- */
const PROP_RULES = [
  ['water_bowl', /paani pilaya|pani pilaya|paani diya|water bowl|katora/i],
  ['bird', /\b(chidiya|pakshi|bird|sparrow|tota|kabootar)\b|चिड़िया/i],
  ['fridge', /\b(fridge|refrigerator)\b/i],
  ['cake', /\b(cake|janamdin|birthday)\b/i],
  ['empty_box', /khaali dabba|khali dabba|empty box/i],
  ['chai', /\b(chai|tea)\b|चाय/i],
  ['phone', /\b(phone|mobile|smartphone|restart|setting|apps?|otp)\b/i],
  ['temple', /\b(mandir|temple|aarti|bhagwan|puja)\b|मंदिर/i],
  ['diya', /diya jal|deepak|दिया जल|दीपक/i],
  ['rainbow', /indradhanush|rainbow|saat rang/i],
  ['umbrella_rain', /\b(baarish|rain|chhata|umbrella)\b|बारिश/i],
  ['cycle', /\b(cycle|bicycle)\b/i],
  ['car', /\b(car|gaadi|gadi)\b/i],
  ['train', /\b(train|rail)\b/i],
  ['money', /\b(paisa|paise|money|rupee|rupaye|salary)\b/i],
  ['gift', /\b(gift|tohfa|uphaar)\b/i],
  ['school_book', /\b(school|kitaab|kitab|book|padhai|exam)\b/i],
  ['laptop_office', /\b(laptop|office|computer|job|naukri)\b/i],
  ['letter', /\b(chitthi|letter|khat)\b/i],
  ['trophy', /\b(trophy|jeet|winner|prize)\b/i],
  ['clock', /\b(ghadi|clock|time|samay)\b/i],
  ['health', /\b(doctor|hospital|dard|pain|sehat)\b/i],
  ['food_plate', /\b(khana|food|tiffin|roti|sabzi)\b/i],
  ['heart', /\b(pyaar|pyar|dil|love|mohabbat)\b/i],
  ['sun_morning', /\b(subah|suraj|sunrise|dhoop)\b/i],
  ['moon_night', /\b(raat|chaand|moon|taare)\b/i],
  ['tree_nature', /\b(ped|tree|gaon|village|khet)\b/i],
  ['home', /\b(ghar|home|maa|mummy|papa|family)\b/i],
];
const GENERIC_CARTOON_PROPS = new Set(['tree_nature', 'home', 'sun_morning']);
function detectCartoonProp(line) {
  const text = String(line || '');
  for (const [prop, re] of PROP_RULES) if (re.test(text)) return prop;
  return null;
}
const isGirlStory = (text) =>
  /\b(meera|ladki|girl|maa|mummy|behen|didi|aurat|mahila|rani|priya|anjali|kavita|sunita|rekha|pooja|neha|simran|rani)\b/i
    .test(String(text || ''));

/** Hero prop flat cartoon style me, zameen par grounded. */
function drawCartoonProp(cv, prop, cx, groundY, t) {
  const bob = Math.sin(t * Math.PI * 2 / LOOP_SECONDS * 2) * 3;
  cv.ellipse(cx, groundY + 6, 58, 10, rgb('#000000'), 0.18); // shadow
  const R = (x, y, w, h, c, a = 1) => cv.rect(cx + x, groundY + y + bob, w, h, rgb(c), a);
  const C = (x, y, r, c, a = 1) => cv.circle(cx + x, groundY + y + bob, r, rgb(c), a);
  const E = (x, y, rx, ry, c, a = 1) => cv.ellipse(cx + x, groundY + y + bob, rx, ry, rgb(c), a);
  const P = (pts, c, a = 1) => cv.polygon(pts.map(([x, y]) => [cx + x, groundY + y + bob]), rgb(c), a);
  const L = (x1, y1, x2, y2, w, c, a = 1) =>
    cv.line(cx + x1, groundY + y1 + bob, cx + x2, groundY + y2 + bob, w, rgb(c), a);
  if (prop === 'bird') {
    const flap = Math.sin(t * 9) * 14;
    E(0, -34, 40, 29, '#38bdf8'); C(34, -62, 21, '#7dd3fc');
    P([[52, -64], [76, -56], [50, -48]], '#f59e0b');
    C(38, -68, 4, '#0f172a');
    P([[-4, -44], [-50, -72 - flap], [-30, -14]], '#2563eb'); // pankh
    L(-40, -18, -66, -2, 8, '#1d4ed8');
    L(-6, -8, -6, 0, 4, '#f59e0b'); L(14, -8, 14, 0, 4, '#f59e0b');
  } else if (prop === 'water_bowl') {
    E(0, -12, 54, 20, '#0369a1'); E(0, -18, 46, 15, '#38bdf8');
    E(0, -20, 34, 10, '#bae6fd');
    for (let i = 0; i < 4; i++) {
      const dy = ((t * 46 + i * 22) % 70);
      C(-28 + i * 18, -92 + dy, 4.5, '#7dd3fc', 0.9);
    }
    // katora ke paas chhoti chidiya — paani pilane wali kahani saaf
    E(-64, -20, 24, 17, '#38bdf8'); C(-44, -38, 13, '#7dd3fc');
    P([[-32, -40], [-18, -35], [-32, -30]], '#f59e0b'); C(-41, -42, 3, '#0f172a');
  } else if (prop === 'fridge') {
    R(-34, -132, 68, 132, '#334155'); R(-29, -127, 58, 122, '#e2e8f0');
    R(-29, -127, 58, 40, '#cbd5e1'); L(-29, -87, 29, -87, 4, '#64748b');
    R(18, -112, 5, 28, '#475569'); R(18, -70, 5, 34, '#475569');
    C(-12, -106, 7, '#fca5a5'); C(8, -106, 7, '#fde68a');
  } else if (prop === 'cake') {
    E(0, -6, 54, 11, '#f8fafc');
    R(-40, -42, 80, 36, '#92400e'); R(-40, -42, 80, 12, '#fbcfe8');
    R(-31, -74, 62, 34, '#b45309'); R(-31, -74, 62, 11, '#fdf2f8');
    for (const fx of [-18, 0, 18]) {
      R(fx - 2.5, -98, 5, 24, '#38bdf8');
      E(fx, -106 + Math.sin(t * 9 + fx) * 2, 5, 9, '#f59e0b');
    }
  } else if (prop === 'empty_box') {
    P([[-42, -52], [42, -52], [32, 0], [-32, 0]], '#d97706');
    P([[-42, -52], [-62, -82], [-24, -88], [-12, -58]], '#f59e0b');
    P([[42, -52], [62, -82], [24, -88], [12, -58]], '#fbbf24');
    E(0, -54, 38, 10, '#78350f');
    L(14, -78, 40, -34, 6, '#cbd5e1'); E(11, -84, 10, 13, '#e2e8f0');
  } else if (prop === 'chai') {
    E(0, -4, 46, 10, '#f8fafc');
    P([[-38, -58], [38, -58], [28, -6], [-28, -6]], '#ffffff');
    E(0, -58, 38, 10, '#b45309');
    for (let i = 0; i < 12; i++) {
      const a = -1.2 + i / 11 * 2.4;
      C(40 + Math.cos(a) * 16, -34 + Math.sin(a) * 22, 4.5, '#e2e8f0');
    }
    for (const sx of [-18, 4]) for (let i = 0; i < 5; i++)
      C(sx + Math.sin(t * 4 + i + sx) * 5, -82 - i * 10, 4.5 - i * 0.4, '#ffffff', 0.55);
  } else if (prop === 'phone') {
    R(-30, -138, 60, 138, '#0f172a'); R(-25, -124, 50, 108, '#38bdf8');
    C(0, -8, 6, '#334155');
    const cols = ['#ef4444', '#22c55e', '#f59e0b', '#a855f7', '#ec4899', '#14b8a6'];
    cols.forEach((c, i) => R(-19 + (i % 3) * 15, -112 + Math.floor(i / 3) * 26, 12, 12, c));
    R(-19, -48, 38, 8, '#ffffff', 0.9);
  } else if (prop === 'temple' || prop === 'diya') {
    if (prop === 'temple') {
      R(-46, -52, 92, 52, '#f59e0b'); R(-35, -88, 70, 38, '#fbbf24');
      P([[-27, -88], [0, -142], [27, -88]], '#dc2626'); C(0, -148, 6, '#facc15');
      R(-12, -38, 24, 38, '#78350f');
    }
    diya(cv, cx, groundY - 6 + bob, 1.5, t, 0.7);
  } else if (prop === 'rainbow') {
    const cols = ['#ef4444', '#f97316', '#facc15', '#22c55e', '#38bdf8', '#a855f7'];
    cols.forEach((col, i) => {
      const r = 78 - i * 10;
      for (let a = 0; a <= 20; a++) {
        const ang = Math.PI * a / 20;
        C(Math.cos(ang) * r, -Math.sin(ang) * r, 5.5, col, 0.95);
      }
    });
    C(-78, -4, 17, '#ffffff'); C(78, -4, 17, '#ffffff');
  } else if (prop === 'umbrella_rain') {
    for (let i = 0; i < 20; i++) {
      const rx = -66 + (i * 29) % 132;
      const ry = -150 + ((i * 41 + t * 110) % 150);
      L(rx, ry, rx - 4, ry + 16, 3, '#7dd3fc', 0.85);
    }
    P([[-60, -78], [-30, -118], [0, -128], [30, -118], [60, -78],
      [30, -88], [0, -78], [-30, -88]], '#dc2626');
    L(0, -128, 0, -16, 6, '#334155');
  } else if (prop === 'cycle') {
    for (const px of [-38, 38]) {
      for (let i = 0; i < 16; i++) {
        const a = i / 16 * Math.PI * 2;
        C(px + Math.cos(a) * 24, -24 + Math.sin(a) * 24, 4, '#1f2937');
      }
      C(px, -24, 6, '#64748b');
    }
    L(-38, -24, -6, -68, 6, '#dc2626'); L(-6, -68, 28, -62, 6, '#dc2626');
    L(28, -62, 38, -24, 6, '#dc2626'); L(-20, -82, 4, -82, 7, '#1f2937');
  } else if (prop === 'car' || prop === 'train') {
    if (prop === 'car') {
      R(-60, -44, 120, 38, '#2563eb');
      P([[-36, -44], [-18, -78], [28, -78], [46, -44]], '#3b82f6');
      R(-14, -72, 20, 24, '#bae6fd'); R(12, -72, 20, 24, '#bae6fd');
      for (const px of [-36, 36]) { C(px, -6, 16, '#111827'); C(px, -6, 7, '#d1d5db'); }
    } else {
      R(-62, -84, 124, 64, '#2563eb'); R(-62, -84, 124, 18, '#1e40af');
      for (let i = 0; i < 4; i++) R(-50 + i * 29, -74, 20, 22, '#bae6fd');
      for (const px of [-38, 0, 38]) C(px, -10, 13, '#1f2937');
      L(-70, 2, 70, 2, 5, '#475569');
    }
  } else if (prop === 'money') {
    R(-54, -78, 108, 56, '#15803d'); R(-47, -71, 94, 42, '#22c55e');
    C(0, -50, 19, '#bbf7d0'); C(0, -50, 13, '#16a34a');
    for (const px of [-32, 0, 32]) { C(px, -12, 14, '#facc15'); C(px, -12, 9, '#fde68a'); }
  } else if (prop === 'gift') {
    R(-42, -58, 84, 58, '#7c3aed'); R(-49, -82, 98, 26, '#9333ea');
    R(-7, -82, 14, 82, '#facc15');
    E(-19, -96, 19, 11, '#f472b6'); E(19, -96, 19, 11, '#f472b6'); C(0, -92, 9, '#db2777');
  } else if (prop === 'school_book') {
    P([[-52, -92], [0, -104], [0, -8], [-52, -20]], '#ffffff');
    P([[52, -92], [0, -104], [0, -8], [52, -20]], '#fef3c7');
    for (let i = 0; i < 4; i++) {
      L(-42, -78 + i * 16, -10, -84 + i * 16, 3.5, '#64748b');
      L(10, -84 + i * 16, 42, -78 + i * 16, 3.5, '#64748b');
    }
  } else if (prop === 'laptop_office') {
    R(-50, -104, 100, 68, '#1f2937'); R(-43, -97, 86, 54, '#38bdf8');
    R(-34, -86, 68, 10, '#ffffff', 0.9); R(-34, -66, 46, 8, '#ffffff', 0.75);
    P([[-60, -34], [60, -34], [50, -12], [-50, -12]], '#475569');
  } else if (prop === 'letter') {
    R(-56, -92, 112, 72, '#ffffff');
    P([[-56, -92], [0, -44], [56, -92]], '#fda4af');
    C(0, -52, 12, '#e11d48');
  } else if (prop === 'trophy') {
    P([[-36, -118], [36, -118], [27, -52], [-27, -52]], '#facc15');
    R(-8, -52, 16, 28, '#eab308'); R(-29, -24, 58, 14, '#92400e');
    C(0, -88, 13, '#fff7ed');
  } else if (prop === 'clock') {
    C(0, -64, 54, '#ffffff'); C(0, -64, 47, '#f8fafc');
    const ha = t * 0.5 - Math.PI / 2; const ma = t * 2.2 - Math.PI / 2;
    L(0, -64, Math.cos(ha) * 24, -64 + Math.sin(ha) * 24, 7, '#1f2937');
    L(0, -64, Math.cos(ma) * 38, -64 + Math.sin(ma) * 38, 5, '#dc2626');
    C(0, -64, 7, '#dc2626');
  } else if (prop === 'health') {
    R(-46, -122, 92, 112, '#ffffff');
    R(-13, -100, 26, 68, '#dc2626'); R(-34, -79, 68, 26, '#dc2626');
  } else if (prop === 'food_plate') {
    E(0, -14, 58, 18, '#f8fafc'); E(0, -19, 46, 14, '#e2e8f0');
    C(-21, -30, 19, '#f59e0b'); C(20, -33, 21, '#dc2626'); C(0, -44, 17, '#facc15');
  } else if (prop === 'heart') {
    const sc = 1 + Math.sin(t * 4) * 0.06;
    C(-23 * sc, -84, 27 * sc, '#e11d48'); C(23 * sc, -84, 27 * sc, '#e11d48');
    P([[-47 * sc, -74], [47 * sc, -74], [0, -8]], '#e11d48');
  } else if (prop === 'sun_morning') {
    sun(cv, cx, groundY - 104 + bob, 40, t, true);
  } else if (prop === 'moon_night') {
    C(0, -104, 44, '#f8fafc'); C(20, -118, 38, '#7ec8f7');
  } else if (prop === 'tree_nature') {
    tree(cv, cx, groundY, 1.05, t, 0.5);
  } else if (prop === 'home') {
    R(-46, -72, 92, 72, '#fff1d6');
    P([[-56, -72], [0, -126], [56, -72]], '#e4572e');
    R(-13, -42, 26, 42, '#92400e');
    R(-38, -56, 20, 20, '#bae6fd'); R(20, -56, 20, 20, '#bae6fd');
  } else { // lightbulb generic
    C(0, -84, 38, '#fde68a'); R(-14, -48, 28, 10, '#64748b');
    R(-10, -36, 20, 12, '#334155');
  }
  return 1;
}

/** Har line ka cartoon scene plan: prop + theme + girl/boy. */
function planCartoonScenes({ title, lines } = {}) {
  const clean = (lines && lines.length ? lines : [title || 'GOD AI'])
    .map((l) => String(l || '').trim()).filter(Boolean).slice(0, 6);
  const girl = isGirlStory(`${title || ''} ${clean.join(' ')}`);
  let lastProp = null;
  const scenes = clean.map((line, i) => {
    const prop = detectCartoonProp(line) || lastProp || 'tree_nature';
    lastProp = prop;
    return { line, lineStart: i, lineEnd: i, prop,
      theme: detectTheme(line) !== 'generic'
        ? detectTheme(line) : detectTheme(`${title || ''} ${clean.join(' ')}`),
      girl, matched: !!detectCartoonProp(line)
        && !GENERIC_CARTOON_PROPS.has(prop),
      shotScale: [1, 1.14, 1.05, 1.22, 1.08, 1.16][i % 6],
      shotFocusY: [0.6, 0.68, 0.62, 0.72, 0.64, 0.7][i % 6] };
  });
  return { scenes, girl,
    scriptMatch: { scenes: scenes.length,
      matchedScenes: scenes.filter((x) => x.matched).length,
      distinctProps: [...new Set(scenes.map((x) => x.prop))] } };
}

const SCENES = { mandir: sceneMandir, city: sceneCity, nature: sceneNature,
  home: sceneHome, generic: sceneGeneric };

/** Pro overlay: wahi flat scene, lekin light effects + particles.
 * Owner instruction: Pro = usi ka better animated version — animated
 * background, light effects, zoom, particles, better voice/music
 * (voice/music render.js ki premium chain se aata hai). */
function proOverlay(cv, theme, t, seed) {
  const rnd = mulberry32(seed + 777);
  const sunPos = { mandir: [180, 330], city: [292, 96], nature: [66, 92],
    home: [306, 88], generic: [62, 84] }[theme] || [180, 200];
  // ghumti light rays (halki, scene ke upar)
  for (let i = 0; i < 12; i++) {
    const ang = t * (Math.PI * 2 / LOOP_SECONDS) * 0.5 + i * Math.PI / 6;
    cv.polygon([sunPos,
      [sunPos[0] + 520 * Math.cos(ang - 0.045), sunPos[1] + 520 * Math.sin(ang - 0.045)],
      [sunPos[0] + 520 * Math.cos(ang + 0.045), sunPos[1] + 520 * Math.sin(ang + 0.045)]],
    rgb('#ffe9a8'), 0.10 + 0.04 * Math.sin(t * 2 + i));
  }
  // sun glow pulse
  cv.circle(sunPos[0], sunPos[1], 74 + 8 * Math.sin(t * 2.4), rgb('#ffdf8e'), 0.20);
  cv.circle(sunPos[0], sunPos[1], 48, rgb('#ffeec2'), 0.22);
  // sunehri particles zyada + sparkles
  particles(cv, t, Array.from({ length: 90 }, () =>
    [rnd() * CW, rnd() * CH, 20 + rnd() * 42, 1.1 + rnd() * 2.6, rnd() * 6.28]));
  for (let i = 0; i < 22; i++) {
    const x = rnd() * CW; const y = rnd() * CH; const ph = rnd() * 6.28;
    const a = Math.max(0, Math.sin(t * 3.2 + ph));
    if (a < 0.35) continue;
    const r = 3 + 6 * a;
    cv.line(x - r, y, x + r, y, 1.8, rgb('#ffffff'), 0.75 * a);
    cv.line(x, y - r, x, y + r, 1.8, rgb('#ffffff'), 0.75 * a);
    cv.circle(x, y, 2, rgb('#fff7d6'), 0.9 * a);
  }
  // vignette corners (cinematic feel)
  for (const [x, y] of [[0, 0], [CW, 0], [0, CH], [CW, CH]]) {
    cv.circle(x, y, 190, rgb('#1a0b2e'), 0.16);
    cv.circle(x, y, 120, rgb('#1a0b2e'), 0.16);
  }
}

/** Periodic zoom (seamless): 1.00 -> 1.07 -> 1.00, centre crop bilinear. */
function zoomCanvas(cv, zoom) {
  if (zoom <= 1.001) return cv;
  const out = new Canvas(cv.k, cv.designW, cv.designH);
  const W = cv.W; const H = cv.H;
  const cw = W / zoom; const ch = H / zoom;
  const x0 = (W - cw) / 2; const y0 = (H - ch) / 2;
  for (let y = 0; y < H; y++) {
    const sy = y0 + (y / H) * ch;
    const y1 = Math.min(H - 1, Math.floor(sy)); const y2 = Math.min(H - 1, y1 + 1);
    const fy = sy - y1;
    for (let x = 0; x < W; x++) {
      const sx = x0 + (x / W) * cw;
      const x1 = Math.min(W - 1, Math.floor(sx)); const x2 = Math.min(W - 1, x1 + 1);
      const fx = sx - x1;
      const oi = (y * W + x) * 3;
      for (let c = 0; c < 3; c++) {
        const top = cv.buf[(y1 * W + x1) * 3 + c] * (1 - fx) + cv.buf[(y1 * W + x2) * 3 + c] * fx;
        const bot = cv.buf[(y2 * W + x1) * 3 + c] * (1 - fx) + cv.buf[(y2 * W + x2) * 3 + c] * fx;
        out.buf[oi + c] = top * (1 - fy) + bot * fy;
      }
    }
  }
  return out;
}

/** Ek frame banao (t loop ke andar ka second). pro=true par wahi scene
 * 540x960 par light/particles/zoom ke saath. Test ke liye export. */
function drawFrame(theme, t, seed = 1, opts = {}) {
  const pro = !!opts.pro;
  const landscape = !!opts.landscape;
  const cv = new Canvas(pro ? 1.5 : 1, landscape ? 640 : CW, landscape ? 360 : CH);
  if (landscape) {
    // ASLI LANDSCAPE (owner 27 Dec: "longform crop nahi, asli
    // landscape banao") — 640x360 design canvas par scene banta hai,
    // vertical frame ko kaat-kheench kar nahi. Aasmaan, pahadi, ped,
    // raasta poori chaudai me; character left, hero prop right.
    const tt0 = ((t % LOOP_SECONDS) + LOOP_SECONDS) % LOOP_SECONDS;
    const rnd0 = mulberry32(seed);
    cv.sky('#8fd8ff', '#c9f2ff', '#fff7cc');
    sun(cv, 84, 64, 34, tt0, true);
    clouds(cv, tt0, [[260, 56, 0.9, 14], [480, 96, 0.7, 11], [120, 120, 0.6, 17]]);
    birds(cv, tt0, [[180, 92, 36, 0.6], [380, 70, 32, 2.8], [520, 120, 40, 4.6]]);
    hills(cv, 238, '#7bc96f', '#4da653');
    cv.rect(0, 286, 640, 74, rgb('#58a85e'));
    cv.polygon([[250, 360], [300, 286], [348, 286], [430, 360]], rgb('#e8d8b8'));
    tree(cv, 70, 322, 0.92, tt0, 0);
    tree(cv, 566, 330, 0.82, tt0, 1.9);
    tree(cv, 470, 306, 0.55, tt0, 3.7);
    flowers(cv, Array.from({ length: 22 }, () =>
      [rnd0() * 640, 316 + rnd0() * 40,
        ['#ff5d73', '#ffd166', '#c77dff', '#ff9e5c'][Math.floor(rnd0() * 4)]]));
    if (opts.prop && !['sun_morning', 'moon_night'].includes(opts.prop)) drawCartoonProp(cv, opts.prop, 452, 342, tt0);
    character(cv, 196, 348, 0.98, tt0, opts.shirt || '#db2777',
      '#f2b183', !!opts.girl);
    if (pro) proOverlay(cv, 'nature', tt0, seed);
    return cv;
  }
  const fn = SCENES[theme] || SCENES.generic;
  const tt = ((t % LOOP_SECONDS) + LOOP_SECONDS) % LOOP_SECONDS;
  // har frame same rnd sequence: seed se positions stable rehte hain
  fn(cv, tt, mulberry32(seed), { noCharacter: !!opts.prop });
  if (opts.prop) {
    // Script-match: hero prop right side zameen par, character left.
    // Suraj/chand aasmaan me pehle se hai — zameen par dusra nahi.
    if (!['sun_morning', 'moon_night'].includes(opts.prop)) {
      drawCartoonProp(cv, opts.prop, 248, 606, tt);
    }
    character(cv, 96, 618, 1.02, tt, opts.shirt || '#db2777',
      '#f2b183', !!opts.girl);
  }
  if (!pro) return cv;
  proOverlay(cv, SCENES[theme] ? theme : 'generic', tt, seed);
  const zoom = 1 + 0.07 * (0.5 - 0.5 * Math.cos(tt / LOOP_SECONDS * Math.PI * 2));
  return zoomCanvas(cv, zoom);
}

/** 6s seamless loop ke PNG frames likho; ffmpeg image2 pattern return.
 * Normal: 360x640 @12fps. Pro: 540x960 @15fps + light/particles/zoom. */
async function generateCartoonLoop({ dir, id, theme = 'generic', seed = 1, pro = false } = {}) {
  const outDir = path.join(dir, `cartoon-${id}`);
  fs.mkdirSync(outDir, { recursive: true });
  const fps = pro ? 15 : LOOP_FPS;
  const frames = LOOP_SECONDS * fps;
  for (let i = 0; i < frames; i++) {
    const cv = drawFrame(theme, i / fps, seed, { pro });
    await fs.promises.writeFile(
      path.join(outDir, `f-${String(i).padStart(3, '0')}.png`), encodePng(cv));
    // Health-hang fix: frame rasterize/PNG sync CPU hai. Har 2 frame par
    // event loop ko saans do, warna render ke dauraan /health (aur baaki
    // API) poori generation tak atka rehta tha.
    if (i % 2 === 1) await new Promise((r) => setImmediate(r));
  }
  return { dir: outDir, pattern: path.join(outDir, 'f-%03d.png'),
    frames, fps, seconds: LOOP_SECONDS, pro: !!pro,
    width: pro ? 540 : CW, height: pro ? 960 : CH,
    theme: SCENES[theme] ? theme : 'generic' };
}

async function generateCartoonScenes({ dir, id, plan, seed = 1, pro = false, landscape = false } = {}) {
  const outDir = path.join(dir, `cartoon-scenes-${id}`);
  fs.mkdirSync(outDir, { recursive: true });
  const fps = pro ? 15 : LOOP_FPS;
  const frames = LOOP_SECONDS * fps;
  const scenes = [];
  for (let si = 0; si < plan.scenes.length; si++) {
    const sc = plan.scenes[si];
    const sceneDir = path.join(outDir, `s${si}`);
    fs.mkdirSync(sceneDir, { recursive: true });
    for (let i = 0; i < frames; i++) {
      const cv = drawFrame(sc.theme, i / fps, seed + si * 131,
        { pro, prop: sc.prop, girl: sc.girl, landscape });
      await fs.promises.writeFile(
        path.join(sceneDir, `f-${String(i).padStart(3, '0')}.png`),
        encodePng(cv));
      if (i % 2 === 1) await new Promise((r) => setImmediate(r));
    }
    scenes.push({
      cartoon: { dir: sceneDir, pattern: path.join(sceneDir, 'f-%03d.png'),
        frames, fps, seconds: LOOP_SECONDS, pro: !!pro,
        width: landscape ? (pro ? 960 : 640) : (pro ? 540 : CW),
        height: landscape ? (pro ? 540 : 360) : (pro ? 960 : CH),
        landscape: !!landscape,
        theme: sc.theme, cartoonStyle: true, beat: `scene_${si + 1}`,
        prop: sc.prop, props: [sc.prop], girl: !!sc.girl,
        scriptMatched: !!sc.matched, lineStart: sc.lineStart,
        lineEnd: sc.lineEnd, shotIndex: si, shotScale: sc.shotScale,
        shotFocusY: sc.shotFocusY, duration: 0, startsAt: null },
      stock: { source: pro ? 'code_cartoon_animation_pro'
          : 'code_cartoon_animation',
        isImage: false, credit: null, license: 'original_code_animation',
        sourcePage: null },
      path: null });
  }
  return { dir: outDir, scenes, scriptMatch: plan.scriptMatch, landscape: !!landscape };
}

module.exports = { detectTheme, drawFrame, generateCartoonLoop, encodePng,
  detectCartoonProp, planCartoonScenes, generateCartoonScenes, isGirlStory,
  LOOP_SECONDS, LOOP_FPS, CW, CH, THEMES: Object.keys(SCENES),
  // Shared original rasterizer for emotional.js (same code-drawn style).
  _internals: { Canvas, rgb, lerpC, encodePng, mulberry32, sun, cloud,
    clouds, birds, hills, flowers, particles, tree, diya, zoomCanvas,
    proOverlay } };
