'use strict';
/**
 * Emotional code-animation story mode (owner request, 26 Dec 2026).
 *
 * A reference reel showed that a complete emotional video can be made
 * with code. This is an ORIGINAL implementation of that capability: it
 * does not copy the reel's story, characters, lyrics, music or frames.
 *
 * Instead of one repeating background loop, GOD AI now builds a small
 * five-beat visual story from the script:
 *   opening/loneliness -> meeting -> bond -> separation -> hope/reunion
 * The character's expression and posture, companion/object, weather,
 * palette, particles and camera emphasis change with every beat. The
 * renderer joins the beats with transitions while the existing voice,
 * captions and free-music chain stays in place.
 *
 * Free-server mechanism: each beat is a short seamless PNG sequence
 * drawn by the same dependency-free rasterizer as cartoon.js.
 * Normal: 360x640, 10fps. Pro: 540x960, 12fps + light/particles/zoom.
 * No watermark on either plan.
 */
const fs = require('node:fs');
const path = require('node:path');
const cartoon = require('./cartoon');

const { Canvas, rgb, encodePng, mulberry32, cloud, clouds, birds,
  flowers, particles, tree, diya, zoomCanvas } = cartoon._internals;
const CW = cartoon.CW;
const CH = cartoon.CH;
const BEAT_SECONDS = 4;

const BEATS = [
  { key: 'opening', mood: 'lonely', expression: 'sad',
    sky: ['#25224f', '#6b4a78', '#d98a7e'], ground: '#2e2440',
    hill: '#43315c', accent: '#ffb3a7' },
  { key: 'meeting', mood: 'surprise', expression: 'surprised',
    sky: ['#35507e', '#7d86b8', '#f2b880'], ground: '#33402f',
    hill: '#4b5b4a', accent: '#ffd166' },
  { key: 'bond', mood: 'warm', expression: 'happy',
    sky: ['#5aa7d6', '#a8d8ea', '#ffe3a3'], ground: '#3f6b3a',
    hill: '#6a9a5b', accent: '#ff7b9c' },
  { key: 'separation', mood: 'separation', expression: 'crying',
    sky: ['#1d2440', '#46506e', '#7d7f92'], ground: '#252b33',
    hill: '#39424d', accent: '#a8c8ec' },
  { key: 'hope', mood: 'hope', expression: 'hopeful',
    sky: ['#3b2a7a', '#c65d7b', '#ffb347'], ground: '#3a2b45',
    hill: '#5b3a7a', accent: '#ffd76a' },
];

const MOTIF_RULES = [
  ['bird', /chidiya|bird|nest|ghonsla|pankh|feather/i],
  ['letter', /chitthi|letter|lifafa|message|note|kagaz/i],
  ['rain', /baarish|\brain\b|chhata|umbrella|bheeg/i],
  ['train', /\btrain\b|station|platform|\brail\b/i],
  ['phone', /phone|call|mobile|otp/i],
  ['cycle', /cycle|bicycle|tyre|puncture/i],
  ['food', /tiffin|khana|chai|roti|cake|paani|gud/i],
  ['home', /ghar|home|maa|mummy|papa|family|parivar|darwaza|door/i],
  ['temple', /mandir|temple|bhagwan|diya|aarti|prarthana/i],
];

function detectMotif(text) {
  const s = String(text || '');
  for (const [motif, re] of MOTIF_RULES) if (re.test(s)) return motif;
  return 'heart';
}

/** Strong emotional/story intent only. Ordinary comedy that merely
 * mentions Mummy/Papa should stay in the flat-cartoon mode. */
