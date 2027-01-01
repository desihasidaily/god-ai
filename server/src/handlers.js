'use strict';
/**
 * Real job handlers. A handler either does the work or throws/returns an
 * honest blocker — it never reports a fake upload/post/reply.
 * daily_autopilot: content pack -> render (stock or code) -> upload to
 * every connected platform in the schedule -> record post ids -> sweep
 * comments. Per-platform failures are collected, not hidden.
 */
const fs = require('node:fs');
const { config } = require('./config');
const store = require('./store');
const content = require('./content');
const trends = require('./trends');
const render = require('./render');
const providers = require('./providers');
const storage = require('./storage');
const { keysFor } = require('./keys');
const agents = require('./agents');
const plans = require('./plans');
const guardian = require('./guardian');
const editor = require('./editor'); // in-built pro editor QC gate
const verify = require('./verify');
const brandLib = require('./brand'); // fixed brand style per user // 5 verify agents: approve bina distribution nahi
const factory = require('./factory'); // 12-agent editing factory: plan/cuts/captions/sound/remake
const studioClips = require('./studio-clips'); // andar ka clips mode: request par ready clips se video, website par kuch nahi dikhta
const contentAgent = require('./content-agent'); // full automatic loop: research/hook bank/strategy/fact/frame/analytics

const JOB_TYPES = ['make_video', 'edit_video', 'analyse_video', 'seo',
  'upload_post', 'reply_comments', 'problem_solver', 'daily_autopilot', 'premake_video', 'raw_footage',
  'make_voice', 'studio_clip', 'content_analytics']; // voice halka alag lane; studio_clip Maker lane ek-ek (agents.js)

/** OWNER VIDEO LIFECYCLE RULE (2026-12-28, internal only — website par
 * kuch nahi badalta): video 1 din pehle premake karo (scheduler 20:00
 * IST kal ka video banata hai) -> bante hi account me upload + schedule
 * karo -> schedule/upload confirm hote hi local video file turant
 * delete karo. Local copy jama mat karo; private backup renderPack me
 * pehle hi ho jata hai (storage.backupVideo). Schedule fail ho toh
 * file mat udao — retry ke liye chahiye. Kal FB/IG baki ho toh
 * daily_autopilot usi ready pack se dobara render kar lega. */
const VIDEO_LIFECYCLE_RULE =
  'premake_1_day_before_upload_schedule_then_delete_local_immediately';

function deleteLocalVideoAfterUpload(video, results) {
  const confirmed = (results || []).some((r) => r && r.ok);
  if (!confirmed || !video || !video.filePath) {
    return { deleted: false, rule: VIDEO_LIFECYCLE_RULE,
      reason: confirmed ? 'no_local_file' : 'upload_not_confirmed_keep_local' };
  }
  const paths = [video.filePath,
    video.thumbnail && video.thumbnail.filePath].filter(Boolean);
  let deleted = 0;
  for (const p of paths) {
    try { fs.unlinkSync(p); deleted += 1; } catch { /* already gone */ }
  }
  return { deleted: deleted > 0, filesDeleted: deleted,
    fileName: video.fileName || null, rule: VIDEO_LIFECYCLE_RULE };
}

async function accountsFor(email, platforms) {
  const all = await store.listAccounts(email);
  return all.filter((a) => a.status === 'connected' &&
    (!platforms || platforms.includes(a.provider)));
}

async function publishToAll(email, pack, video, platforms, opts = {}) {
  // 5 VERIFY AGENTS GATE (owner rule): Maker ke baad sound/voice/
  // visual/editing/audience verify hoga, panel approve kare tabhi
  // Distributor upload karega. Purana premade bina verify ke aaye
  // toh yahi pehle verify hoga — bina check upload kabhi nahi.
  if (!video.verify && video.filePath && fs.existsSync(video.filePath)) {
    const plan = await planForEmail(email, await store.getSchedule(email).catch(() => null));
    const r = await verify.verifyVideoFile(video.filePath,
      { pack, qualityTier: plan.qualityTier, seconds: video.seconds, videoMeta: video });
    video.editorQc = video.editorQc || r.qc;
    video.verify = r.verify;
  }
  if (video.verify && !video.verify.approved) {
    return { results: [], verify: video.verify,
      blocker: `verify_panel_blocked_${video.verify.verdict}` };
  }
  const accounts = await accountsFor(email, platforms);
  if (!accounts.length) {
    return { results: [], blocker: 'no_connected_account_oauth_connect_first' };
  }
  // DISTRIBUTOR assistant: saare platform ek saath upload — pehle
  // YouTube khatam, fir Facebook, fir Instagram hota tha.
  const results = (await agents.runParallel(accounts, async (account) => {
    try {
      let posted;
      if (account.provider === 'youtube') {
        const thumbPath = video.thumbnail?.filePath ||
          (video.thumbnail?.fileName && `${render.mediaDir()}/${video.thumbnail.fileName}`);
        posted = await providers.youtubeUpload(account, { filePath: video.filePath,
          title: pack.title, description: pack.description, tags: pack.tags,
          categoryId: pack.categoryId,
          thumbnailPath: thumbPath && fs.existsSync(thumbPath) ? thumbPath : null,
          publishAt: opts.youtubePublishAt || null });
      } else if (account.provider === 'facebook') {
        posted = await providers.facebookUpload(account, { filePath: video.filePath,
          title: pack.title, description: pack.description });
      } else if (account.provider === 'instagram') {
        posted = await providers.instagramUpload(account, {
          videoUrl: render.publicMediaUrl(video.fileName), caption: pack.caption });
      } else return null;
      return { ...posted, accountId: account.accountId, ok: true };
    } catch (err) {
      return { platform: account.provider, accountId: account.accountId,
        ok: false, error: String(err.message || err).slice(0, 300) };
    }
  })).filter(Boolean);
  return { results, blocker: results.some((r) => r.ok) ? null : 'all_platform_uploads_failed' };
}

