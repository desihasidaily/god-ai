'use strict';
/** Script + SEO generation — better-script system.
 *
 * Every pack must follow one proven short-video structure:
 *   HOOK (0-2s curiosity) -> SETUP (specific person/problem)
 *   -> BUILD (dialogue / escalation) -> PUNCHLINE (twist/reveal)
 *   -> CTA (one genuine comment question)
 *
 * Sources, in order: whichever AI key the user really connected
 * (Gemini -> Claude -> Grok -> OpenAI -> owner Groq free tier ->
 * HuggingFace), else the
 * built-in original story bank. A provider is only claimed in
 * pack.source when its API really returned the pack — never faked.
 *
 * QUALITY GATE: every candidate (AI or template) is auto-improved
 * (hook first, filler removed, punchline + CTA ensured, false claims
 * stripped) and scored 0-100 by scorePack(). A weak AI script does
 * not ship just because an API returned it: the next connected AI is
 * tried, and the story-bank template wins if it scores higher.
 * pack.quality = {score, issues[], repaired, structure} is recorded
 * in the job result so quality is visible, not assumed. */
const { config } = require('./config');
const trends = require('./trends');

const TOPICS = [
  { key: 'relatable_comedy', label: 'Relatable Comedy & Skits', hook: 'Har ghar ki kahani 😂', query: 'funny family home', queries: ['funny family home', 'family laughing home', 'indian family home'], tags: ['comedy', 'relatable', 'funny', 'family'] },
  { key: 'quick_hacks', label: 'Quick Hacks & DIY', hook: 'Ye trick pehle kyu nahi pata thi? 🤯', query: 'kitchen cooking hack', queries: ['kitchen cooking hack', 'cooking kitchen hands', 'home kitchen'], tags: ['hacks', 'diy', 'tips', 'lifehack'] },
  { key: 'heartwarming', label: 'Heartwarming Stories', hook: 'Dil chhu lene wala pal ❤️', query: 'kindness helping people', queries: ['kindness helping people', 'volunteers helping', 'helping hands'], tags: ['heartwarming', 'kindness', 'emotional'] },
  { key: 'satisfying', label: 'Satisfying Process', hook: 'Dekhte reh jaoge 😌', query: 'satisfying painting process', queries: ['satisfying painting process', 'painting artist hands', 'pottery making hands'], tags: ['satisfying', 'process', 'asmr'] },
  { key: 'mini_drama', label: 'Mini-Drama Cliffhanger', hook: 'Aage kya hua? Part 2 kal 👀', query: 'dramatic city people', queries: ['dramatic city people', 'city street people', 'busy street india'], tags: ['drama', 'story', 'cliffhanger'] },
  { key: 'facts_tech', label: 'Trending Facts & Tech Tips', hook: 'Kya aapko ye pata tha? 📱', query: 'smartphone technology', queries: ['smartphone technology', 'person smartphone', 'mobile phone hands'], tags: ['facts', 'tech', 'didyouknow'] },
];

function topicForDate(date = new Date(), allowed, seed) {
  const list = allowed && allowed.length ? TOPICS.filter((t) => allowed.includes(t.key)) : TOPICS;
  const use = list.length ? list : TOPICS;
  const day = Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / 86400000);
  // Seed (user email) so two users get different videos on the same day.
  const hash = String(seed || '').split('').reduce((a, c) => a + c.charCodeAt(0), 0);
  return use[(day + hash) % use.length];
}

/** Original story bank: concrete people, dialogue and a real twist —
 * never generic filler. h=hook s=setup b=build p=punchline c=CTA
 * t=thumbnail text q=stock queries matching the scenes. */