function isEmotionalStory({ topic, title, lines, backgroundStyle,
  emotionalStory } = {}) {
  if (emotionalStory === true) return true;
  const bg = String(backgroundStyle || '').toLowerCase();
  if (['emotional', 'emotional_pro', 'emotional_story'].includes(bg)) return true;
  // Explicit dusra style manga ho (cartoon/3d/stock/fresh) toh
  // emotional auto-detection use override nahi karegi.
  if (bg) return false;
  if (['heartwarming', 'mini_drama'].includes(String(topic || ''))) return true;
  const text = `${title || ''} ${(lines || []).join(' ')}`;
  return /emotional|heartwarming|dil chhu|aankhein bhar|aansu|judai|bichhad|pyaar|mohabbat|kahani|story|akela|tanha|yaad aa|miss you|intezaar|umeed|duaa|dua mili/i
    .test(text);
}

function planEmotionalStory({ topic, title, lines } = {}) {
  const clean = (lines || []).map((l) => String(l || '').trim()).filter(Boolean);
  const text = `${topic || ''} ${title || ''} ${clean.join(' ')}`;
  return {
    style: 'emotional_code_animation',
    motif: detectMotif(text),
    beats: BEATS.map((beat, i) => ({
      ...beat,
      // Keep a representative script line with each visual beat. The
      // renderer still uses its normal voice-synced captions; this is
      // metadata that makes the chosen arc inspectable in job results.
      scriptLine: clean.length
        ? clean[Math.min(clean.length - 1,
          Math.floor(i * clean.length / BEATS.length))]
        : null,
    })),
  };
}

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const ease = (v) => { const x = clamp01(v); return x * x * (3 - 2 * x); };

function heart(cv, x, y, s, col, alpha = 1) {
  cv.circle(x - 5 * s, y - 3 * s, 6 * s, rgb(col), alpha);
  cv.circle(x + 5 * s, y - 3 * s, 6 * s, rgb(col), alpha);
  cv.polygon([[x - 10 * s, y], [x + 10 * s, y], [x, y + 14 * s]],
    rgb(col), alpha);
}

function companionBird(cv, x, y, t, mood) {
  const flap = Math.sin(t * 10) * 7;
  const body = mood === 'separation' ? '#7d8aa5' : '#4cc9f0';
  cv.ellipse(x, y, 20, 14, rgb(body));
  cv.circle(x + 17, y - 10, 11, rgb(body));
  cv.polygon([[x + 26, y - 11], [x + 39, y - 7], [x + 26, y - 3]],
    rgb('#ffb347'));
  cv.circle(x + 20, y - 13, 2.4, rgb('#1d2440'));
  cv.ellipse(x - 3, y - 3 - Math.abs(flap) * 0.35, 15, 7 + Math.abs(flap) * 0.45,
    rgb('#2a9d8f'), 0.95);
  cv.polygon([[x - 17, y], [x - 34, y - 9 - flap * 0.4],
    [x - 31, y + 7]], rgb('#2a9d8f'));
  cv.line(x - 2, y + 13, x - 2, y + 22, 2.4, rgb('#7a4a2a'));
  cv.line(x + 7, y + 13, x + 7, y + 22, 2.4, rgb('#7a4a2a'));
}

