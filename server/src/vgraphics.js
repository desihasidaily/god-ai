'use strict';
/**
 * GOD AI VIRTUAL GRAPHICS ENGINE (owner request, 26 Dec 2026 night:
 * "Virtual grafix bhi milta hai kya free mai... video quality improve
 * hoga... toh add karo, jitna jada milay utna aatsha hai").
 *
 * Jitna free mil sakta hai, utna sab add kiya — koi paid API/plugin
 * nahi, koi bahari asset nahi. Do hisse hain, dono har video par:
 *
 *  1) CANVAS VIRTUAL GRAPHICS (3D scenes ke frame ke andar, code se):
 *     volumetric god rays, lens flare (halo + ghost orbs + streak),
 *     bokeh depth circles, warm light leak, bloom glow spots,
 *     floating dust motes, sparkle bursts, atmospheric haze bands,
 *     depth-fog gradient, ground reflection sheen, animated colour
 *     wash, halation rim. Premium = MAX layers, Normal = HIGH.
 *
 *  2) FFMPEG VIRTUAL GRAPHICS CHAIN (har video ka final polish —
 *     3D, cartoon, emotional, stock, raw upload sab par):
 *     deband + gradfun (sky banding khatm), deflicker, adaptive
 *     temporal denoise, vibrance, film S-curve, colour levels,
 *     hue polish, CAS contrast-adaptive sharpen, tiny chromatic
 *     fringe (Premium), animated film grain. Ye sab ffmpeg ke free
 *     built-in filters hain — server par kuch extra install nahi.
 *
 * Honest limit: ye code/ffmpeg virtual graphics hai — video zyada
 * rich, smooth aur film-jaisa lagega, lekin ye GPU/photoreal render
 * nahi hai. Free server safe: halke filters, render lane wahi 1.
 */
const cartoon = require('./cartoon');
const { rgb, mulberry32 } = cartoon._internals;

/* ---------------- layer catalogue (sab free, sab original) -------- */
const CANVAS_LAYERS = [
  'volumetric_god_rays', 'lens_flare_halo_ghosts_streak',
  'bokeh_depth_circles', 'warm_light_leak', 'bloom_glow_spots',
  'floating_dust_motes', 'sparkle_bursts', 'atmospheric_haze_bands',
  'depth_fog_gradient', 'ground_reflection_sheen',
  'animated_colour_wash', 'halation_rim_glow',
];
const FFMPEG_LAYERS = [
  'deband', 'gradfun_deband', 'deflicker', 'adaptive_temporal_denoise',
  'vibrance', 'film_s_curve', 'colour_levels', 'hue_polish',
  'cas_adaptive_sharpen', 'clean_edge_polish_premium',
  'animated_film_grain',
];

function vgraphicsPlan({ premium = false } = {}) {
  return {
    engine: 'god_ai_virtual_graphics',
    tier: premium ? 'max' : 'high',
    canvasLayers: CANVAS_LAYERS,
    ffmpegLayers: premium ? FFMPEG_LAYERS
      : FFMPEG_LAYERS.filter((l) => l !== 'clean_edge_polish_premium'),
    totalLayers: CANVAS_LAYERS.length
      + (premium ? FFMPEG_LAYERS.length : FFMPEG_LAYERS.length - 1),
    free: true, paidApi: false, watermark: false,
  };
}

/** Final-polish ffmpeg chain (comma-joined, no leading/trailing comma).
 *  Order matters: saaf karo (deband/deflicker/denoise) -> rang
 *  (vibrance/curve/levels/hue) -> detail (CAS sharpen) -> film feel
 *  (chromatic fringe premium + grain sabse aakhir me). */
function ffmpegChain({ premium = false } = {}) {
  const parts = [
    'deband=1thr=0.02:2thr=0.02:3thr=0.02:range=16:blur=1',
    'gradfun=1.2:16',
    'deflicker=size=5:mode=pm',
    'atadenoise=0a=0.02:0b=0.02:1a=0.02:1b=0.02:2a=0.02:2b=0.02',
    `vibrance=intensity=${premium ? '0.10' : '0.08'}:rbal=1.02:gbal=1.0:bbal=0.98`,
    "curves=master='0/0 0.25/0.235 0.75/0.785 1/1'",
    'colorlevels=rimin=0.015:gimin=0.015:bimin=0.015'
      + ':rimax=0.985:gimax=0.985:bimax=0.985',
    'hue=s=1.03',
    `cas=strength=${premium ? '0.65' : '0.5'}`,
  ];
  // Clean Director: chromatic fringe band (kinare rang-birange
  // lagte the) — uski jagah halka edge polish, premium par.
  if (premium) parts.push('unsharp=5:5:0.32:5:5:0');
  parts.push(`noise=alls=${premium ? 3 : 2}:allf=t`);
  return parts.join(',');
}