const STORIES = {
  relatable_comedy: [
    { h: 'Mummy ne sirf ek line boli, sab chup! 😂', s: 'Beta bola, Mummy paanch minute me uth raha hoon.', b: 'Paanch minute baad Mummy chai lekar khadi thi.', p: 'Mummy boli, paanch minute kal se gin rahi hoon! 😂', c: 'Aapke ghar me paanch minute kitne lambe hote hain?', t: 'MUMMY KA PAANCH MINUTE', q: ['mother son home morning', 'indian family home', 'cup of tea home'] },
    { h: 'Papa ko OTP samjhaya, phir jo hua! 😂', s: 'Papa bole, beta ye chaar number kya hai?', b: 'Beta bola, Papa ye kisi ko mat batana.', p: 'Papa bole, toh tumhe kyu bata raha hoon? 😂', c: 'Aapke Papa bhi aise hi sawal karte hain kya?', t: 'PAPA AUR OTP', q: ['father son smartphone home', 'elderly man phone', 'family home laughing'] },
    { h: 'Fridge khola, khana gayab tha! 👀', s: 'Raat ko bacha hua cake fridge me rakha tha.', b: 'Subah dabba khaali, sirf ek chamach bacha tha.', p: 'Bhai bola, cake kharab na ho isliye kha liya! 😂', c: 'Aapke ghar me khana sabse pehle kaun gayab karta hai?', t: 'CAKE KAUN KHAYA?', q: ['open fridge kitchen', 'family kitchen home', 'cake plate kitchen'] },
    { h: 'Mehman aaye, ghar badal gaya! 😂', s: 'Mummy boli, mehman aa rahe hain, sofa saaf karo.', b: 'Dus minute me pura ghar hotel jaisa ho gaya.', p: 'Mehman bole, hum toh bas chai peene aaye the! 😂', c: 'Mehman aane par aapke ghar me kya hota hai?', t: 'MEHMAN AA GAYE!', q: ['family guests home tea', 'living room sofa home', 'indian family home'] },
  ],
  quick_hacks: [
    { h: 'Chopping board fisalta hai? Ye karo! 🤯', s: 'Sabzi kaatte time board baar baar hilta tha.', b: 'Board ke neeche geela kapda bichha do.', p: 'Board jam gaya, kaatna safe aur fast ho gaya!', c: 'Aap ye trick pehle se use karte the kya?', t: 'BOARD NAHI FISLEGA', q: ['chopping vegetables kitchen', 'kitchen knife board', 'cooking kitchen hands'] },
    { h: 'Paani jaldi ubalna hai? Dhakkan lagao! 🤯', s: 'Chai ka paani ubalne me time lag raha tha.', b: 'Bartan par dhakkan lagate hi bhaap andar ruk gayi.', p: 'Paani jaldi ubla, gas bhi kam lagi!', c: 'Aap chai banate time dhakkan lagate ho kya?', t: 'CHAI JALDI BANEGI', q: ['boiling water pot kitchen', 'making tea kitchen', 'steam pot cooking'] },
    { h: 'Masala dabba hamesha confuse karta hai?', s: 'Har dabbe me haath daal kar soonghna padta tha.', b: 'Dhakkan par chhota sa naam likh kar chipka do.', p: 'Ab ek nazar me sahi masala mil jata hai!', c: 'Aapke kitchen me sabse zyada confuse kya karta hai?', t: 'MASALA EK NAZAR ME', q: ['spice jars kitchen', 'indian spices bowls', 'kitchen shelves jars'] },
    { h: 'Phone charge slow hai? Pehle ye dekho!', s: 'Phone ghanto se charge par tha, battery slow badhi.', b: 'Cable purani thi aur cover garam ho raha tha.', p: 'Achhi cable lagayi, charging normal ho gayi!', c: 'Aapka phone kitne time me full charge hota hai?', t: 'CHARGING SLOW KYU?', q: ['phone charging cable', 'smartphone charging home', 'mobile phone hands'] },
  ],
  heartwarming: [
    { h: 'Ek chhoti madad ne din bana diya ❤️', s: 'Baarish me ek budhi aunty bag lekar khadi thi.', b: 'Ek ladki ne apna chhata unke upar kar diya.', p: 'Aunty boli, beta tum meri beti jaisi ho. ❤️', c: 'Aapne last time kisi ajnabi ki madad kab ki thi?', t: 'CHHOTA SA PAL', q: ['helping elderly woman rain', 'umbrella rain street', 'kindness helping people'] },
    { h: 'Usne apna khana baant diya! ❤️', s: 'School me ek baccha tiffin bhool gaya tha.', b: 'Dost ne bina bole apna aadha tiffin aage badha diya.', p: 'Dono haste hue khaye, khana dugna lagaa. ❤️', c: 'Aapka sabse achha dost kaun hai, naam batao?', t: 'AADHA TIFFIN, PURA PYAAR', q: ['children sharing food school', 'school lunch friends', 'kids eating together'] },
    { h: 'Papa ne kaha nahi, kar dikhaya! ❤️', s: 'Beti ki cycle ka tyre subah puncture mila.', b: 'Papa chup chaap cycle theek karke gate par khade the.', p: 'Beti boli, Papa aap kamaal ho! ❤️', c: 'Aapke Papa ki konsi baat dil chhu gayi thi?', t: 'PAPA CHUP CHAAP', q: ['father daughter bicycle', 'repairing bicycle home', 'family home morning'] },
    { h: 'Ek glass paani, badi dua mili! ❤️', s: 'Garmi me ek mazdoor darwaze par paani maang raha tha.', b: 'Mummy ne thanda paani aur gud dono diye.', p: 'Wo bola, Maa aapka ghar hamesha bhara rahe. ❤️', c: 'Garmi me aap paani pilate ho kya bahar walo ko?', t: 'EK GLASS PAANI', q: ['glass of water hands', 'helping hands water', 'summer heat street india'] },
  ],
  satisfying: [
    { h: 'Mitti se ghada ek minute me! 😌', s: 'Kumhar ne geeli mitti chak par rakhi.', b: 'Haath ghumte gaye, mitti upar uthne lagi.', p: 'Ek minute me perfect ghada taiyaar ho gaya!', c: 'Aapne kabhi mitti ka ghada bante dekha hai?', t: 'MITTI SE GHADA', q: ['pottery making hands', 'clay pot wheel', 'potter hands clay'] },
    { h: 'Rang milte hi tasveer badal gayi! 😌', s: 'Safed kagaz par pehla neela rang laga.', b: 'Phir peela, laal aur hara rang judta gaya.', p: 'Aakhri brush se pura aasmaan chamak gaya!', c: 'Aapko painting dekhna pasand hai ya banana?', t: 'RANGON KA JADU', q: ['painting artist hands', 'watercolor painting process', 'brush painting colors'] },
    { h: 'Chai ka ye pal kitna sukoon hai! 😌', s: 'Ubalti chai chhanni se cup me girne lagi.', b: 'Bhaap uthi aur adrak ki khushboo fail gayi.', p: 'Pehla ghoont hi din ki thakaan le gaya.', c: 'Aap din me kitni baar chai peete ho?', t: 'CHAI KA SUKOON', q: ['pouring tea cup', 'making chai kitchen', 'steam tea cup'] },
    { h: 'Rangoli ka aakhri rang kamaal hai! 😌', s: 'Darwaze par safed rekha se design bana.', b: 'Laal, peela, hara rang ek ek karke bhara gaya.', p: 'Diya jalte hi rangoli jee uthi!', c: 'Aapke ghar rangoli kaun banata hai?', t: 'RANGOLI TAIYAAR', q: ['rangoli colors floor', 'diya lamp festival', 'colorful powder art'] },
  ],
  mini_drama: [
    { h: 'Usne darwaza khola, sab hairan! 👀', s: 'Raat gyarah baje darwaze par dastak hui.', b: 'Ghar walo ne socha, itni raat ko kaun hoga?', p: 'Darwaza khula toh saamne purana dost khada tha!', c: 'Aage kya hua hoga, aap guess karo?', t: 'RAAT KO KAUN AAYA?', q: ['door night house', 'dramatic city people', 'busy street india night'] },
    { h: 'Ek phone call ne sab badal diya! 👀', s: 'Interview ke liye wo ghar se nikal hi raha tha.', b: 'Tabhi phone baja, number anjaan tha.', p: 'Call sunte hi wo wapas baith gaya, muskura kar!', c: 'Phone par kya khabar mili hogi, batao?', t: 'EK PHONE CALL', q: ['man phone call street', 'smartphone call hands', 'city street people'] },
    { h: 'Bag me khoyi hui cheez mili! 👀', s: 'Purana bag saaf karte time ek lifafa gira.', b: 'Lifafe me dada ji ki purani chitthi thi.', p: 'Chitthi padhte hi pure ghar ki aankhein bhar aayi.', c: 'Chitthi me kya likha hoga, aapka guess kya hai?', t: 'PURANI CHITTHI MILI', q: ['old letter hands', 'reading letter home', 'family home emotional'] },
    { h: 'Train chhootne wali thi, phir kya hua? 👀', s: 'Station par train chal padne wali thi.', b: 'Wo bag lekar platform par bhaag raha tha.', p: 'Aakhri second me ek haath ne use kheench liya!', c: 'Wo haath kis ka hoga, guess karke batao?', t: 'AAKHRI SECOND', q: ['train station india', 'running platform train', 'busy railway station'] },
  ],
  facts_tech: [
    { h: 'Phone slow hai? Pehle storage dekho 📱', s: 'Apps khulne me time lag raha tha, phone atak raha tha.', b: 'Storage almost full thi, purane video bhare the.', p: 'Bekaar files hatayi, phone phir fast ho gaya!', c: 'Aapke phone me kitni storage bachi hai?', t: 'PHONE SLOW KYU?', q: ['smartphone technology', 'person smartphone', 'mobile phone hands'] },
    { h: 'Phone restart kiya? Fayda dekho! 📱', s: 'Phone hafton se band hi nahi hua tha.', b: 'Ek restart se atke hue apps fresh ho gaye.', p: 'Phone pehle se smooth chalne laga!', c: 'Aap phone kitne din me restart karte ho?', t: 'RESTART KA FAYDA', q: ['restart smartphone hand', 'person smartphone home', 'smartphone screen hands'] },
    { h: 'Brightness zyada hai? Battery gayi! 📱', s: 'Battery dopahar tak aadhi ho jati thi.', b: 'Brightness full thi aur screen time bhi zyada tha.', p: 'Auto brightness on kiya, battery zyada chali!', c: 'Aap brightness full rakhte ho ya auto par?', t: 'BATTERY JALDI KYU?', q: ['smartphone brightness screen', 'phone battery charging', 'person using smartphone'] },
    { h: 'OTP maange toh call kaat do! 📱', s: 'Call par koi bank wala bankar OTP maang raha tha.', b: 'Bank kabhi phone par OTP nahi maangta, ye yaad rakho.', p: 'Call kaat diya, paisa safe reh gaya!', c: 'Aapko kabhi aisi fake call aayi hai kya?', t: 'OTP MAT BATAO', q: ['phone call warning', 'smartphone security', 'person phone call home'] },
  ],
};
const HOOKS = Object.fromEntries(Object.entries(STORIES).map(([k, v]) => [k, v.map((s) => s.h)]));
/** Emotional code-animation mode: heartwarming/mini-drama topics and
 * strong emotional scripts get the 5-beat character story renderer
 * (emotional.js); baaki sab saaf fresh illustration (fresh.js,
 * owner 27 Dec — normal user ke liye yahi default hai). */