function motifObject(cv, motif, x, y, t, beatKey) {
  const bob = Math.sin(t * Math.PI * 2 / BEAT_SECONDS * 2) * 4;
  y += bob;
  if (motif === 'bird') { companionBird(cv, x, y, t, beatKey); return; }
  if (motif === 'letter') {
    cv.rect(x - 30, y - 19, 60, 38, rgb('#fff3d6'));
    cv.polygon([[x - 30, y - 19], [x + 30, y - 19], [x, y + 8]],
      rgb('#f2d49b'));
    cv.line(x - 30, y + 19, x - 3, y - 1, 2.4, rgb('#d9b77c'));
    cv.line(x + 30, y + 19, x + 3, y - 1, 2.4, rgb('#d9b77c'));
    heart(cv, x, y + 3, 0.75, '#ff5d73');
    return;
  }
  if (motif === 'rain') {
    cv.polygon([[x - 48, y + 8], [x, y - 42], [x + 48, y + 8]],
      rgb('#ff5d73'));
    cv.line(x, y - 42, x, y + 38, 4, rgb('#5a3a2a'));
    cv.line(x, y + 38, x + 13, y + 38, 4, rgb('#5a3a2a'));
    return;
  }
  if (motif === 'train') {
    cv.rect(x - 58, y - 28, 116, 48, rgb('#4361ee'));
    cv.rect(x - 58, y - 40, 116, 14, rgb('#2b3a67'));
    for (let i = 0; i < 4; i++) cv.rect(x - 46 + i * 27, y - 18, 18, 18, rgb('#ffe9a8'));
    cv.circle(x - 36, y + 27, 11, rgb('#263238'));
    cv.circle(x + 36, y + 27, 11, rgb('#263238'));
    return;
  }
  if (motif === 'phone') {
    cv.rect(x - 18, y - 36, 36, 72, rgb('#263238'));
    cv.rect(x - 13, y - 29, 26, 52, rgb('#bfe8ff'));
    heart(cv, x, y - 4, 0.9, '#ff5d73');
    cv.circle(x, y + 30, 3.5, rgb('#ffffff'));
    return;
  }
  if (motif === 'cycle') {
    cv.circle(x - 34, y + 22, 22, rgb('#263238'));
    cv.circle(x - 34, y + 22, 16, rgb('#e8f4ff'));
    cv.circle(x + 36, y + 22, 22, rgb('#263238'));
    cv.circle(x + 36, y + 22, 16, rgb('#e8f4ff'));
    cv.line(x - 34, y + 22, x - 4, y - 16, 5, rgb('#e4572e'));
    cv.line(x - 4, y - 16, x + 36, y + 22, 5, rgb('#e4572e'));
    cv.line(x - 34, y + 22, x + 12, y + 20, 5, rgb('#e4572e'));
    cv.line(x + 12, y + 20, x + 36, y + 22, 5, rgb('#e4572e'));
    cv.line(x - 16, y - 22, x + 4, y - 22, 6, rgb('#5a3a2a'));
    return;
  }
  if (motif === 'food') {
    const cols = ['#f0825a', '#ffc35a', '#78c88c'];
    cols.forEach((c, i) => {
      cv.rect(x - 34, y + 26 - i * 27, 68, 25, rgb(c));
      cv.rect(x - 34, y + 26 - i * 27, 68, 7, rgb('#ffffff'), 0.35);
    });
    cv.line(x - 24, y - 28, x - 12, y - 46, 4, rgb('#8a96a8'));
    cv.line(x - 12, y - 46, x + 12, y - 46, 4, rgb('#8a96a8'));
    cv.line(x + 12, y - 46, x + 24, y - 28, 4, rgb('#8a96a8'));
    for (let i = -1; i <= 1; i++) {
      cv.line(x + i * 16, y - 52, x + i * 16 + 6 * Math.sin(t * 4 + i),
        y - 74, 3, rgb('#ffffff'), 0.65);
    }
    return;
  }
  if (motif === 'temple') { diya(cv, x, y + 16, 1.7, t, 1.2); return; }
  if (motif === 'home') {
    cv.rect(x - 38, y - 16, 76, 58, rgb('#fff1d6'));
    cv.polygon([[x - 48, y - 14], [x, y - 58], [x + 48, y - 14]],
      rgb('#e4572e'));
    cv.rect(x - 11, y + 8, 22, 34, rgb('#8a4b2a'));
    cv.rect(x - 30, y - 2, 14, 14, rgb('#ffe9a8'));
    cv.rect(x + 17, y - 2, 14, 14, rgb('#ffe9a8'));
    return;
  }
  heart(cv, x, y, 2.2 + 0.18 * Math.sin(t * 5), '#ff5d73');
}

