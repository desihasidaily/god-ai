'use strict';
/**
 * GOD AI Fixed Brand Style (owner rule, 27 Dec 2026):
 * Har user ka APNA alag style hota hai, aur wohi style roz har video
 * me fixed rehta hai — taaki viewers thumbnail/style dekh kar channel
 * pehchan lein (consistency = brand = trust). Style SIRF tab badalta
 * hai jab user khud change ki request kare; system apne aap kabhi
 * nahi badalta, topic/trend ke hisab se bhi nahi.
 *
 * Fixed cheezein: 3D film style, thumbnail rang+pattern, title
 * pattern, caption rang, character outfit rang, camera order.
 * Pehli baar style user ke email+channel+niche se deterministic
 * banta hai (har user alag), phir schedule me save ho jata hai.
 */
const style3d = require('./style3d');

const THUMB_PALETTES = [
  { bg: '#ffd60a', accent: '#e63946', text: '#111111' },
  { bg: '#111827', accent: '#ffd76a', text: '#ffffff' },
  { bg: '#7b2ff7', accent: '#00e5ff', text: '#ffffff' },
  { bg: '#ff7b00', accent: '#1d3557', text: '#ffffff' },
  { bg: '#06d6a0', accent: '#073b4c', text: '#06281f' },
  { bg: '#ef476f', accent: '#ffd166', text: '#ffffff' },
  { bg: '#118ab2', accent: '#ffd166', text: '#ffffff' },
  { bg: '#f4f1de', accent: '#e07a5f', text: '#222222' },
];
const THUMB_PATTERNS = ['big_face_left', 'big_text_top', 'arrow_circle',
  'split_before_after', 'character_right', 'bold_border'];
const TITLE_PATTERNS = ['hook_question', 'pov_story', 'number_list',
  'secret_reveal', 'mistake_warning', 'emotional_line'];
const CAPTION_COLOURS = ['yellow', 'white', 'cyan', 'lime', 'orange', 'pink'];

// Niche ke hisab se sahi style pool — devotional user ko neon city
// nahi milega, comedy user ko storm drama nahi.
function stylePool(niche) {
  const n = String(niche || '').toLowerCase();
  if (/bhakti|devotional|mandir|dharm|spiritual/.test(n))
    return ['golden_mandir_dawn', 'temple_night_aarti', 'festival_lights', 'hope_sunrise'];
  if (/comedy|funny|hasi|skit/.test(n))
    return ['comedy_pop_day', 'spring_garden', 'kitchen_home_warm', 'school_morning'];
  if (/kahani|story|emotional|drama/.test(n))
    return ['hope_sunrise', 'village_sunset', 'spring_garden', 'misty_mountain_morning', 'river_evening'];
  if (/tech|fact|tips|mobile|phone/.test(n))
    return ['office_day', 'hope_sunrise', 'comedy_pop_day', 'old_town_lane'];
  if (/motivat|success|paisa|money|business/.test(n))
    return ['hope_sunrise', 'office_day', 'harvest_fields', 'misty_mountain_morning'];
  if (/kids|bachch|cartoon/.test(n))
    return ['comedy_pop_day', 'spring_garden', 'school_morning', 'sea_beach_morning'];
  return style3d.STYLES.map((s) => s.id);
}

function hash(str) {
  let h = 2166136261;
  for (const c of String(str || 'god-ai')) {
    h ^= c.charCodeAt(0); h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Pehli baar ka fixed style — email+channel+niche se, har user alag. */
function defaultBrand({ email, channelName, niche } = {}) {
  const key = `${String(email || '').toLowerCase()}|${channelName || ''}|${niche || ''}`;
  const h = hash(key);
  const pool = stylePool(niche);
  const variant = style3d.variantFor(key);
  return {
    version: 1,
    style3dId: pool[h % pool.length],
    thumbnail: { ...THUMB_PALETTES[(h >> 3) % THUMB_PALETTES.length],
      pattern: THUMB_PATTERNS[(h >> 6) % THUMB_PATTERNS.length] },
    titlePattern: TITLE_PATTERNS[(h >> 9) % TITLE_PATTERNS.length],
    captionColour: CAPTION_COLOURS[(h >> 12) % CAPTION_COLOURS.length],
    outfit: variant.outfit, accent: variant.accent,
    propSide: variant.propSide, cameraOffset: variant.cameraOffset,
    locked: true, changedByUser: false,
    createdAt: new Date().toISOString(),
  };
}

const validStyle = (id) => style3d.STYLES.some((s) => s.id === id);

/**
 * Brand resolve karo:
 *  - saved brand hai -> wohi (fixed, topic se kabhi nahi badlega)
 *  - user ne change manga (changeRequest: {style3dId} ya 'random'/
 *    'naya style' jaisi request) -> naya style, changedByUser=true
 *  - kuch nahi -> deterministic default (pehli baar save karne ke liye)
 * Return: { brand, isNew, changed }
 */
function resolveBrand({ email, channelName, niche, saved, changeRequest } = {}) {
  const base = (saved && validStyle(saved.style3dId))
    ? saved : defaultBrand({ email, channelName, niche });
  const isNew = !(saved && validStyle(saved.style3dId));
  if (!changeRequest) return { brand: base, isNew, changed: false };
  // User ki request: specific style, ya naya/random style.
  const req = typeof changeRequest === 'string'
    ? { style3dId: changeRequest } : changeRequest;
  let nextId = validStyle(req.style3dId) ? req.style3dId : null;
  if (!nextId) { // "naya style do" — pool me agla alag style
    const pool = stylePool(niche);
    const i = pool.indexOf(base.style3dId);
    nextId = pool[(i + 1 + (hash(email + Date.now()) % Math.max(1, pool.length - 1))) % pool.length];
    if (nextId === base.style3dId) nextId = pool[(i + 1) % pool.length];
  }
  const brand = { ...base, style3dId: nextId, locked: true,
    changedByUser: true, changedAt: new Date().toISOString(),
    thumbnail: req.thumbnail || base.thumbnail,
    titlePattern: req.titlePattern || base.titlePattern,
    captionColour: req.captionColour || base.captionColour };
  return { brand, isNew, changed: nextId !== base.style3dId || !!req.thumbnail };
}

function brandStatus() {
  return { engine: 'god_ai_fixed_brand_style', lockedPerUser: true,
    changesOnlyOnUserRequest: true,
    fixed: ['film_style', 'thumbnail_colours_pattern', 'title_pattern',
      'caption_colour', 'character_outfit', 'camera_order'] };
}

module.exports = { defaultBrand, resolveBrand, stylePool, brandStatus,
  THUMB_PALETTES, TITLE_PATTERNS };