const animationStyleFor = (topic, lines) =>
  (['heartwarming', 'mini_drama'].includes(topic && topic.key) ||
   /emotional|dil chhu|aankhein bhar|aansu|judai|bichhad|pyaar|akela|tanha|intezaar|umeed/i
     .test((lines || []).join(' ')))
    ? 'emotional' : 'fresh';

/** Seasonal trend angle — ab trends.js ke calendar se (ek hi jagah
 * season/tyohar windows rehte hain). Live headline kabhi copy nahi. */
function trendAngle(date = new Date()) {
  return trends.seasonalAngle(date);
}
const seedNum = (seed, date) => Math.abs([...String(seed || '')]
  .reduce((a, c) => a + c.charCodeAt(0), 0) +
  Math.floor((date ? date.getTime() : Date.now()) / 86400000));
function storyFor(topic, seed, date) {
  const list = STORIES[topic.key] || STORIES.relatable_comedy;
  return list[seedNum(seed, date) % list.length];
}
function hookFor(topic, seed, date) { return storyFor(topic, seed, date).h; }

/* ---------------- quality gate ---------------- */
const FILLER = [/end tak dekho/i, /best part last/i, /sabke saath hota hai/i,
  /pehle problem dekho/i, /asaan wala tareeka/i, /video dekho/i,
  /aaj ke video me/i, /welcome to/i, /like (karo|share)/i, /subscribe karo/i];