/** Larger original character with readable expression/posture. */
function emotionalCharacter(cv, x, groundY, s, t, expression) {
  const phase = t * Math.PI * 2 / BEAT_SECONDS;
  const breathe = Math.sin(phase * 2) * 2.2 * s;
  const droop = expression === 'sad' || expression === 'crying' ? 7 * s : 0;
  const hipY = groundY - 86 * s + breathe + droop * 0.35;
  const skin = '#f2b183';
  const shirt = expression === 'crying' ? '#5a6b8a'
    : expression === 'happy' ? '#ff5d73' : '#7b5ea7';

  // Soft shadow and legs. In separation the feet point away; in hope
  // the stance opens toward the sunrise/companion.
  cv.ellipse(x, groundY + 4 * s, 48 * s, 10 * s, rgb('#000000'), 0.22);
  const step = expression === 'hopeful' ? Math.sin(phase * 2) * 7 * s : 0;
  cv.line(x - 13 * s, hipY, x - 18 * s - step, groundY - 5 * s, 15 * s,
    rgb('#33415c'));
  cv.line(x + 13 * s, hipY, x + 19 * s + step, groundY - 5 * s, 15 * s,
    rgb('#33415c'));
  cv.ellipse(x - 22 * s - step, groundY - 2 * s, 15 * s, 6 * s, rgb('#263238'));
  cv.ellipse(x + 24 * s + step, groundY - 2 * s, 15 * s, 6 * s, rgb('#263238'));

  // Body and arms: folded/low when sad, open when happy/hopeful.
  cv.polygon([[x - 38 * s, hipY + 8 * s], [x + 38 * s, hipY + 8 * s],
    [x + 30 * s, hipY - 78 * s], [x - 30 * s, hipY - 78 * s]], rgb(shirt));
  cv.ellipse(x, hipY - 78 * s, 30 * s, 12 * s, rgb(shirt));
  let leftHand; let rightHand;
  if (expression === 'sad' || expression === 'crying') {
    leftHand = [x - 18 * s, hipY - 18 * s];
    rightHand = [x + 18 * s, hipY - 18 * s];
  } else if (expression === 'surprised') {
    leftHand = [x - 58 * s, hipY - 76 * s];
    rightHand = [x + 58 * s, hipY - 76 * s];
  } else if (expression === 'happy') {
    const wave = Math.sin(t * 7) * 8 * s;
    leftHand = [x - 55 * s, hipY - 48 * s];
    rightHand = [x + 58 * s, hipY - 112 * s + wave];
  } else {
    leftHand = [x - 58 * s, hipY - 82 * s];
    rightHand = [x + 58 * s, hipY - 82 * s];
  }
  cv.line(x - 32 * s, hipY - 68 * s, leftHand[0], leftHand[1], 13 * s, rgb(skin));
  cv.line(x + 32 * s, hipY - 68 * s, rightHand[0], rightHand[1], 13 * s, rgb(skin));
  cv.circle(leftHand[0], leftHand[1], 9 * s, rgb(skin));
  cv.circle(rightHand[0], rightHand[1], 9 * s, rgb(skin));

  // Head, hair and face.
  const hy = hipY - 122 * s + droop;
  cv.circle(x, hy, 39 * s, rgb(skin));
  cv.ellipse(x, hy - 22 * s, 40 * s, 25 * s, rgb('#33241d'));
  cv.ellipse(x, hy - 7 * s, 37 * s, 22 * s, rgb(skin));
  cv.ellipse(x - 34 * s, hy + 15 * s, 10 * s, 28 * s, rgb('#33241d'));
  cv.ellipse(x + 34 * s, hy + 15 * s, 10 * s, 28 * s, rgb('#33241d'));

  const blink = Math.sin(t * 2.7) > 0.965;
  const eyeY = hy + 2 * s;
  for (const side of [-1, 1]) {
    const ex = x + side * 14 * s;
    if (blink || expression === 'crying') {
      cv.line(ex - 6 * s, eyeY, ex + 6 * s, eyeY + 2 * s, 3 * s, rgb('#263238'));
    } else {
      cv.ellipse(ex, eyeY, 5.5 * s,
        (expression === 'surprised' ? 8 : 6.5) * s, rgb('#263238'));
      cv.circle(ex + 1.8 * s, eyeY - 2 * s, 1.7 * s, rgb('#ffffff'));
    }
    // Eyebrows carry much of the emotion at Shorts size.
    const browY = hy - 13 * s;
    if (expression === 'sad' || expression === 'crying') {
      cv.line(ex - side * 8 * s, browY - 4 * s, ex + side * 8 * s,
        browY + 3 * s, 3.4 * s, rgb('#4a2f22'));
    } else if (expression === 'surprised' || expression === 'hopeful') {
      cv.line(ex - 8 * s, browY - 3 * s, ex + 8 * s, browY - 3 * s,
        3.4 * s, rgb('#4a2f22'));
    } else {
      cv.line(ex - 8 * s, browY + 1 * s, ex + 8 * s, browY - 2 * s,
        3.4 * s, rgb('#4a2f22'));
    }
  }
  cv.circle(x - 24 * s, hy + 15 * s, 8 * s, rgb('#ff9d9d'),
    expression === 'happy' || expression === 'hopeful' ? 0.75 : 0.35);
  cv.circle(x + 24 * s, hy + 15 * s, 8 * s, rgb('#ff9d9d'),
    expression === 'happy' || expression === 'hopeful' ? 0.75 : 0.35);

  if (expression === 'surprised') {
    cv.ellipse(x, hy + 22 * s, 7 * s, 10 * s, rgb('#8a4b2a'));
  } else {
    const smile = expression === 'happy' ? 1
      : expression === 'hopeful' ? 0.65 : -0.8;
    for (let i = 0; i <= 12; i++) {
      const a = Math.PI * (0.18 + 0.64 * i / 12);
      cv.circle(x + 15 * s * Math.cos(a),
        hy + 17 * s + smile * 9 * s * Math.sin(a), 2.7 * s, rgb('#8a4b2a'));
    }
  }
  if (expression === 'crying' || expression === 'sad') {
    const tearP = ((t * 0.55) % 1);
    for (const side of [-1, 1]) {
      const tx = x + side * 15 * s;
      const ty = eyeY + 8 * s + tearP * 34 * s;
      cv.ellipse(tx, ty, 4 * s, 7 * s, rgb('#8fd8ff'), 0.9 - tearP * 0.35);
    }
  }
}

