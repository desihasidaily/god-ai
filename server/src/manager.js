'use strict';
/**
 * GOD AI Full Manager — paid service (owner rule 26 Dec 2026).
 * Sirf ek naya Gmail login karo, Manager Assistant pura social media
 * sambhalta hai: channel setup guide, image/bio, roz video, SEO,
 * trend nazar, AI influencer, comment/message reply, competitor check.
 *
 * Price decide kiya: Rs 2,499/month. Reason: human social media agency
 * Rs 5,000-15,000/month leti hai; Pro Rs 299 sirf quality hai. Full
 * Manager roz ka pura kaam hai, isliye Pro se upar, agency se bohot
 * sasta — pehle user aayenge, baad me price badh sakta hai.
 *
 * Sach wali limits (fake promise nahi):
 *  - Gmail/YouTube account banana aur login user ko khud karna hoga
 *    (official page par ek tap) — GOD AI password kabhi nahi leta,
 *    fake account nahi banata.
 *  - AI influencer hamesha "AI" label ke sath — asli insaan ka jhooth nahi.
 *  - Dusre channel ka sirf public trend/format samjha jata hai,
 *    unka video/script/music copy nahi hota.
 *  - Like/comment/message reply sirf apne account par, spam/fake
 *    engagement nahi. Paisa/deal/delete = owner approval.
 *  - Views/followers/income guarantee nahi.
 *  - Payment server verify ke baad hi Manager active hoga.
 */
const MANAGER_PLAN = {
  id: 'manager', label: 'Full Manager', priceInr: 2499,
  amountPaise: 249900, period: 'month', videosPerDay: 1,
  qualityTier: 'premium',
};

const MANAGER_AGENTS = [
  { id: 'manager', name: 'Manager Assistant', emoji: '👑',
    role: 'Pura social media sambhalta hai — sab assistant ko kaam baantta hai, roz ka plan khud banata hai',
    lane: 'manager', concurrency: 1, managerOnly: true },
  { id: 'setup', name: 'Setup Assistant', emoji: '🛠️',
    role: 'Channel khulwana, profile photo, banner, bio, handle — step by step ready karke deta hai',
    lane: 'manager', concurrency: 1, managerOnly: true },
  { id: 'trend_scout', name: 'Trend Scout Assistant', emoji: '🔭',
    role: 'Roz trend aur dusre AI channel ke public video dekh kar samajhta hai kya chal raha hai',
    lane: 'manager', concurrency: 2, managerOnly: true },
  { id: 'influencer', name: 'Influencer Assistant', emoji: '🌟',
    role: 'AI influencer character banata hai — naam, look, style, bolne ka andaaz, hamesha AI label ke sath',
    lane: 'manager', concurrency: 1, managerOnly: true },
  { id: 'engagement', name: 'Engagement Assistant', emoji: '💬',
    role: 'Comment, message ka reply, like/share — apne account par, spam bina',
    lane: 'manager', concurrency: 2, managerOnly: true },
  { id: 'seo', name: 'SEO Assistant', emoji: '🔍',
    role: 'Har video ka title, description, hashtag, tag aur thumbnail text SEO ke hisab se',
    lane: 'manager', concurrency: 2, managerOnly: true },
];

/**
 * Payment se pehle user ko channel ka naam + channel niche (topic) dono
 * likhne hain (owner rule 26 Dec 2026) — dono compulsory, aur koi field
 * nahi. Dono payment ke sath Razorpay notes me jate hain, taaki payment
 * verify hote hi Setup Assistant usi naam aur niche par channel ready
 * kare. Naam ya niche khali/galat ho toh payment page khulega hi nahi —
 * Full Manager niche ke bina kaam nahi karega.
 */
function channelNameStep(rawName = '', rawNiche = '') {
  const channelName = String(rawName).trim().replace(/\s+/g, ' ');
  const channelNiche = String(rawNiche).trim().replace(/\s+/g, ' ');
  const base = { onlyField: false,
    fieldsBeforePayment: ['channel_name', 'channel_niche'],
    label: 'Apne channel ka naam + niche likho',
    hint: 'Payment se pehle channel naam aur niche (topic) dono likho — dono zaroori hain' };
  if (channelName.length < 2)
    return { ...base, ok: false, channelName, channelNiche,
      error: 'Pehle apne channel ka naam likho, phir payment karo' };
  if (channelName.length > 50)
    return { ...base, ok: false, channelName, channelNiche,
      error: 'Channel ka naam 50 character se chhota rakho' };
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._\-&']*$/u.test(channelName))
    return { ...base, ok: false, channelName, channelNiche,
      error: 'Channel naam me sirf akshar, number, space, . _ - & chalega' };
  if (channelNiche.length < 2)
    return { ...base, ok: false, channelName, channelNiche,
      error: 'Channel niche (topic) bhi likho — Full Manager niche ke bina kaam nahi karega. Example: Hindi comedy' };
  if (channelNiche.length > 60)
    return { ...base, ok: false, channelName, channelNiche,
      error: 'Channel niche 60 character se chhota rakho' };
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._\-&'/]*$/u.test(channelNiche))
    return { ...base, ok: false, channelName, channelNiche,
      error: "Channel niche me sirf akshar, number, space, . _ - & / ' chalega" };
  return { ...base, ok: true, channelName, channelNiche, error: null,
    razorpayNotes: { plan: 'manager', channel_name: channelName,
      channel_niche: channelNiche } };
}