const FALSE_CLAIM = [/\b100\s?%/i, /guarantee/i, /pakka viral/i, /viral hoga/i,
  /\b\d{2,3}\s?%\s*(logo|log|people)/i, /sabse best/i, /number one/i];
const words = (s) => String(s || '').trim().split(/\s+/).filter(Boolean);
const isCta = (s) => /\?/.test(s) && /(comment|batao|bataye|guess|aap)/i.test(s);
const hasCuriosity = (s) => /(\?|!|ruko|kyu|kaise|last|aakhri|ek |sirf|phir jo|gayab|hairan)/i.test(s);

/* ---- voice-duration timing (25 Dec fix) ----
 * Hindi TTS speaks ~2.2 words/sec. A 5-line ~45-word script is only
 * ~20s of voice, but videos were fixed at 35-45s (150s long) with
 * captions spread evenly over the whole video — subtitles ran ahead
 * of / behind the voice and a long silent tail remained. Now the
 * script is expanded to the target duration's word count, and the
 * renderer trims the video to actual voice + short outro. */
const WORDS_PER_SEC = 2.2;
const OUTRO_SECONDS = 2.4; // end CTA after voice finishes
/** Words needed so voice fills target seconds (minus outro).
 * Expansion is capped at 75s of voice: a 150s slot with a template
 * script cannot honestly fill 150s, so the renderer trims instead
 * of padding with filler. */
function targetWords(seconds) {
  const secs = Math.min(75, Math.max(10, Number(seconds) || 40));
  return Math.round(Math.max(10, secs - OUTRO_SECONDS) * WORDS_PER_SEC);
}
const scriptWords = (lines) => (lines || []).reduce((a, l) => a + words(l).length, 0);
const estVoiceSeconds = (lines) => scriptWords(lines) / WORDS_PER_SEC;
/** Original scene-detail lines per topic, inserted before the
 * punchline to lengthen a short script to the target duration.
 * Rotated by seed so two users do not get identical padding. */
const EXPANDERS = {
  relatable_comedy: [
    'Ghar wale ek dusre ko dekh kar hasne lage.',
    'Chai ka cup haath me tha, baat wahi ruk gayi.',
    'Sabko laga, ye toh roz ki kahani hai.',
    'Ek pal ke liye pura ghar chup ho gaya.',
    'Phir hasi rukne ka naam hi nahi le rahi thi.',
    'Ye chhoti baat pure din yaad aati rahi.'],
  quick_hacks: [
    'Pehle ye kaam me dugna time lag jata tha.',
    'Ghar par maujood cheez se hi kaam ho gaya.',
    'Ek baar try kiya toh farak saaf dikh gaya.',
    'Na paisa laga, na koi naya saaman aaya.',
    'Ab ye tareeka roz kaam aata hai.',
    'Chhoti si trick, lekin time bahut bach gaya.'],
  heartwarming: [
    'Aas paas ke log bhi muskura kar dekhne lage.',
    'Us pal me koi bada shabd nahi bola gaya.',
    'Bas ek chhoti si madad, aur dil khush ho gaya.',
    'Jaate jaate dono ne ek dusre ko dua di.',
    'Ye pal din bhar mann me ghumta raha.',
    'Insaaniyat abhi bhi zinda hai, ye dikh gaya.'],
  satisfying: [
    'Haath ki speed dekh kar aankhein ruk gayi.',
    'Har step pehle se zyada saaf dikh raha tha.',
    'Rang aur roshni dono ek saath chamak uthe.',
    'Aakhri touch se pehle ek pal ki khamoshi thi.',
    'Dekhne wale bas dekhte hi reh gaye.',
    'Mehnat ka result saamne tha, bina bole.'],
  mini_drama: [
    'Sabki saansein ek pal ke liye ruk gayi.',
    'Kisi ko samajh nahi aaya, aage kya hoga.',
    'Waqt jaise wahi tham sa gaya tha.',
    'Ek chhoti si harkat ne pura mahaul badal diya.',
    'Dil zor zor se dhadakne laga tha.',
    'Jo socha tha, waisa bilkul nahi nikla.'],
  facts_tech: [
    'Pehle lagta tha, phone hi kharab ho gaya hai.',
    'Setting me jaakar ek chhota sa badlav kiya.',
    'Farak dusre hi din saaf dikhne laga.',
    'Na naya phone liya, na paisa kharch hua.',
    'Ye baat bahut kam logo ko pata hoti hai.',
    'Ab ye dikkat dobara nahi aayi.'],
};
/** Expand scriptLines to ~target words for `seconds`, inserting
 * scene-detail lines before punchline+CTA (last two lines stay).
 * Returns {lines, added}. No-op when already long enough. */