/* ---------------- canvas virtual graphics overlay ------------------ */
/**
 * Ek 3D frame par virtual graphics layers lagao. Design coords
 * 360x640 (Canvas k scale khud sambhalta hai). Periodic motion =
 * seamless loop. Returns kitne graphic elements lage.
 */
function drawVirtualGraphics(cv, {
  t = 0, seed = 1, pro = false, sunX = 259, sunY = 160,
  sunColour = '#ffd76a', fogColour = '#e8a37c', dark = 0,
  intensity = 1,
} = {}) {
  // Clean Director training: intensity < 1 = whisper mode.
  // Effects rahenge, par chehre/hero ke upar shor nahi karenge.
  const inten = Math.max(0.08, Math.min(1, intensity));
  const W = cv.designW || 360; const H = cv.designH || 640;
  const rnd = mulberry32(seed + 20261226);
  const sun = rgb(sunColour);
  const fog = rgb(fogColour);
  const dim = Math.max(0.35, 1 - (dark || 0) * 1.6) * (0.35 + 0.65 * inten);
  let count = 0;

  // 1) Animated colour wash: halka warm-cool gradient jo samay ke
  //    saath saans leta hai (top warm, bottom cool).
  const washA = (0.05 + 0.02 * Math.sin(t * 0.9)) * dim;
  for (let i = 0; i < 8; i++) {
    cv.rect(0, i * H / 8, W, H / 8 + 1,
      i < 4 ? sun : rgb('#3a5a8a'), washA * (1 - i / 10));
    count++;
  }

  // 2) Depth-fog gradient: horizon par fog band, neeche ghul jata hai.
  const horizon = H * 0.52;
  for (let i = 0; i < 7; i++) {
    cv.rect(0, horizon - 46 + i * 13, W, 14, fog,
      (0.16 - i * 0.018) * dim);
    count++;
  }

  // 3) Atmospheric haze bands: dheere behte hue halke band.
  const bands = Math.round((pro ? 6 : 4) * inten) || 1;
  for (let i = 0; i < bands; i++) {
    const bx = ((rnd() * (W + 300) + t * (9 + rnd() * 8)) % (W + 300)) - 150;
    const by = H * (0.34 + rnd() * 0.4);
    cv.ellipse(bx, by, 120 + rnd() * 70, 12 + rnd() * 9,
      rgb('#ffffff'), 0.055 * dim);
    count++;
  }

  // 4) Volumetric god rays: suraj se phailti roshni ki kirnein.
  const rays = Math.round((pro ? 9 : 6) * inten) || 2;
  for (let i = 0; i < rays; i++) {
    const a = -0.72 + i * (1.44 / Math.max(1, rays - 1))
      + Math.sin(t * 0.7 + i) * 0.035;
    const len = 700;
    const spread = 0.028 + (i % 3) * 0.012;
    cv.polygon([[sunX, sunY],
      [sunX + Math.sin(a - spread) * len, sunY + Math.cos(a - spread) * len],
      [sunX + Math.sin(a + spread) * len, sunY + Math.cos(a + spread) * len]],
    sun, (pro ? 0.075 : 0.055) * dim);
    count++;
  }

  // 5) Lens flare: halo ring + ghost orbs (suraj se centre ki line
  //    par) + horizontal streak.
  for (let r = 3; r >= 1; r--) {
    cv.circle(sunX, sunY, 34 * r, sun, 0.05 * dim);
    count++;
  }
  const ghosts = Math.round((pro ? 6 : 4) * inten);
  for (let i = 1; i <= ghosts; i++) {
    const p = i / (ghosts + 1);
    const gx = sunX + (W / 2 - sunX) * p * 1.7;
    const gy = sunY + (H / 2 - sunY) * p * 1.7;
    const gr = 7 + ((i * 13) % 17);
    cv.circle(gx, gy, gr,
      i % 2 ? rgb('#8ad0f7') : rgb('#ffb3c9'), 0.10 * dim * inten);
    cv.circle(gx, gy, gr * 0.55, rgb('#ffffff'), 0.08 * dim * inten);
    count += 2;
  }
  cv.ellipse(sunX, sunY, pro ? 150 : 110, 3.2, sun, 0.16 * dim);
  cv.ellipse(sunX, sunY, pro ? 90 : 65, 1.6, rgb('#ffffff'), 0.20 * dim);
  count += 2;

  // 6) Warm light leak: kinare se ghusti garam roshni (film feel).
  const leakX = (Math.sin(t * 0.45) * 0.5 + 0.5) * W;
  for (let r = 4; r >= 1; r--) {
    cv.ellipse(leakX, -30, 90 * r * 0.62, 60 * r * 0.62,
      rgb('#ff9d5c'), 0.045 * dim);
    count++;
  }

  // 7) Bloom glow spots: chamakti jagah ke aas-paas naram glow.
  const blooms = Math.round((pro ? 14 : 9) * inten);
  for (let i = 0; i < blooms; i++) {
    const bx = rnd() * W;
    const by = H * (0.18 + rnd() * 0.62);
    const br = 12 + rnd() * 30;
    const pulse = 0.7 + 0.3 * Math.sin(t * 2 + i * 1.7);
    cv.circle(bx, by, br, sun, 0.05 * pulse * dim);
    cv.circle(bx, by, br * 0.45, rgb('#fff3d6'), 0.07 * pulse * dim);
    count += 2;
  }

  // 8) Bokeh depth circles: foreground me bade dhundhle gole
  //    (camera depth-of-field jaisa feel), kinaro par zyada.
  const bokeh = Math.round((pro ? 16 : 10) * inten);
  for (let i = 0; i < bokeh; i++) {
    const edge = rnd();
    const bx = edge < 0.5 ? rnd() * W * 0.3 : W - rnd() * W * 0.3;
    const by = ((rnd() * H - t * (7 + rnd() * 9)) % (H + 90) + H + 90)
      % (H + 90) - 45;
    const br = 14 + rnd() * 34;
    cv.circle(bx, by, br, rgb('#ffe9c9'), 0.05 * dim * inten);
    cv.circle(bx, by, br * 0.82, rgb('#ffffff'), 0.035 * dim * inten);
    count += 2;
  }

  // 9) Floating dust motes: hawa me tairte chhote kan, roshni me
  //    chamakte hue.
  const motes = Math.round((pro ? 90 : 55) * inten);
  for (let i = 0; i < motes; i++) {
    const mx = ((rnd() * W + Math.sin(t * 0.8 + i) * 14) % W + W) % W;
    const my = ((rnd() * H - t * (10 + rnd() * 16)) % H + H) % H;
    const tw = 0.35 + 0.65 * Math.abs(Math.sin(t * 2.6 + i * 2.3));
    cv.circle(mx, my, 0.9 + rnd() * 1.7, rgb('#fff7d6'),
      0.4 * tw * dim);
    count++;
  }

  // 10) Sparkle bursts: 4-point taare jo chamak kar bujh jate hain.
  const sparks = Math.round((pro ? 18 : 11) * inten);
  for (let i = 0; i < sparks; i++) {
    const sx = rnd() * W;
    const sy = H * (0.12 + rnd() * 0.7);
    const phase = (t * 0.55 + rnd()) % 1;
    const s = Math.sin(phase * Math.PI) * (pro ? 9 : 7);
    if (s < 1.2) continue;
    const a = 0.75 * Math.sin(phase * Math.PI) * dim * inten;
    cv.line(sx - s, sy, sx + s, sy, 1.6, rgb('#fff7d6'), a);
    cv.line(sx, sy - s, sx, sy + s, 1.6, rgb('#fff7d6'), a);
    cv.circle(sx, sy, 1.8, rgb('#ffffff'), a);
    count += 3;
  }

  // 11) Ground reflection sheen: path/ground par suraj ki chamak
  //     ki lambi patti (geeli sadak jaisa reflection feel).
  for (let i = 0; i < 6; i++) {
    const ry = horizon + 26 + i * 30;
    const rw = 26 + i * 22;
    const wob = Math.sin(t * 2.2 + i * 1.4) * 7;
    cv.ellipse(sunX * 0.72 + W * 0.14 + wob, ry, rw, 5 + i * 1.6,
      sun, (0.13 - i * 0.016) * dim);
    count++;
  }

  // 12) Halation rim glow: frame kinaro par halki garam chamak.
  for (let i = 0; i < 5; i++) {
    const inset = i * 7;
    cv.rect(inset, inset, W - inset * 2, 3, sun, 0.05 * dim);
    cv.rect(inset, H - inset - 3, W - inset * 2, 3, sun, 0.04 * dim);
    count += 2;
  }

  return count;
}

function vgraphicsStatus() {
  const max = vgraphicsPlan({ premium: true });
  const high = vgraphicsPlan({ premium: false });
  return {
    engine: 'god_ai_virtual_graphics',
    free: true, paidApi: false, watermark: false,
    premium: { tier: 'max', totalLayers: max.totalLayers },
    normal: { tier: 'high', totalLayers: high.totalLayers },
    canvasLayers: CANVAS_LAYERS,
    ffmpegLayers: FFMPEG_LAYERS,
    appliesTo: ['3d_style_scenes', 'every_video_final_polish',
      'raw_video_polish'],
    honestNote: 'free code/ffmpeg virtual graphics — richer film '
      + 'look and smoother quality, not GPU/photoreal render',
  };
}

module.exports = { CANVAS_LAYERS, FFMPEG_LAYERS, vgraphicsPlan,
  ffmpegChain, drawVirtualGraphics, vgraphicsStatus };