function drawBeatFrame(plan, beatIndex, t, seed = 1, opts = {}) {
  const pro = !!opts.pro;
  const beat = plan.beats[Math.max(0, Math.min(plan.beats.length - 1, beatIndex))];
  const cv = new Canvas(pro ? 1.5 : 1);
  const tt = ((t % BEAT_SECONDS) + BEAT_SECONDS) % BEAT_SECONDS;
  const p = tt / BEAT_SECONDS;
  const rnd = mulberry32(seed + beatIndex * 101);

  cv.sky(beat.sky[0], beat.sky[1], beat.sky[2]);

  // Sun/moon position tells the arc before any caption is read.
  const celestial = [
    [292, 118, '#e8e6ff'], [272, 150, '#ffd9a0'], [72, 92, '#ffc93c'],
    [70, 104, '#dbeafe'], [180, 318, '#ffc93c'],
  ][beatIndex];
  cv.circle(celestial[0], celestial[1], beatIndex === 4 ? 58 : 38,
    rgb(celestial[2]), 0.28);
  cv.circle(celestial[0], celestial[1], beatIndex === 4 ? 42 : 28,
    rgb(celestial[2]));
  if (beatIndex === 0 || beatIndex === 3) {
    cv.circle(celestial[0] + 13, celestial[1] - 7, 24, rgb(beat.sky[0]), 0.92);
    for (let i = 0; i < 55; i++) {
      const x = rnd() * CW; const y = rnd() * 330;
      cv.circle(x, y, 1 + rnd() * 1.8, rgb('#ffffff'),
        0.35 + 0.55 * Math.abs(Math.sin(tt * 2.4 + i)));
    }
  }

  clouds(cv, tt, [[45, 92, 0.8, 13], [245, 150, 0.65, 10],
    [150, 58, 0.55, 17]]);
  if (beatIndex !== 3) {
    birds(cv, tt, [[25, 165, 32, beatIndex], [105, 120, 27, 2.4]]);
  }

  // Layered hills and ground.
  cv.ellipse(35, 520, 235, 145, rgb(beat.hill));
  cv.ellipse(330, 530, 245, 155, rgb(beat.hill));
  cv.ellipse(180, 590, 310, 150, rgb(beat.ground));
  cv.rect(0, 560, CW, CH - 560, rgb(beat.ground));

  // A small home/tree anchors the story; windows light up as hope returns.
  tree(cv, 48, 548, 0.92, tt, beatIndex * 0.7);
  cv.rect(252, 430, 82, 78, rgb('#fff1d6'));
  cv.polygon([[240, 434], [293, 382], [346, 434]], rgb('#8a4b5a'));
  cv.rect(282, 462, 24, 46, rgb('#6b3f2a'));
  const windowGlow = [0.25, 0.55, 0.9, 0.35, 1][beatIndex];
  cv.rect(262, 448, 15, 17, rgb('#ffd76a'), windowGlow);
  cv.rect(312, 448, 15, 17, rgb('#ffd76a'), windowGlow);

  flowers(cv, Array.from({ length: beatIndex === 2 || beatIndex === 4 ? 24 : 10 },
    () => [rnd() * CW, 548 + rnd() * 82,
      ['#ff5d73', '#ffd166', '#ffffff', '#c77dff'][Math.floor(rnd() * 4)]]));

  // Character and motif move toward/away from each other by beat.
  const charX = [118, 132, 150, 118, 148][beatIndex] +
    Math.sin(tt * Math.PI * 2 / BEAT_SECONDS) * 3;
  const motifX = [282, 252, 238, 306, 242][beatIndex];
  const motifY = [300, 330, 350, 250, 338][beatIndex] -
    (beatIndex === 3 ? ease(p) * 28 : 0);
  emotionalCharacter(cv, charX, 574, 1.08, tt, beat.expression);
  motifObject(cv, plan.motif, motifX, motifY, tt, beat.key);

  // Beat-specific atmosphere.
  if (beatIndex === 2 || beatIndex === 4) {
    for (let i = 0; i < (pro ? 18 : 12); i++) {
      const x = 55 + rnd() * 260;
      const y = 520 - ((rnd() * 360 + tt * (24 + rnd() * 22)) % 390);
      heart(cv, x + 12 * Math.sin(tt * 2 + i), y, 0.45 + rnd() * 0.55,
        beat.accent, 0.45 + 0.4 * Math.sin(tt * 3 + i));
    }
  }
  if (beatIndex === 3) {
    for (let i = 0; i < 85; i++) {
      const x = (rnd() * (CW + 80) + tt * 42) % (CW + 80) - 40;
      const y = (rnd() * CH + tt * 190) % CH;
      cv.line(x, y, x - 7, y + 24, 1.7, rgb('#bfe8ff'), 0.55);
    }
  }
  if (beatIndex === 0 || beatIndex === 4) {
    particles(cv, tt, Array.from({ length: pro ? 70 : 42 }, () =>
      [rnd() * CW, rnd() * CH, 15 + rnd() * 30, 1.1 + rnd() * 2.3,
        rnd() * 6.28]), beat.accent);
  }
  if (beatIndex === 1) {
    // Meeting sparkle burst, periodic so the beat loops cleanly.
    const burst = 0.35 + 0.65 * Math.abs(Math.sin(tt * Math.PI / BEAT_SECONDS));
    for (let i = 0; i < 16; i++) {
      const a = i * Math.PI / 8 + tt * 0.35;
      const r = 38 + 34 * burst;
      const x = 205 + r * Math.cos(a); const y = 330 + r * Math.sin(a);
      cv.line(x - 5, y, x + 5, y, 2, rgb('#ffffff'), 0.8);
      cv.line(x, y - 5, x, y + 5, 2, rgb('#ffffff'), 0.8);
    }
  }

  if (!pro) return cv;

  // Pro: same story, visibly richer — light rays, glow, sparkles,
  // vignette and a slow periodic zoom. No separate story or watermark.
  const light = beatIndex === 4 ? [180, 318] : [celestial[0], celestial[1]];
  for (let i = 0; i < 12; i++) {
    const ang = tt * (Math.PI * 2 / BEAT_SECONDS) * 0.5 + i * Math.PI / 6;
    cv.polygon([light,
      [light[0] + 540 * Math.cos(ang - 0.04), light[1] + 540 * Math.sin(ang - 0.04)],
      [light[0] + 540 * Math.cos(ang + 0.04), light[1] + 540 * Math.sin(ang + 0.04)]],
    rgb('#ffe9a8'), 0.09 + 0.035 * Math.sin(tt * 2 + i));
  }
  particles(cv, tt, Array.from({ length: 90 }, () =>
    [rnd() * CW, rnd() * CH, 18 + rnd() * 40, 1 + rnd() * 2.5,
      rnd() * 6.28]));
  for (const [x, y] of [[0, 0], [CW, 0], [0, CH], [CW, CH]]) {
    cv.circle(x, y, 185, rgb('#160a28'), 0.15);
    cv.circle(x, y, 115, rgb('#160a28'), 0.15);
  }
  const zoom = 1 + 0.065 * (0.5 - 0.5 * Math.cos(p * Math.PI * 2));
  return zoomCanvas(cv, zoom);
}