function expandScript(lines, topic, opts = {}) {
  const target = targetWords(opts.seconds || (opts.long ? 75 : 40));
  const out = [...lines];
  let added = 0;
  if (scriptWords(out) >= target * 0.95) return { lines: out, added };
  const pool = [...(EXPANDERS[topic?.key] || EXPANDERS.relatable_comedy)];
  const rot = seedNum(opts.seed, opts.date) % pool.length;
  const ordered = [...pool.slice(rot), ...pool.slice(0, rot)];
  // Season wali ek hi filler line har user ke script me jaati thi
  // (owner: "ek jaisa video") — hata di. Expansion sirf topic ke
  // apne scene-detail lines se hoga, har niche ka alag.
  const angleLine = null;
  const generic = [
    'Chhoti si baat hai, lekin asar bada hota hai.',
    'Us din ke baad sab kuch thoda badal gaya.',
    'Ghar laut kar bhi wahi pal yaad aata raha.',
    'Kuch pal bina bole hi sab keh jate hain.',
    'Ye kahani yahi khatam nahi hoti, doston.',
    'Kal ka din ek nayi umeed lekar aayega.'];
  for (const extra of [...ordered, ...generic]) {
    if (scriptWords(out) >= target * 0.95) break;
    if (out.includes(extra)) continue;
    out.splice(Math.max(1, out.length - 2), 0, extra);
    added++;
  }
  return { lines: out, added };
}

/** Score a script pack 0-100. Honest, deterministic, no AI needed. */
function scorePack(pack) {
  const issues = [];
  const lines = (pack.scriptLines || []).filter((l) => String(l).trim());
  let score = 0;
  const hook = pack.hook || lines[0] || '';
  if (hook && words(hook).length <= 10 && hasCuriosity(hook)) score += 20;
  else issues.push('weak_hook');
  if (lines.length >= 5 && lines.length <= 20) score += 15;
  else issues.push('line_count');
  const lens = lines.map((l) => words(l).length);
  if (lens.length && lens.every((n) => n >= 3 && n <= 16)) score += 15;
  else issues.push('line_length');
  const middle = lines.slice(1, -2).join(' ');
  if (words(middle).length >= 12 && new Set(lines.map((l) => l.toLowerCase())).size === lines.length) score += 10;
  else issues.push('thin_story');
  const punch = pack.punchline || lines[lines.length - 2] || '';
  if (punch && !FILLER.some((r) => r.test(punch)) &&
      (/!|❤️|😂|👀/.test(punch) || words(punch).length >= 6)) score += 20;
  else issues.push('weak_punchline');
  if (lines.length && isCta(lines[lines.length - 1])) score += 10;
  else issues.push('missing_cta');
  const all = lines.join(' ');
  if (!FILLER.some((r) => r.test(all)) && !FALSE_CLAIM.some((r) => r.test(all))) score += 10;
  else issues.push('filler_or_false_claim');
  return { score, issues, structure: 'hook>setup>build>punchline>cta' };
}

/** Auto-improve any candidate: hook first, filler/false claims out,
 * missing story/punchline/CTA filled from the story bank, lines
 * trimmed to speakable length. Marks quality.repaired honestly. */
function improvePack(pack, topic, opts = {}) {
  const story = storyFor(topic, opts.seed, opts.date);
  let repaired = false;
  const clean = (s) => String(s || '')
    .replace(/\b100\s?%/gi, '').replace(/guarantee/gi, '')
    .replace(/pakka viral/gi, 'mazedaar').replace(/\s+/g, ' ').trim();
  let lines = (pack.scriptLines || []).map(clean).filter(Boolean)
    .filter((l) => { const f = FILLER.some((r) => r.test(l)) ||
      FALSE_CLAIM.some((r) => r.test(l)) || words(l).length < 3;
      if (f) repaired = true; return !f; });
  lines = [...new Set(lines)].map((l) => words(l).slice(0, 16).join(' '));
  const hook = clean(pack.hook) && words(pack.hook).length <= 10 && hasCuriosity(pack.hook)
    ? clean(pack.hook) : story.h;
  if (hook !== clean(pack.hook)) repaired = true;
  if (lines[0] !== hook) { lines = [hook, ...lines.filter((l) => l !== hook)]; repaired = true; }
  // Ensure a real story middle (setup + build), not just hook+CTA.
  if (lines.length < 5) {
    lines = [hook, story.s, story.b, ...lines.slice(1)];
    repaired = true;
  }
  // Ensure punchline sits second-last, CTA last.
  let punch = clean(pack.punchline);
  if (!punch || FILLER.some((r) => r.test(punch))) {
    punch = lines.length >= 5 && /!|❤️|😂|👀/.test(lines[lines.length - 2] || '')
      ? lines[lines.length - 2] : story.p;
    if (punch === story.p) repaired = true;
  }
  let cta = lines[lines.length - 1];
  if (!isCta(cta)) { cta = story.c; repaired = true; }
  lines = lines.filter((l) => l !== punch && l !== cta);
  lines = [...lines.slice(0, opts.long ? 10 : 8), punch, cta];
  const expanded = expandScript(lines, topic, opts);
  if (expanded.added) { lines = expanded.lines; repaired = true; }
  if (lines.length < 5) lines = [hook, story.s, story.b, punch, cta];
  const out = { ...pack, hook, punchline: punch, scriptLines: lines,
    title: clean(pack.title).slice(0, 100) || `${hook} | ${topic.label} #shorts`,
    thumbnailText: (clean(pack.thumbnailText) || story.t).split(/\s+/).slice(0, 5).join(' ').slice(0, 42),
    pinnedComment: isCta(pack.pinnedComment) ? pack.pinnedComment : cta,
    animationStyle: animationStyleFor(topic, lines) };
  out.quality = { ...scorePack(out), repaired };
  return out;
}