/** Setup checklist: kya ho gaya, kya baki, agla step kiska hai. */
function setupChecklist(state = {}) {
  const steps = [
    { id: 'channel_name', label: 'Channel ka naam + niche likho (payment se pehle dono)',
      owner: 'user',
      done: channelNameStep(state.channelName || '', state.channelNiche || '').ok,
      hint: 'Payment se pehle channel naam aur niche (topic) dono likho — dono zaroori hain' },
    { id: 'gmail_login', label: 'Naya Gmail login', owner: 'user',
      done: !!state.gmailConnected,
      hint: 'Official Google page par login karo — password GOD AI ko kabhi mat do' },
    { id: 'youtube_channel', label: 'YouTube channel kholo', owner: 'user',
      done: !!state.youtubeConnected,
      hint: 'Ek tap me channel banta hai, naam/handle Setup Assistant ready dega' },
    { id: 'profile_image', label: 'Profile photo + banner', owner: 'god_ai',
      done: !!state.profileImageSet, hint: 'Setup Assistant image bana kar lagayega' },
    { id: 'bio', label: 'Bio / About likho', owner: 'god_ai',
      done: !!state.bioSet, hint: 'Setup Assistant bio likh kar lagayega' },
    { id: 'instagram', label: 'Instagram connect', owner: 'user',
      done: !!state.instagramConnected, hint: 'Official page par Allow dabao' },
    { id: 'facebook', label: 'Facebook Page connect', owner: 'user',
      done: !!state.facebookConnected, hint: 'Official page par Allow dabao' },
    { id: 'influencer', label: 'AI influencer character', owner: 'god_ai',
      done: !!state.influencerReady, hint: 'Influencer Assistant character banayega' },
    { id: 'first_video', label: 'Pehla video post', owner: 'god_ai',
      done: !!state.firstVideoPosted, hint: 'Maker + SEO + Distributor mil kar post karenge' },
  ];
  const next = steps.find((s) => !s.done) || null;
  return { steps, done: steps.filter((s) => s.done).length,
    total: steps.length, complete: !next, next };
}

/** Channel naam/handle/bio ke ready options (original, copy nahi). */
function channelSetupPack({ niche = 'daily videos', language = 'Hindi', channelName = '' } = {}) {
  const clean = String(niche).trim().toLowerCase().replace(/[^a-z0-9 ]/g, '');
  const words = clean.split(/\s+/).filter(Boolean).slice(0, 3);
  const base = words.map((w) => w[0].toUpperCase() + w.slice(1)).join(' ') || 'Daily Star';
  // Payment se pehle user ne jo naam likha, wahi pehla/pakka naam hai.
  const chosen = channelNameStep(channelName, niche);
  return {
    channelName: chosen.ok ? chosen.channelName : null,
    nameOptions: chosen.ok
      ? [chosen.channelName, `${base} Daily`, `${base} World`]
      : [`${base} Daily`, `${base} World`, `Roz ${base}`],
    handleOptions: words.length
      ? [`@${words.join('')}daily`, `@${words.join('')}world`, `@roz${words.join('')}`]
      : ['@dailystar', '@dailystarworld', '@rozdailystar'],
    bio: `Roz ${language} me ${niche} — naya video har din. AI ki madad se bana original content.`,
    profileImagePrompt: `Friendly flat cartoon mascot for ${niche}, bold colours, round frame, no text`,
    bannerPrompt: `Wide colourful banner for ${niche} channel, big empty centre for channel name, no text`,
  };
}