async function commentSweep(email, postIdsByPlatform = {}) {
  const accounts = await accountsFor(email, ['youtube', 'facebook', 'instagram']);
  // Distributor: teeno platform ke comments ek saath check/reply.
  return agents.runParallel(accounts, async (account) => {
    try {
      const r = await providers.replyToComments(account,
        { postIds: postIdsByPlatform[account.provider] || [] });
      await store.saveAccount({ ...account,
        meta: { ...(account.meta || {}), repliedIds: r.repliedIds } });
      return { platform: account.provider, replied: r.replied.length,
        skipped: r.skipped, flaggedOffers: r.flaggedOffers };
    } catch (err) {
      return { platform: account.provider, error: String(err.message || err).slice(0, 250) };
    }
  });
}

function istDate(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata',
    year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
/** Plan sirf server record se (user.settings / schedule) — payload se
 * kabhi nahi, warna koi bhi khud ko premium bol dega. Dono plan roz
 * 1 video; premium = better quality (plans.js). */
async function planForEmail(email, schedule) {
  const user = await store.getUser(email).catch(() => null);
  return plans.planFor(user, schedule);
}
async function buildPack(email, schedule, date, topicKey) {
  const plan = await planForEmail(email, schedule);
  const dayNumber = Math.floor(Date.parse(`${date}T12:00:00Z`) / 86400000);
  // 29 Dec: 150s long render OOM-killed the 512MB server repeatedly;
  // long only on a bigger server, short daily until then.
  const long = require('./memory').LIMIT_MB > 640 &&
    schedule.longVideoEveryDays > 0 &&
    dayNumber % schedule.longVideoEveryDays === 0;
  const seconds = Math.min(schedule.maxDurationSeconds || 180,
    long ? 150 : (schedule.durationSeconds || 45));
  const keys = await keysFor(email);
  // Trend system ke liye: user ke purane topic (repeat rokne + views
  // se seekhne ke liye) aur live category signal (fail ho toh null).
  let topicHistory = [];
  if (!topicKey) {
    const jobs = await store.listJobs({ limit: 60 }).catch(() => []);
    topicHistory = jobs
      .filter((j) => j.status === 'done' &&
        String((j.payload || {}).email || '').toLowerCase() === email &&
        (j.result || {}).topic)
      .slice(0, 14)
      .map((j) => ({ topic: j.result.topic,
        hook: j.result.pack?.hook || j.result.title || null,
        date: j.result.date || j.payload?.date || null,
        views: j.result.views || j.result.viewCount || 0,
        likes: j.result.likes || j.result.likeCount || 0,
        comments: j.result.comments || j.result.commentCount || 0 }));
  }
  const liveTrendSignals = (!topicKey && schedule.trendAuto !== false)
    ? await trends.fetchLiveTrendSignals({}).catch(() => null) : null;
  // Recent Instagram trend: connected IG account ho toh official
  // Hashtag Search se format/category signal (6h cache). Na ho / Meta
  // approval pending ho toh null — video kabhi rukta nahi.
  let instagramTrendSignals = null;
  if (!topicKey && schedule.trendAuto !== false &&
      schedule.instagramTrendAuto !== false) {
    const ig = (await accountsFor(email, ['instagram']).catch(() => []))[0];
    if (ig) {
      instagramTrendSignals = await providers.instagramTrendSignals(ig,
        { niche: schedule.niche || '' }).catch(() => null);
      if (instagramTrendSignals &&
          instagramTrendSignals.status !== 'checked') instagramTrendSignals = null;
    }
  }
  // CONTENT AGENT LOOP (28 Dec): research outlier + hook bank +
  // strategy content-map se aaj ka topic; kal wala repeat nahi.
  // Loop state schedule.contentAgent me rehta hai (seekhna restart
  // ke baad bhi chalta hai). Topic user ne diya ho toh wahi chalega.
  const loopState = schedule.contentAgent || {};
  const yesterdayTopic = topicHistory[0]?.topic || null;
  const loopPlan = contentAgent.planDay({ email, date,
    niche: schedule.niche, allowedTopics: schedule.topics,
    history: topicHistory, lessons: loopState.lessons || [],
    hookBank: loopState.hookBank || [], topics: content.TOPICS,
    liveSignals: liveTrendSignals, instagramSignals: instagramTrendSignals,
    brand: schedule.brand || null, language: schedule.language || 'hi',
    seconds, long,
    postTime: schedule.postTime || '18:30',
    platforms: schedule.platforms || ['youtube'], yesterdayTopic });
  // Seed = email, date = target date: different video per user per day.
  const pack = await content.makePack({ topicKey: topicKey || loopPlan.strategy.topicKey,
    language: schedule.language || 'hi', long, seconds, allowedTopics: schedule.topics,
    niche: schedule.niche, topicHistory, liveTrendSignals, instagramTrendSignals,
    seed: email, date, qualityTier: plan.qualityTier, ...aiKeys(keys) });
  // FACT CHECK gate: bina source ke dawa script se sudhar/hata kar
  // hi aage jayega. Cover/caption bhi loop se final.
  const fact = contentAgent.factCheck(pack.scriptLines || []);
  if (fact.flagged.length && fact.cleanLines.length >= 2) {
    pack.scriptLines = fact.cleanLines;
  }
  const cover = contentAgent.coverCaption({ pack,
    hookPattern: loopPlan.hookBank.bestPattern.pattern });
  if (cover.thumbnailText) pack.thumbnailText = cover.thumbnailText;
  pack.contentAgent = { engine: loopPlan.engine, date,
    research: { status: loopPlan.research.status,
      outliers: loopPlan.research.outliers.length,
      winningTopics: loopPlan.research.winningTopics },
    hookPattern: loopPlan.hookBank.bestPattern,
    strategy: { topicKey: loopPlan.strategy.topicKey,
      reasons: loopPlan.strategy.reasons },
    factCheck: { pass: fact.pass, flagged: fact.flagged },
    style: loopPlan.style, coverCaption: cover,
    // YouTube post-upload tips plan pack ke saath save: pinned
    // sawaal, series, share guard, 4h/12h metadata guard.
    postUpload: contentAgent.postUploadPlan({ pack,
      topic: pack.topic || loopPlan.strategy.topicKey,
      language: schedule.language || 'hi', niche: schedule.niche,
      history: topicHistory, date, seconds, long }),
    schedule: loopPlan.schedule, analyticsDue: loopPlan.analytics.dueDate };
  return { pack, long, seconds, keys, plan, loopPlan };
}
/** Every AI key the user connected — content tries them in order. */
const aiKeys = (keys) => ({ geminiKey: keys.gemini, claudeKey: keys.claude,
  grokKey: keys.grok, openaiKey: keys.openai, groqKey: keys.groq,
  hfToken: keys.huggingface });

async function renderPack(email, schedule, pack, seconds, keys, date) {
  const plan = await planForEmail(email, schedule);
  // Fixed brand style: pehli baar banta hai aur schedule me save ho
  // jata hai; phir roz wohi. User schedule.brandChangeRequest bheje
  // tabhi badalta hai, aur change save karke request saaf ho jati hai.
  const brandRes = brandLib.resolveBrand({ email,
    channelName: schedule.channelName, niche: schedule.niche,
    saved: schedule.brand, changeRequest: schedule.brandChangeRequest });
  if (brandRes.isNew || brandRes.changed || schedule.brandChangeRequest) {
    await store.saveSchedule(email, { brand: brandRes.brand,
      brandChangeRequest: null }).catch(() => null);
    schedule.brand = brandRes.brand; schedule.brandChangeRequest = null;
  }
  // EDITING FACTORY (12 agent): render se pehle director/script/
  // casting/cut/caption/voice/music/SFX/colour/thumbnail/copyright
  // ka plan. Kamzor scene ke naye visual queries verify-remake me
  // kaam aate hain. Render ab bhi ek time par ek (Maker lane).
  const factoryPlan = factory.planFactory({ topic: pack.topic,
    title: pack.title, hook: pack.hook, scriptLines: pack.scriptLines,
    stockQueries: pack.stockQueries, thumbnailText: pack.thumbnailText,
    seconds, qualityTier: plan.qualityTier,
    language: schedule.language || 'hi', niche: schedule.niche,
    brand: schedule.brand, seed: email });
  const once = (extra = {}) => render.renderVideo({ seconds,
    qualityTier: plan.qualityTier,
    // Premium size plan se (1080x1920); schedule me purana size ho toh
    // premium me use ignore karo, warna quality badhegi hi nahi.
    width: plan.qualityTier === 'premium' ? plan.width : schedule.renderWidth,
    height: plan.qualityTier === 'premium' ? plan.height : schedule.renderHeight, title: pack.title, scriptLines: pack.scriptLines,
    stockQuery: pack.stockQuery, stockQueries: pack.stockQueries,
    hook: pack.hook, thumbnailText: pack.thumbnailText, topic: pack.topic,
    backgroundStyle: pack.animationStyle === 'emotional' ? 'emotional' : 'fresh', multiClip: true, maxScenes: 8,
    emotionalStory: pack.animationStyle === 'emotional',
    language: schedule.language || 'hi', niche: schedule.niche,
    voiceSeed: email, channelName: schedule.channelName,
    voiceGender: schedule.voiceGender, email, brand: schedule.brand,
    elevenLabsKey: keys.elevenlabs,
    elevenVoiceId: keys.elevenVoiceId, stockKeys: keys, ...extra });
  let video = await once();
  // Premium background guarantee koshish: gradient fallback aaya toh ek
  // baar broader cinematic search se dobara — premium user ko plain
  // gradient na mile. Phir bhi na mile toh honest fallback hi jayega.
  if (plan.backgroundRetry && video.source === 'code_animation') {
    const retry = await once({ stockQueries: [...(pack.stockQueries || []),
      'cinematic city street', 'beautiful nature landscape', 'people daily life'] })
      .catch(() => null);
    if (retry && retry.source !== 'code_animation') video = retry;
  }
  video.plan = plans.planSummary(plan);
  // QUALITY Assistant (premium): video check karo; background/music
  // kamzor ho toh ek baar broader search se dobara banao.
  video.qualityCheck = agents.qualityCheck({ pack, video, qualityTier: plan.qualityTier });
  video.sound = agents.soundPlan(plan.qualityTier);
  video.factory = factory.factorySummary(factoryPlan);
  video.assistantsUsed = plan.qualityTier === 'premium'
    ? ['planner', 'maker', 'sound', 'quality', ...verify.VERIFY_IDS, 'distributor', 'guardian']
    : ['planner', 'maker', ...verify.VERIFY_IDS, 'distributor', 'guardian'];
  if (video.qualityCheck.retryable) {
    const retry = await once({ stockQueries: [...(pack.stockQueries || []),
      'cinematic people daily life', 'beautiful city morning', 'nature golden hour'],
      musicQueries: ['cinematic piano instrumental', 'emotional ambient instrumental'] })
      .catch(() => null);
    if (retry) {
      const retryCheck = agents.qualityCheck({ pack, video: retry, qualityTier: plan.qualityTier });
      if (retryCheck.score > video.qualityCheck.score) {
        video = retry; video.plan = plans.planSummary(plan);
        video.qualityCheck = retryCheck;
        video.sound = agents.soundPlan(plan.qualityTier);
        video.assistantsUsed = ['planner', 'maker', 'sound', 'quality', ...verify.VERIFY_IDS, 'distributor', 'guardian'];
      }
    }
  }
  // Voice is mandatory (owner rule): a voiceless render is retried once
  // before it can ever be uploaded/scheduled.
  if (!video.voiceSource || video.voiceSource === 'none') {
    const retry = await once().catch(() => null);
    if (retry && retry.voiceSource && retry.voiceSource !== 'none') { video = retry; video.plan = plans.planSummary(plan); }
  }
  // PRO EDITOR QC GATE (complaint-proof): upload se pehle video
  // decode karke black/freeze/silence/volume/duration check. Critical
  // problem ho toh ek baar dobara banao, behtar score wala rakho —
  // kharab video user tak pahunche hi nahi.
  const attachMeta = (v) => { v.plan = plans.planSummary(plan);
    v.qualityCheck = agents.qualityCheck({ pack, video: v, qualityTier: plan.qualityTier });
    v.sound = agents.soundPlan(plan.qualityTier);
    v.factory = factory.factorySummary(factoryPlan);
    v.assistantsUsed = plan.qualityTier === 'premium'
      ? ['planner', 'maker', 'sound', 'quality', ...verify.VERIFY_IDS, 'distributor', 'guardian']
      : ['planner', 'maker', ...verify.VERIFY_IDS, 'distributor', 'guardian'];
    return v; };
  video.editorQc = await editor.qcGate({ video, pack, qualityTier: plan.qualityTier })
    .catch((e) => ({ editor: 'god_ai_pro_editor', ok: false, pass: false,
      score: 0, issues: [], retryable: false, skipped: String(e.message || e).slice(0, 160) }));
  // 5 VERIFY AGENTS: sound, voice, visual, editing, audience —
  // paancho analysis ke baad hi Distributor ko video milega.
  video.verify = verify.verifyPanel({ video, pack, qc: video.editorQc,
    qualityTier: plan.qualityTier });
  if (!video.verify.approved && video.verify.retryable) {
    const retry = await once({ stockQueries: [
      ...factoryPlan.weakScenes.map((w) => w.remake?.newVisualQuery).filter(Boolean),
      ...(pack.stockQueries || []),
      'cinematic people daily life', 'beautiful nature morning'],
      musicQueries: factoryPlan.agents.music.queries })
      .catch(() => null);
    if (retry) {
      attachMeta(retry);
      retry.editorQc = await editor.qcGate({ video: retry, pack,
        qualityTier: plan.qualityTier }).catch(() => null);
      retry.verify = verify.verifyPanel({ video: retry, pack,
        qc: retry.editorQc, qualityTier: plan.qualityTier });
      if (retry.verify.approved || retry.verify.score > video.verify.score) {
        video = retry;
      }
    }
  }
  // Honest attribution for the real stock background (CC BY needs it).
  if (video.source !== 'code_animation' && pack.description &&
      !pack.description.includes('Background:')) {
    // Credit EVERY scene background (multi-scene edit), deduped.
    const scenes = video.background?.scenes?.length ? video.background.scenes
      : [{ source: video.source, credit: video.credit,
           license: video.license, sourcePage: video.sourcePage }];
    const lines = [...new Set(scenes.map((sc) =>
      [sc.source, sc.credit, sc.license, sc.sourcePage].filter(Boolean).join(' · ')))];
    pack.description = `${pack.description}\nBackground: ${lines.join(' | ')}`.slice(0, 4500);
  }
  if (video.music && ['openverse', 'wikimedia'].includes(video.music.source) &&
      pack.description && !pack.description.includes('Music:')) {
    const credit = [video.music.title && `"${video.music.title}"`,
      video.music.credit, video.music.license, video.music.sourcePage,
      video.music.licenseUrl].filter(Boolean).join(' · ');
    pack.description = `${pack.description}\nMusic: ${credit}`.slice(0, 4500);
  }
  // Private backup of every freshly rendered video: Telegram private
  // channel first, Supabase bucket fallback (storage.js). Best effort —
  // a storage failure is recorded honestly, never blocks posting, and
  // reused premade files are not backed up twice (only fresh renders
  // pass through here).
  video.storage = await storage.backupVideo(video,
    { title: pack.title, email, date: date || istDate() });
  return video;
}
const videoMeta = (video) => ({ fileName: video.fileName, plan: video.plan || null,
  qualityCheck: video.qualityCheck || null, sound: video.sound || null,
  editorQc: video.editorQc || null,
  verify: video.verify || null,
  factory: video.factory || null,
  assistantsUsed: video.assistantsUsed || null,
  url: render.publicMediaUrl(video.fileName), source: video.source,
  background: video.background || null, editing: video.editing || null,
  credit: video.credit || null, license: video.license || null,
  voiceSource: video.voiceSource || null, voiceError: video.voiceError || null,
  music: video.music || null,
  thumbnail: video.thumbnail ? { fileName: video.thumbnail.fileName,
    url: render.publicMediaUrl(video.thumbnail.fileName) } : null,
  sourcePage: video.sourcePage || null, bytes: video.bytes || null,
  storage: video.storage || null });

async function findJob(type, email, date, excludeId) {
  const jobs = await store.listJobs({ limit: 60 }).catch(() => []);
  return jobs.find((j) => j.type === type && j.status === 'done' && j.id !== excludeId &&
    String((j.payload || {}).email || '').toLowerCase() === email &&
    ((j.payload || {}).date === date || (j.result || {}).date === date ||
     (j.result || {}).premakeFor === date) &&
    !(j.payload || {}).kind) || null;
}

function publishAtFor(date, schedule) {
  const [h, m] = String(schedule.postTime || '18:30').split(':').map(Number);
  // Asia/Kolkata = UTC+05:30, no DST.
  const utc = Date.UTC(...date.split('-').map(Number).map((v,i)=>i===1?v-1:v), h, m || 0) - 330*60000;
  return new Date(utc).toISOString();
}

/** Premake: render tomorrow's (or today's catch-up) video ready, with
 * voice + music, uploads to YouTube private scheduled for postTime (18:30 IST)
 * when far enough ahead. daily_autopilot reuses this pack
 * (and the rendered file if the ephemeral disk still has it). */
async function premakeVideo(payload, jobId) {
  const email = String(payload.email || '').toLowerCase();
  if (!email) throw new Error('email_required');
  const date = payload.date || istDate();
  const existing = await findJob('premake_video', email, date, jobId);
  const schedule = payload.schedule || await store.getSchedule(email);
  if (existing && existing.result && existing.result.pack) {
    if ((existing.result.scheduledUploads || []).some((u) => u.ok && u.scheduled)) {
      return { ...existing.result, duplicatePrevented: true, premakeJobId: existing.id };
    }
    // Older premake rendered but not scheduled on YouTube: schedule it now
    // (same pack; re-render if ephemeral file is gone OR the old render
    // has no voiceover — a voiceless video must never be scheduled).
    let pack = existing.result.pack;
    const seconds = existing.result.seconds || schedule.durationSeconds || 45;
    // Better-script gate: an old premake with a weak/generic script is
    // rebuilt with the new hook>story>punchline>CTA system before it
    // is scheduled — never schedule yesterday's weak script.
    const weakScript = !pack.quality || pack.quality.score < content.QUALITY_PASS;
    if (weakScript) {
      const built = await buildPack(email, schedule, date, pack.topic);
      pack = built.pack;
    }
    const fileName = existing.result.video?.fileName;
    const filePath = fileName && `${render.mediaDir()}/${fileName}`;
    const oldVoice = existing.result.video?.voiceSource;
    const video = !weakScript && filePath && fs.existsSync(filePath) && oldVoice && oldVoice !== 'none'
      ? { ...existing.result.video, filePath }
      : await renderPack(email, schedule, pack, seconds, await keysFor(email), date);
    const publishAt = publishAtFor(date, schedule);
    if (Date.parse(publishAt) <= Date.now() + 5*60000) {
      return { ...existing.result, duplicatePrevented: true, premakeJobId: existing.id,
        scheduledError: 'publish_time_too_close_daily_upload_will_publish' };
    }
    const r = await publishToAll(email, pack, video, ['youtube'], { youtubePublishAt: publishAt });
    const scheduled = r.results.some((u) => u.ok && u.scheduled);
    // Rule: schedule confirm -> local file turant delete (upar note).
    const localCleanup = scheduled
      ? deleteLocalVideoAfterUpload(video, r.results)
      : { deleted: false, rule: VIDEO_LIFECYCLE_RULE, reason: 'not_scheduled_keep_local' };
    return { ...existing.result, duplicatePrevented: true, premakeJobId: existing.id,
      pack, title: pack.title, topic: pack.topic, contentSource: pack.source,
      scriptQuality: pack.quality || null, plan: video.plan || null,
      uploaded: scheduled, scheduled, publishAt: scheduled ? publishAt : null,
      scheduledUploads: r.results, localCleanup,
      scheduledError: scheduled ? null : (r.blocker || 'youtube_schedule_failed'),
      video: videoMeta(video) };
  }
  const { pack, long, seconds, keys } = await buildPack(email, schedule, date, payload.topicKey);
  const video = await renderPack(email, schedule, pack, seconds, keys, date);
  const publishAt = publishAtFor(date, schedule);
  let scheduledUploads = []; let scheduledError = null;
  const platforms = schedule.platforms || ['youtube'];
  if (platforms.includes('youtube') && Date.parse(publishAt) > Date.now() + 5*60000) {
    const r = await publishToAll(email, pack, video, ['youtube'], { youtubePublishAt: publishAt });
    scheduledUploads = r.results;
    if (!scheduledUploads.some((u) => u.ok)) scheduledError = r.blocker || 'youtube_schedule_failed';
  } else if (platforms.includes('youtube')) {
    scheduledError = 'publish_time_too_close_daily_upload_will_publish';
  }
  const scheduled = scheduledUploads.some((u) => u.ok && u.scheduled);
  // Rule: schedule confirm -> local file turant delete (upar note).
  const localCleanup = scheduled
    ? deleteLocalVideoAfterUpload(video, scheduledUploads)
    : { deleted: false, rule: VIDEO_LIFECYCLE_RULE, reason: 'not_scheduled_keep_local' };
  return { email, date, premakeFor: date, uploaded: scheduled, scheduled,
    publishAt: scheduled ? publishAt : null, scheduledUploads, scheduledError, localCleanup,
    long, seconds, topic: pack.topic, title: pack.title, contentSource: pack.source,
    scriptQuality: pack.quality || null, plan: video.plan || null, pack, video: videoMeta(video) };
}

async function dailyAutopilot(payload, jobId) {
  const email = String(payload.email || '').toLowerCase();
  if (!email) throw new Error('email_required');
  const date = payload.date || istDate();
  // Duplicate guard: same user+date already uploaded -> never upload again.
  const done = await findJob('daily_autopilot', email, date, jobId);
  if (done && done.result && (done.result.uploads || []).some((u) => u.ok)) {
    return { email, date, duplicatePrevented: true, uploads: done.result.uploads,
      title: done.result.title || null, blocker: null, comments: [] };
  }
  const schedule = payload.schedule || await store.getSchedule(email);
  const premade = await findJob('premake_video', email, date, null);
  let pack; let video; let long; let seconds; let usedPremake = null;
  if (premade && premade.result && premade.result.pack) {
    pack = premade.result.pack; long = !!premade.result.long;
    seconds = premade.result.seconds || schedule.durationSeconds || 45;
    usedPremake = premade.id;
    const fileName = premade.result.video && premade.result.video.fileName;
    const filePath = fileName && `${render.mediaDir()}/${fileName}`;
    const premadeVoice = premade.result.video?.voiceSource;
    const alreadyScheduled = (premade.result.scheduledUploads || [])
      .some((u) => u.ok && u.scheduled);
    if (!alreadyScheduled && (!pack.quality || pack.quality.score < content.QUALITY_PASS)) {
      // Weak/generic premade script: rebuild better before posting.
      const built = await buildPack(email, schedule, date, pack.topic);
      pack = built.pack;
      const keys = await keysFor(email);
      video = await renderPack(email, schedule, pack, seconds, keys, date);
    } else if (filePath && fs.existsSync(filePath) &&
        (alreadyScheduled || (premadeVoice && premadeVoice !== 'none'))) {
      video = { ...premade.result.video, filePath };
    } else if (alreadyScheduled &&
        !(schedule.platforms || ['youtube', 'instagram', 'facebook'])
          .some((p) => p !== 'youtube')) {
      // Lifecycle rule se local file schedule ke baad delete ho chuki
      // hai aur YouTube ke alawa koi platform baki nahi — dobara
      // render karke memory/space barbaad mat karo.
      video = { ...premade.result.video, filePath: null };
    } else {
      // Local file lifecycle-rule se delete hui (FB/IG baki hai),
      // ephemeral disk lost the file, or old premake has no voiceover:
      // re-render the SAME ready pack (voice mandatory).
      const keys = await keysFor(email);
      video = await renderPack(email, schedule, pack, seconds, keys, date);
    }
  } else {
    const built = await buildPack(email, schedule, date, payload.topicKey);
    pack = built.pack; long = built.long; seconds = built.seconds;
    video = await renderPack(email, schedule, pack, seconds, built.keys, date);
  }
  const scheduledUploads = (premade?.result?.scheduledUploads || []).filter((u) => u.ok && u.scheduled);
  let platforms = schedule.platforms || ['youtube', 'instagram', 'facebook'];
  if (scheduledUploads.length) platforms = platforms.filter((p) => p !== 'youtube');
  const pub = platforms.length ? await publishToAll(email, pack, video, platforms)
    : { results: [], blocker: null };
  const results = [...scheduledUploads, ...pub.results];
  const blocker = results.some((u) => u.ok) ? null : pub.blocker;
  // Rule: upload confirm -> local file turant delete. Sirf tab jab
  // aaj ke saare platform ho gaye hon (pub chala ho ya kuch baki na
  // ho); koi platform fail ho toh retry ke liye file rakho.
  const localCleanup = (results.some((u) => u.ok) &&
      !pub.results.some((u) => !u.ok))
    ? deleteLocalVideoAfterUpload(video, results)
    : { deleted: false, rule: VIDEO_LIFECYCLE_RULE, reason: 'upload_incomplete_keep_local' };
  const postIds = {};
  for (const r of results) if (r.ok) (postIds[r.platform] = postIds[r.platform] || []).push(r.id);
  // DISTRIBUTOR ko comments de do, Maker turant agle user ka video
  // shuru karega — pehle comment sweep khatam hone tak Maker rukta tha.
  let commentsJobId = null;
  if (schedule.commentReply !== false && results.some((r) => r.ok)) {
    try {
      const cj = await store.createJob({ type: 'reply_comments',
        payload: { email, date, postIds, plannedBy: 'distributor' } });
      commentsJobId = cj.id;
      require('./queue').enqueue(cj.id, 'reply_comments'); // lazy: circular-safe
    } catch { commentsJobId = null; }
  }
  // CONTENT AGENT loop state: hook bank me aaj ka hook, 3-din baad
  // analytics ke liye pending entry. Scheduler due date par
  // content_analytics job chalega (asli metrics par remake/lesson).
  let loopStateSaved = null;
  if (results.some((u) => u.ok)) {
    try {
      const fresh = await store.getSchedule(email).catch(() => schedule);
      loopStateSaved = contentAgent.nextLoopState(fresh.contentAgent || {}, {
        hook: pack.hook || pack.title, topic: pack.topic,
        pendingPost: { date, topic: pack.topic, hook: pack.hook || pack.title,
          title: pack.title, postIds,
          analyticsDue: pack.contentAgent?.analyticsDue ||
            contentAgent.planDay({ date }).analytics.dueDate,
          attempts: 0 } });
      await store.saveSchedule(email, { contentAgent: loopStateSaved });
    } catch { loopStateSaved = null; }
  }
  return { email, date, long, seconds, usedPremake,
    topic: pack.topic, title: pack.title, contentSource: pack.source,
    scriptQuality: pack.quality || null, plan: video.plan || null,
    contentAgent: pack.contentAgent || null,
    loopStateSaved: !!loopStateSaved,
    video: videoMeta(video), uploads: results, blocker, localCleanup,
    comments: commentsJobId ? 'distributor_background' : [], commentsJobId,
    agents: { plannedBy: payload.plannedBy || 'planner', madeBy: 'maker',
      verifiedBy: verify.VERIFY_IDS, distributedBy: 'distributor' } };
}

async function runJob(job) {
  const p = job.payload || {};
  switch (job.type) {
    case 'seo': {
      const keys = await keysFor(String(p.email || '').toLowerCase());
      const plan = await planForEmail(String(p.email || '').toLowerCase(),
        await store.getSchedule(String(p.email || '').toLowerCase()).catch(() => null));
      const pack = await content.makePack({ topicKey: p.topicKey, language: p.language || 'hi',
        seed: p.email || '', qualityTier: plan.qualityTier, ...aiKeys(keys) });
      return { placeholder: false, pack };
    }
    case 'make_video': {
      const keys = await keysFor(String(p.email || '').toLowerCase());
      const plan = await planForEmail(String(p.email || '').toLowerCase(),
        await store.getSchedule(String(p.email || '').toLowerCase()).catch(() => null));
      const pack = await content.makePack({ topicKey: p.topicKey, language: p.language || 'hi',
        seconds: p.seconds || 45, seed: p.email || '', qualityTier: plan.qualityTier, ...aiKeys(keys) });
      // EDITING FACTORY: script (user ki di hui ya pack ki) 12 agent
      // se plan -> render -> QC/verify -> kamzor ho toh ek remake.
      const userLines = (Array.isArray(p.scriptLines) && p.scriptLines.length)
        ? p.scriptLines : null;
      const factoryRun = await factory.runFactory({
        topic: pack.topic, title: p.title || pack.title,
        hook: p.hook || pack.hook,
        scriptLines: userLines || pack.scriptLines,
        script: p.script || null,
        stockQueries: p.stockQuery ? [p.stockQuery] : pack.stockQueries,
        thumbnailText: pack.thumbnailText, seconds: p.seconds || 45,
        qualityTier: plan.qualityTier, language: p.language || 'hi',
        niche: p.niche, voiceGender: p.voiceGender, seed: p.email || '',
      }, { pack, render: (fplan, hints) => render.renderVideo({
        seconds: p.seconds || 45, title: p.title || pack.title,
        qualityTier: plan.qualityTier,
        scriptLines: fplan.renderOpts.scriptLines,
        stockQuery: p.stockQuery || pack.stockQuery,
        stockQueries: hints?.stockQueries || fplan.renderOpts.stockQueries,
        musicQueries: hints?.musicQueries || fplan.renderOpts.musicQueries,
        stockUrl: p.stockUrl, hook: fplan.renderOpts.hook,
        thumbnailText: fplan.renderOpts.thumbnailText,
        language: p.language || 'hi', niche: p.niche, topic: pack.topic,
        voiceSeed: p.email || '', voiceGender: p.voiceGender,
        elevenLabsKey: keys.elevenlabs, elevenVoiceId: keys.elevenVoiceId,
        stockKeys: keys }) });
      const video = factoryRun.video;
      if (!video) throw new Error(`factory_${factoryRun.status}`);
      video.plan = plans.planSummary(plan);
      video.factory = factoryRun.factory;
      video.editorQc = factoryRun.editorQc;
      video.verify = factoryRun.verify;
      video.storage = await storage.backupVideo(video,
        { title: pack.title, email: String(p.email || '').toLowerCase() });
      return { placeholder: false, pack, plan: video.plan, video: { fileName: video.fileName, plan: video.plan,
        url: render.publicMediaUrl(video.fileName), source: video.source,
        background: video.background || null, editing: video.editing || null,
        editorQc: video.editorQc || null, verify: video.verify || null,
        factory: video.factory || null, voiceSource: video.voiceSource || null, voiceProfile: video.voiceProfile || null, credit: video.credit || null,
        license: video.license || null, sourcePage: video.sourcePage || null,
        bytes: video.bytes, storage: video.storage || null } };
    }
    case 'studio_clip': {
      // ANDAR KA CLIPS MODE (28 Dec owner order): request aaye toh
      // ready clips se video, ek-ek karke Maker lane + memory guard
      // me. Website par kuch nahi dikhta; bada server aane par bade
      // system studio-clips.js ke flag se khud active honge.
      const email = String(p.email || '').toLowerCase();
      const plan = email
        ? await planForEmail(email,
            await store.getSchedule(email).catch(() => null))
        : plans.PLANS.free;
      const result = await studioClips.runStudioClips({
        topic: p.topic, title: p.title, script: p.script,
        scriptLines: p.scriptLines, seconds: p.seconds || 30,
        language: p.language || 'hi', niche: p.niche,
        cast: p.cast, voiceGender: p.voiceGender,
        qualityTier: plan.qualityTier, voiceSeed: email,
        id: job.id, outDir: render.mediaDir(),
      }, { makeVoice: render.makeVoice });
      if (!result.video) {
        // Clips na mile / memory bhari: fake video nahi, sach status.
        throw new Error(`studio_clip_${result.status}` +
          (result.missingLocations
            ? `:${result.missingLocations.join(',')}` : ''));
      }
      const video = result.video;
      video.plan = plans.planSummary(plan);
      video.storage = await storage.backupVideo(video,
        { title: p.title || p.topic || 'clips video', email });
      return { placeholder: false, plan: video.plan,
        clips: { scenes: result.plan.totalScenes,
          profile: result.plan.profile, flags: result.flags,
          captureUsed: result.captureUsed },
        video: { fileName: video.fileName, plan: video.plan,
          url: render.publicMediaUrl(video.fileName),
          source: video.source, seconds: video.seconds,
          bytes: video.bytes, voiceSource: video.voiceSource,
          musicSource: video.musicSource, subtitle: video.subtitle,
          storage: video.storage || null } };
    }
    case 'make_voice': {
      // VOICE-ONLY light path (27 Dec): render bilkul nahi, sirf
      // voiceover. Alag voice lane me Maker render ke saath parallel
      // chalta hai; repeated lines disk cache se aati hain, dobara
      // synthesis nahi. Heavy server aane tak voice ka kaam nahi
      // rukega. Payload: {email, lines[] | text, language, niche,
      // topic, title, voiceGender, voiceMood}
      const email = String(p.email || '').toLowerCase();
      const lines = (Array.isArray(p.lines) && p.lines.length ? p.lines
        : Array.isArray(p.scriptLines) && p.scriptLines.length
          ? p.scriptLines
          : String(p.text || '').split(/\n+/)).map((l) =>
          String(l || '').trim()).filter(Boolean).slice(0, 20);
      if (!lines.length) throw new Error('voice_lines_required');
      const keys = email ? await keysFor(email) : {};
      const plan = email
        ? await planForEmail(email,
            await store.getSchedule(email).catch(() => null))
        : plans.PLANS.free;
      const dir = render.mediaDir();
      const safeId = String(job.id || 'voice').replace(/[^\w-]/g, '');
      const voice = await render.makeVoice(lines, {
        language: p.language || 'hi', niche: p.niche, topic: p.topic,
        title: p.title, voiceSeed: email || p.voiceSeed || '',
        voiceGender: p.voiceGender, voiceMood: p.voiceMood,
        qualityTier: plan.qualityTier,
        elevenLabsKey: keys.elevenlabs,
        elevenVoiceId: keys.elevenVoiceId,
      }, dir, `voice-${safeId}`);
      if (!voice || !voice.path) {
        throw new Error(`voice_failed_${(voice && voice.error) || 'unknown'}`.slice(0, 300));
      }
      const fileName = require('node:path').basename(voice.path);
      const seconds = await render.probeDuration(voice.path).catch(() => null);
      return { placeholder: false, voiceOnly: true,
        fileName, url: render.publicMediaUrl(fileName),
        source: voice.source, cache: voice.cache || null,
        profile: voice.profile || null,
        seconds: seconds ? Number(seconds.toFixed(2)) : null,
        bytes: fs.existsSync(voice.path)
          ? fs.statSync(voice.path).size : null,
        agents: { madeBy: 'voice', lane: 'voice' } };
    }
    case 'upload_post': {
      const email = String(p.email || '').toLowerCase();
      if (!email) throw new Error('email_required');
      const keys = await keysFor(email);
      const pack = p.pack || await content.makePack({ topicKey: p.topicKey, language: p.language || 'hi',
        seconds: p.seconds || 45, seed: email, ...aiKeys(keys) });
      let video;
      if (p.fileName && fs.existsSync(`${render.mediaDir()}/${p.fileName}`)) {
        video = { fileName: p.fileName, filePath: `${render.mediaDir()}/${p.fileName}` };
      } else {
        video = await render.renderVideo({ seconds: p.seconds || 45, title: pack.title,
          scriptLines: pack.scriptLines, stockQuery: pack.stockQuery,
          stockQueries: pack.stockQueries, language: p.language || 'hi',
          niche: p.niche, topic: pack.topic, voiceSeed: email,
          voiceGender: p.voiceGender, elevenLabsKey: keys.elevenlabs,
          elevenVoiceId: keys.elevenVoiceId, stockKeys: keys });
        video.storage = await storage.backupVideo(video, { title: pack.title, email });
      }
      const { results, blocker } = await publishToAll(email, pack, video, p.platforms);
      if (blocker && !results.length) throw new Error(blocker);
      return { placeholder: false, uploads: results, blocker,
        storage: video.storage || null };
    }
    case 'premake_video':
      return { placeholder: false, ...(await premakeVideo(p, job.id)) };
    case 'daily_autopilot':
      return { placeholder: false, ...(await dailyAutopilot(p, job.id)) };
    case 'content_analytics': {
      // 3-DIN ANALYTICS (content agent loop ka aakhri stage): asli
      // metrics mile toh hit=3 hook remake plan, flop=lesson content
      // map me. Metrics na mile toh honest waiting — fake views kabhi
      // nahi; pending entry rehti hai, scheduler kal phir try karega
      // (7 try ke baad entry band, lesson "metrics nahi mile").
      const email = String(p.email || '').toLowerCase();
      if (!email) throw new Error('email_required');
      const schedule = await store.getSchedule(email).catch(() => null);
      const state = (schedule && schedule.contentAgent) || {};
      const pending = state.pendingAnalytics || [];
      const entry = pending.find((x) => x.date === p.date) || p.post || null;
      if (!entry) return { placeholder: false, status: 'no_pending_entry' };
      const jobs = await store.listJobs({ limit: 60 }).catch(() => []);
      const history = jobs
        .filter((j) => j.status === 'done' &&
          String((j.payload || {}).email || '').toLowerCase() === email &&
          (j.result || {}).topic)
        .map((j) => ({ topic: j.result.topic, date: j.result.date,
          hook: j.result.pack?.hook || j.result.title,
          views: j.result.views || j.result.viewCount || 0,
          likes: j.result.likes || 0, comments: j.result.comments || 0,
          shares: j.result.shares || 0, saves: j.result.saves || 0,
          impressions: j.result.impressions || 0,
          ctr: j.result.ctr ?? null,
          averageViewDuration: j.result.averageViewDuration ?? null,
          durationSeconds: j.result.seconds || 0 }));
      const own = history.find((h) => h.date === entry.date);
      const metrics = p.metrics || (own && own.views > 0 ? own : null);
      const review = contentAgent.analyticsReview({
        post: { ...entry, postedAt: entry.date }, metrics, history });
      let nextState = state;
      if (review.status === 'hit' || review.status === 'flop') {
        nextState = contentAgent.nextLoopState(state, {
          hook: entry.hook, topic: entry.topic,
          views: review.views || 0, medianViews: review.medianViews || 0,
          lesson: review.lesson });
        nextState.pendingAnalytics = pending.filter((x) => x.date !== entry.date);
      } else {
        const attempts = (entry.attempts || 0) + 1;
        nextState = { ...state, pendingAnalytics: attempts >= 7
          ? pending.filter((x) => x.date !== entry.date)
          : pending.map((x) => x.date === entry.date
              ? { ...x, attempts, lastCheck: istDate() } : x),
          lessons: attempts >= 7
            ? [...(state.lessons || []), { topic: entry.topic,
                lesson: '3 din baad bhi asli metrics nahi mile — analytics sync baki hai',
                at: istDate() }].slice(-30)
            : (state.lessons || []) };
      }
      await store.saveSchedule(email, { contentAgent: nextState }).catch(() => null);
      return { placeholder: false, email, date: entry.date, review,
        remakeQueued: review.status === 'hit'
          ? 'remake_plan_ready_next_premake_uses_it' : null };
    }
    case 'reply_comments': {
      const email = String(p.email || '').toLowerCase();
      if (!email) throw new Error('email_required');
      const accounts = await accountsFor(email);
      if (!accounts.length) throw new Error('no_connected_account_oauth_connect_first');
      return { placeholder: false, comments: await commentSweep(email, p.postIds || {}) };
    }
    case 'edit_video':
    case 'raw_footage': {
      // Khud ka pro editor: media storage wali raw video ko grade +
      // sharpen + vignette + loudnorm se polish karke QC report do.
      const name = require('node:path').basename(String(p.fileName || ''));
      const src = name && `${render.mediaDir()}/${name}`;
      if (!src || !fs.existsSync(src)) {
        throw new Error('needs_uploaded_file_in_media_storage_first');
      }
      const plan = await planForEmail(String(p.email || '').toLowerCase(),
        await store.getSchedule(String(p.email || '').toLowerCase()).catch(() => null));
      // Clip input bhi factory se: 12 agent plan, polish render,
      // phir final verify. User ki apni clip = own_upload license.
      const factoryRun = await factory.runFactory({
        topic: p.topic, title: p.title, scriptLines: p.scriptLines,
        script: p.script, seconds: p.seconds || 45,
        qualityTier: plan.qualityTier, language: p.language || 'hi',
        clip: { source: 'own_upload' }, fileName: name,
      }, { render: () => editor.polishVideo(src, { topic: p.topic,
        title: p.title, qualityTier: plan.qualityTier })
        .then((e) => ({ ...e, filePath: `${render.mediaDir()}/${e.fileName}`,
          voiceSource: 'own_clip_audio',
          // polish captions nahi jalata — verify sach bolega
          editing: { captionChunks: 0 } })) });
      const edited = factoryRun.video;
      if (!edited) throw new Error(`factory_${factoryRun.status}`);
      return { placeholder: false, editor: edited.editor,
        factory: factoryRun.factory, verify: factoryRun.verify,
        video: { fileName: edited.fileName,
          url: render.publicMediaUrl(edited.fileName),
          seconds: edited.seconds, bytes: edited.bytes },
        editorQc: factoryRun.editorQc || edited.qc };
    }
    case 'analyse_video': {
      const name = require('node:path').basename(String(p.fileName || ''));
      const src = name && `${render.mediaDir()}/${name}`;
      if (!src || !fs.existsSync(src)) {
        throw new Error('needs_video_file_in_media_storage_first');
      }
      const r = await verify.verifyVideoFile(src, { seconds: p.seconds,
        qualityTier: p.qualityTier });
      return { placeholder: false, editorQc: r.qc, verify: r.verify };
    }
    case 'problem_solver': {
      // GUARDIAN Assistant: report par khud action (saboot par resolved,
      // warna working + sahi next step). Paisa/deal owner approval par
      // hi rehta hai — guardian fake solve nahi karta.
      if (p.reportId) {
        const report = await store.getProblemReport(p.reportId);
        if (!report) throw new Error('report_not_found');
        return { placeholder: false, guardian: await guardian.handleReport(report) };
      }
      const r = await guardian.runGuardian({ force: true,
        enqueue: (id, type) => require('./queue').enqueue(id, type),
        scheduler: require('./scheduler') });
      return { placeholder: false, guardian: { issues: r.issues, fixed: r.fixed,
        queued: r.queued, actions: r.actions } };
    }
    default:
      throw new Error(`unknown_job_type_${job.type}`);
  }
}

module.exports = { JOB_TYPES, runJob, dailyAutopilot, premakeVideo, publishToAll, commentSweep, publishAtFor,
  VIDEO_LIFECYCLE_RULE, deleteLocalVideoAfterUpload };