function templatePack(topic, { language = 'hi', long = false, seed, date, seconds } = {}) {
  const story = storyFor(topic, seed, date);
  const angle = trendAngle(date);
  const lines = expandScript([story.h, story.s, story.b, story.p, story.c],
    topic, { seed, date, long, seconds }).lines;
  const hashtags = [...topic.tags, 'shorts', 'viral', 'trending'].map((t) => `#${t}`).join(' ');
  const pack = {
    source: 'template', topic: topic.key, language,
    title: `${story.h} | ${topic.label} #shorts`.slice(0, 100),
    description: `${lines.join('\n')}\n\n${hashtags}`,
    caption: `${story.h}\n${story.c}\n${hashtags}`,
    hashtags, tags: [...topic.tags, 'shorts'], categoryId: '24', // Entertainment
    scriptLines: lines, stockQuery: story.q[0], stockQueries: story.q,
    visualPrompt: cinematicVisualPrompt(story.q[0]),
    pinnedComment: story.c, hook: story.h, punchline: story.p,
    thumbnailText: story.t, trendAngle: angle,
    animationStyle: animationStyleFor(topic, lines),
  };
  pack.quality = { ...scorePack(pack), repaired: false };
  return pack;
}

/* ---- 3D cinematic visual prompt (original keyword set, 26 Dec) ----
 * Plain words like "beautiful, be creative" tell a video/image model
 * nothing. These concrete camera/light/depth keywords are what make a
 * scene look 3D and cinematic instead of flat. Wording is our own. */
const CINEMATIC_3D_KEYWORDS = [
  'layered depth: foreground, midground and background',
  'slow orbital camera move with gentle parallax',
  'soft volumetric light rays through light haze',
  'warm key light with a cool rim light on the subject',
  'rich surface detail on wood, cloth and stone',
  'shallow depth of field, subject in sharp focus',
  'cinematic warm-and-teal colour grade',
  'soft shadows with glowing practical lights',
];
const cinematicVisualPrompt = (scene) =>
  `${String(scene || 'a warm Indian home scene').trim()}, ` +
  `${CINEMATIC_3D_KEYWORDS.join(', ')}, vertical 9:16, no text, no watermark`;

const packPrompt = (topic, opts) =>
  `Write ONE original short-video script in ${opts.language === 'hi' ? 'simple Hindi (Roman script, spoken style)' : opts.language} ` +
  `on topic category "${topic.label}", seasonal angle "${trendAngle(opts.date)}" (use naturally, never copy a news headline). ` +
  'Use this exact structure: scriptLines[0]=HOOK under 9 words, curiosity question or surprise, no false claim; ' +
  '[1]=SETUP with a specific person, place and problem; [2]=BUILD with dialogue or escalation ("Mummy boli...", "Papa bole..."); ' +
  '[3]=PUNCHLINE, a concrete twist/reveal the viewer did not expect; [4]=CTA, one genuine question asking the viewer about their own experience. ' +
  (opts.long ? 'For a long video use 8 scriptLines: hook, setup, build, build, twist-build, punchline, lesson, CTA. ' : 'Use exactly 5 scriptLines. ') +
  'Every line maximum 12 words, speakable in one breath. BANNED filler: "end tak dekho", "best part last me", ' +
  '"aaj ke video me", "like karo", "subscribe karo", percentages, guarantees, viral claims. ' +
  'The story must be specific enough to picture: names/relations, objects, one small dialogue. ' +
  'Also write "visualPrompt": one English 3D cinematic scene prompt for the setup scene. Never use empty words ' +
  'like "beautiful" or "be creative"; instead name concrete camera, light and depth details, for example: ' +
  CINEMATIC_3D_KEYWORDS.join('; ') + '. End it with "vertical 9:16, no text, no watermark". ' +
  'Return ONLY JSON: {"title":"<=90 chars with hook","hook":"line0","punchline":"twist line","thumbnailText":"3-5 big words",' +
  '"description":"story in 3-4 lines","caption":"hook + question","hashtags":"#a #b #c #d #e","tags":["a","b"],' +
  '"scriptLines":["hook","setup","build","punchline","cta"],"visualPrompt":"3D cinematic scene prompt as instructed",' +
  '"stockQuery":"english stock search matching setup scene",' +
  '"stockQueries":["setup scene","build scene","punchline scene"],"pinnedComment":"same question as CTA"}. ' +
  'No copyrighted text, no copied creator dialogue, no false claims, no engagement bait.';