/** AI influencer persona — deterministic, hamesha AI label. */
function influencerPersona({ niche = 'comedy', language = 'Hindi', seed = '' } = {}) {
  const names = ['Aarav AI', 'Meera AI', 'Kabir AI', 'Anaya AI', 'Vihaan AI', 'Isha AI'];
  let h = 0; const s = `${niche}|${language}|${seed}`;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const name = names[h % names.length];
  return { name, aiLabel: true,
    disclosure: 'Ye AI character hai — asli insaan nahi.',
    niche, language,
    style: 'Roz ek hi look, ek hi awaaz, ek hi bolne ka andaaz — log pehchanenge',
    lookPrompt: `Original AI influencer character for ${niche}, friendly smile, colourful outfit, vertical portrait, no text, no real person likeness`,
    voiceStyle: `${language} me saaf, dost jaisi awaaz, hook pehle 2 second me` };
}

/** Competitor public metadata se sirf format/trend samjho, copy nahi. */
function competitorInsights(videos = []) {
  const list = (videos || []).filter((v) => v && v.title);
  if (!list.length) return { count: 0, insights: ['Abhi koi public video data nahi'] };
  const avgViews = Math.round(list.reduce((a, v) => a + (+v.views || 0), 0) / list.length);
  const top = [...list].sort((a, b) => (+b.views || 0) - (+a.views || 0))[0];
  const shortTitles = list.filter((v) => v.title.length <= 45).length;
  return { count: list.length, avgViews,
    insights: [
      `Sabse zyada chala format: "${String(top.title).slice(0, 60)}" jaisa topic angle (copy nahi, apna original banao)`,
      shortTitles >= list.length / 2
        ? 'Chhote title zyada chal rahe hain — title 45 character ke andar rakho'
        : 'Lambe title chal rahe hain — title me saaf fayda likho',
      `Average views ${avgViews} — apna target isse upar rakho, guarantee nahi`,
    ] };
}

/** Engagement reply rule: spam/deal/abuse alag, baki warm reply. */
function engagementAction(text = '') {
  const t = String(text).toLowerCase();
  if (/(http|www\.|free money|earn \$|crypto|whatsapp number|telegram.*join)/.test(t))
    return { action: 'hide_spam', reply: null };
  if (/(brand|collab|sponsor|promotion|rate|price|deal|paid)/.test(t))
    return { action: 'flag_owner', reply: 'Dhanyavaad! Team jald reply karegi. 🙏' };
  if (/(galat|bekar|hate|abuse|gali)/.test(t))
    return { action: 'calm_reply', reply: 'Sorry aapko pasand nahi aaya, agla video better hoga. 🙏' };
  if (t.includes('?'))
    return { action: 'answer', reply: 'Bahut achha sawal! Agle video me iska jawab denge. 😊' };
  return { action: 'thank', reply: 'Dhanyavaad! Aise hi support karte raho. ❤️' };
}

/** Har video ka SEO pack. */
function seoPack({ topic = '', niche = '', language = 'Hindi' } = {}) {
  const t = String(topic).trim() || 'Aaj ka khaas video';
  const tags = [t, niche, `${language} shorts`, 'viral shorts', 'daily video']
    .filter(Boolean).map((x) => String(x).toLowerCase());
  return {
    title: `${t} | ${language} Shorts`.slice(0, 90),
    description: `${t}\nRoz naya original video. AI ki madad se bana hai.\n#shorts #${String(niche || 'daily').replace(/\s+/g, '')}`,
    hashtags: ['#shorts', `#${String(niche || 'daily').replace(/\s+/g, '')}`, '#viral'],
    tags, thumbnailText: t.split(/\s+/).slice(0, 4).join(' ').toUpperCase(),
  };
}

/** Manager ka roz ka kaam plan — kaun assistant kya karega. */
function dailyManagerPlan({ date, trendTopic = '', setupComplete = false } = {}) {
  const tasks = [];
  if (!setupComplete) tasks.push({ agent: 'setup', task: 'Setup checklist ka agla step pura karo' });
  tasks.push(
    { agent: 'trend_scout', task: 'Aaj ka trend + dusre AI channel ke public video check karo' },
    { agent: 'manager', task: `Aaj ka topic final karo${trendTopic ? `: ${trendTopic}` : ''}` },
    { agent: 'influencer', task: 'AI influencer ka look/awaaz same rakho, AI label lagao' },
    { agent: 'maker', task: 'Roz 1 premium quality video banao (voice + music)' },
    { agent: 'seo', task: 'Title, description, hashtag, tag, thumbnail SEO karo' },
    { agent: 'distributor', task: 'YouTube/Instagram/Facebook par post karo' },
    { agent: 'engagement', task: 'Comment/message reply, like/share — spam hide, deal owner ko flag' },
    { agent: 'guardian', task: 'Problem check karo, page update karo' },
  );
  return { date: date || null, tasks };
}

module.exports = { MANAGER_PLAN, MANAGER_AGENTS, channelNameStep, setupChecklist,
  channelSetupPack, influencerPersona, competitorInsights,
  engagementAction, seoPack, dailyManagerPlan };