/** Generate one seamless PNG sequence per story beat. Returns scene
 * objects in the same shape render.js already understands. */
async function generateEmotionalScenes({ dir, id, plan, seed = 1, pro = false } = {}) {
  const story = plan || planEmotionalStory({});
  const fps = pro ? 12 : 10;
  const frames = BEAT_SECONDS * fps;
  const root = path.join(dir, `emotional-${id}`);
  fs.mkdirSync(root, { recursive: true });
  const scenes = [];
  for (let beatIndex = 0; beatIndex < story.beats.length; beatIndex++) {
    const beat = story.beats[beatIndex];
    const outDir = path.join(root, `${beatIndex}-${beat.key}`);
    fs.mkdirSync(outDir, { recursive: true });
    for (let i = 0; i < frames; i++) {
      const cv = drawBeatFrame(story, beatIndex, i / fps, seed, { pro });
      await fs.promises.writeFile(
        path.join(outDir, `f-${String(i).padStart(3, '0')}.png`), encodePng(cv));
      // Health-hang fix: cartoon.js jaisa yield — 5 beat x 40-48 frame
      // sync chalane se /health render bhar atka rehta tha.
      if (i % 2 === 1) await new Promise((r) => setImmediate(r));
    }
    scenes.push({
      cartoon: {
        dir: root, pattern: path.join(outDir, 'f-%03d.png'),
        frames, fps, seconds: BEAT_SECONDS, pro: !!pro,
        width: pro ? 540 : CW, height: pro ? 960 : CH,
        theme: `emotional_${beat.key}`, emotional: true,
        beat: beat.key, mood: beat.mood, motif: story.motif,
      },
      stock: {
        source: pro ? 'code_emotional_animation_pro' : 'code_emotional_animation',
        isImage: false, credit: null, license: 'original_code_animation',
        sourcePage: null,
      },
      path: null,
    });
  }
  return { dir: root, scenes, plan: story, fps, framesPerBeat: frames,
    beats: story.beats.map((b) => b.key), motif: story.motif, pro: !!pro };
}

module.exports = { BEATS, BEAT_SECONDS, detectMotif, isEmotionalStory,
  planEmotionalStory, drawBeatFrame, generateEmotionalScenes };