let fetchImpl = (...a) => fetch(...a);
function _setFetch(fn) { fetchImpl = fn || ((...a) => fetch(...a)); }

/** Merge an AI reply over the template so missing/bad fields can never
 * break the render, then run the quality gate (improve + score). */
function parsePack(topic, opts, source, text) {
  const base = templatePack(topic, opts);
  const raw = JSON.parse(String(text).replace(/```json|```/g, '').trim());
  const str = (v, fb, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : fb);
  const lines = Array.isArray(raw.scriptLines)
    ? raw.scriptLines.filter((l) => typeof l === 'string' && l.trim()).map((l) => l.trim().slice(0, 140)).slice(0, 10)
    : [];
  const queries = [...(Array.isArray(raw.stockQueries) ? raw.stockQueries : []), raw.stockQuery,
    ...(topic.queries || []), topic.query]
    .filter((q) => typeof q === 'string' && q.trim()).map((q) => q.trim().slice(0, 60));
  const merged = { ...base, source, topic: topic.key, language: opts.language, categoryId: '24',
    title: str(raw.title, base.title, 100), description: str(raw.description, base.description, 1200),
    caption: str(raw.caption, base.caption, 400), hashtags: str(raw.hashtags, base.hashtags, 200),
    tags: Array.isArray(raw.tags) && raw.tags.length
      ? raw.tags.filter((x) => typeof x === 'string').slice(0, 12) : base.tags,
    scriptLines: lines.length >= 2 ? lines : base.scriptLines,
    stockQuery: queries[0], stockQueries: [...new Set(queries)].slice(0, 4),
    visualPrompt: str(raw.visualPrompt, cinematicVisualPrompt(queries[0]), 600),
    pinnedComment: str(raw.pinnedComment, base.pinnedComment, 200),
    hook: str(raw.hook, lines[0] || base.hook, 90),
    punchline: str(raw.punchline, '', 140) || undefined,
    thumbnailText: str(raw.thumbnailText, base.thumbnailText, 42),
    trendAngle: base.trendAngle };
  return improvePack(merged, topic, opts);
}
const timeout = (ms) => (AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined);

async function geminiPack(topic, opts) {
  const res = await fetchImpl(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(opts.geminiKey)}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: packPrompt(topic, opts) }] }] }),
      signal: timeout(10000) });
  if (!res.ok) throw new Error(`gemini_${res.status}`);
  const data = await res.json();
  return parsePack(topic, opts, 'gemini', data?.candidates?.[0]?.content?.parts?.[0]?.text || '');
}

/** Claude (Anthropic Messages API) with the user's own connected key. */
async function claudePack(topic, opts) {
  const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': opts.claudeKey, 'anthropic-version': '2023-06-01',
      'Content-Type': 'application/json' },
    body: JSON.stringify({ model: opts.claudeModel || config.keys.claudeModel, max_tokens: 900,
      messages: [{ role: 'user', content: packPrompt(topic, opts) }] }),
    signal: timeout(10000) });
  if (!res.ok) throw new Error(`claude_${res.status}`);
  const data = await res.json();
  const text = (data?.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  return parsePack(topic, opts, 'claude', text);
}

/** OpenAI-compatible chat APIs: Grok (xAI), OpenAI, HuggingFace router.
 * HuggingFace honest note: needs the user's HF token AND credits/PRO —
 * free accounts get no inference credits, and there is no no-key route. */
async function chatPack(topic, opts, { source, url, key, model }) {
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, max_tokens: 900,
      messages: [{ role: 'user', content: packPrompt(topic, opts) }] }),
    signal: timeout(10000) });
  if (!res.ok) throw new Error(`${source}_${res.status}`);
  const data = await res.json();
  return parsePack(topic, opts, source, data?.choices?.[0]?.message?.content || '');
}
const grokPack = (topic, opts) => chatPack(topic, opts, { source: 'grok',
  url: 'https://api.x.ai/v1/chat/completions', key: opts.grokKey,
  model: opts.grokModel || config.keys.grokModel });
const openaiPack = (topic, opts) => chatPack(topic, opts, { source: 'openai',
  url: 'https://api.openai.com/v1/chat/completions', key: opts.openaiKey,
  model: opts.openaiModel || config.keys.openaiModel });
const groqPack = (topic, opts) => chatPack(topic, opts, { source: 'groq',
  url: 'https://api.groq.com/openai/v1/chat/completions', key: opts.groqKey,
  model: opts.groqModel || config.keys.groqModel });
const huggingFacePack = (topic, opts) => chatPack(topic, opts, { source: 'huggingface',
  url: 'https://router.huggingface.co/v1/chat/completions', key: opts.hfToken,
  model: opts.hfModel || config.keys.hfModel });

const QUALITY_PASS = 75;
async function makePackInner({ topicKey, language = 'hi', long = false, seconds, allowedTopics,
  seed, geminiKey, claudeKey, grokKey, openaiKey, groqKey, hfToken, date, qualityTier,
  niche, topicHistory, topicPerformance, liveTrendSignals,
  instagramTrendSignals } = {}) {
  // Premium: script gate 90 aur saare connected AI try karke BEST script
  // (Normal: gate 75, pehla pass chal jata hai — fast). Dono roz 1 video.
  const premium = qualityTier === 'premium';
  const gate = premium ? 90 : QUALITY_PASS;
  // Trend system: topicKey na diya ho toh GOD AI khud topic chunta hai
  // (season/tyohar + weekday + niche + purane views + live category
  // signal - repeat penalty). Reasons pack.trend me milte hain.
  const packDate = date ? new Date(`${date}T12:00:00Z`) : new Date();
  const trendPick = topicKey ? null : trends.pickTopic({ topics: TOPICS,
    date: packDate, seed, allowedTopics, niche,
    history: topicHistory || [], performance: topicPerformance,
    liveSignals: liveTrendSignals || null,
    instagramSignals: instagramTrendSignals || null });
  const topic = TOPICS.find((t) => t.key === topicKey) ||
    TOPICS.find((t) => t.key === trendPick.topicKey) ||
    topicForDate(packDate, allowedTopics, seed);
  const opts = { language, long, seconds, seed, date: date ? new Date(`${date}T12:00:00Z`) : new Date(),
    geminiKey: geminiKey || config.keys.gemini,
    claudeKey: claudeKey || config.keys.claude,
    grokKey: grokKey || config.keys.grok,
    openaiKey: openaiKey || config.keys.openai,
    // Owner Groq free tier (env) or the user's own connected Groq key.
    groqKey: groqKey || config.keys.groq,
    hfToken: hfToken || config.keys.huggingface };
  // Only providers the user really connected (or owner env) are tried;
  // any failure (quota/billing/model) falls through, post never stops.
  // Quality gate: a candidate scoring >= QUALITY_PASS ships at once;
  // a weak one is kept only if nothing better (next AI / story bank)
  // beats it — weak script never wins by default.
  const attempts = [
    opts.geminiKey && (() => geminiPack(topic, opts)),
    opts.claudeKey && (() => claudePack(topic, opts)),
    opts.grokKey && (() => grokPack(topic, opts)),
    opts.openaiKey && (() => openaiPack(topic, opts)),
    opts.groqKey && (() => groqPack(topic, opts)),
    opts.hfToken && (() => huggingFacePack(topic, opts)),
  ].filter(Boolean);
  const deadline = Date.now() + 20000; let best = null;
  for (const attempt of attempts) { if (Date.now() > deadline) break;
    try {
      const pack = await attempt();
      if (!best || pack.quality.score > best.quality.score) best = pack;
      if (!premium && pack.quality.score >= gate) { if (trendPick) { pack.trend = trendPick; pack.trendAngle = trendPick.angle; } return pack; }
      if (premium && pack.quality.score >= gate && attempts.length === 1) { if (trendPick) { pack.trend = trendPick; pack.trendAngle = trendPick.angle; } return pack; }
    } catch { /* try next connected AI */ }
  }
  const template = templatePack(topic, { language, long, seconds, seed, date: opts.date });
  const winner = best && best.quality.score >= template.quality.score ? best : template;
  winner.quality = { ...winner.quality, gate, qualityTier: premium ? 'premium' : 'normal' };
  if (trendPick) {
    winner.trend = trendPick;
    winner.trendAngle = trendPick.angle;
  }
  return winner;
}

const REPLIES = [
  'Bahut dhanyavaad ❤️ aapko konsa part sabse pasand aaya?',
  'Thank you so much 🙏 kal phir ek naya video aayega!',
  'Aapka support hi hamari taakat hai ❤️',
  'Sahi kaha aapne 😊 aapke saath bhi aisa hua hai kya?',
];
function replyFor(commentText, seed = 0) {
  const t = String(commentText || '').toLowerCase();
  if (/https?:|www\.|whatsapp|telegram|earn|paisa kamao|free money/.test(t)) return null; // spam: skip
  if (/brand|collab|sponsor|promotion|business|deal/.test(t)) return null; // offer: owner decides, no auto-reply
  if (/bura|bekar|worst|hate|dislike/.test(t)) return 'Feedback ke liye dhanyavaad 🙏 agla video aur behtar banayenge.';
  if (/\?/.test(t)) return 'Achha sawal hai 😊 jawab agle video me dunga/dungi, jude rahiye!';
  return REPLIES[Math.abs(seed) % REPLIES.length];
}

async function makePack(o={}){const f=new Promise(r=>setTimeout(()=>r(templatePack(o)),25000));return Promise.race([makePackInner(o),f]);} module.exports = { TOPICS, STORIES, topicForDate, templatePack, makePack, hookFor,
  CINEMATIC_3D_KEYWORDS, cinematicVisualPrompt, packPrompt,
  WORDS_PER_SEC, OUTRO_SECONDS, targetWords, scriptWords, estVoiceSeconds, expandScript,
  trendAngle, scorePack, improvePack, QUALITY_PASS,
  claudePack, groqPack, grokPack, openaiPack, huggingFacePack, replyFor, _setFetch };
