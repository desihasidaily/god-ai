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
const render = require('./render');
const providers = require('./providers');
const { keysFor } = require('./keys');

const JOB_TYPES = ['make_video', 'edit_video', 'analyse_video', 'seo',
  'upload_post', 'reply_comments', 'problem_solver', 'daily_autopilot', 'premake_video', 'raw_footage'];

async function accountsFor(email, platforms) {
  const all = await store.listAccounts(email);
  return all.filter((a) => a.status === 'connected' &&
    (!platforms || platforms.includes(a.provider)));
}

async function publishToAll(email, pack, video, platforms, opts = {}) {
  const accounts = await accountsFor(email, platforms);
  const results = [];
  if (!accounts.length) {
    return { results, blocker: 'no_connected_account_oauth_connect_first' };
  }
  for (const account of accounts) {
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
      } else continue;
      results.push({ ...posted, accountId: account.accountId, ok: true });
    } catch (err) {
      results.push({ platform: account.provider, accountId: account.accountId,
        ok: false, error: String(err.message || err).slice(0, 300) });
    }
  }
  return { results, blocker: results.some((r) => r.ok) ? null : 'all_platform_uploads_failed' };
}

async function commentSweep(email, postIdsByPlatform = {}) {
  const accounts = await accountsFor(email, ['youtube', 'facebook', 'instagram']);
  const out = [];
  for (const account of accounts) {
    try {
      const r = await providers.replyToComments(account,
        { postIds: postIdsByPlatform[account.provider] || [] });
      await store.saveAccount({ ...account,
        meta: { ...(account.meta || {}), repliedIds: r.repliedIds } });
      out.push({ platform: account.provider, replied: r.replied.length,
        skipped: r.skipped, flaggedOffers: r.flaggedOffers });
    } catch (err) {
      out.push({ platform: account.provider, error: String(err.message || err).slice(0, 250) });
    }
  }
  return out;
}

function istDate(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata',
    year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
async function buildPack(email, schedule, date, topicKey) {
  const dayNumber = Math.floor(Date.parse(`${date}T12:00:00Z`) / 86400000);
  const long = schedule.longVideoEveryDays > 0 &&
    dayNumber % schedule.longVideoEveryDays === 0;
  const seconds = Math.min(schedule.maxDurationSeconds || 180,
    long ? 150 : (schedule.durationSeconds || 45));
  const keys = await keysFor(email);
  // Seed = email, date = target date: different video per user per day.
  const pack = await content.makePack({ topicKey,
    language: schedule.language || 'hi', long, seconds, allowedTopics: schedule.topics,
    seed: email, date, ...aiKeys(keys) });
  return { pack, long, seconds, keys };
}
/** Every AI key the user connected — content tries them in order. */
const aiKeys = (keys) => ({ geminiKey: keys.gemini, claudeKey: keys.claude,
  grokKey: keys.grok, openaiKey: keys.openai, hfToken: keys.huggingface });

async function renderPack(email, schedule, pack, seconds, keys) {
  const once = () => render.renderVideo({ seconds, width: schedule.renderWidth,
    height: schedule.renderHeight, title: pack.title, scriptLines: pack.scriptLines,
    stockQuery: pack.stockQuery, stockQueries: pack.stockQueries,
    hook: pack.hook, thumbnailText: pack.thumbnailText, topic: pack.topic,
    language: schedule.language || 'hi', elevenLabsKey: keys.elevenlabs,
    elevenVoiceId: keys.elevenVoiceId, stockKeys: keys });
  let video = await once();
  // Voice is mandatory (owner rule): a voiceless render is retried once
  // before it can ever be uploaded/scheduled.
  if (!video.voiceSource || video.voiceSource === 'none') {
    const retry = await once().catch(() => null);
    if (retry && retry.voiceSource && retry.voiceSource !== 'none') video = retry;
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
  return video;
}
const videoMeta = (video) => ({ fileName: video.fileName,
  url: render.publicMediaUrl(video.fileName), source: video.source,
  background: video.background || null, editing: video.editing || null,
  credit: video.credit || null, license: video.license || null,
  voiceSource: video.voiceSource || null, voiceError: video.voiceError || null,
  music: video.music || null,
  thumbnail: video.thumbnail ? { fileName: video.thumbnail.fileName,
    url: render.publicMediaUrl(video.thumbnail.fileName) } : null,
  sourcePage: video.sourcePage || null, bytes: video.bytes || null });

async function findJob(type, email, date, excludeId) {
  const jobs = await store.listJobs({ limit: 200 }).catch(() => []);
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
      : await renderPack(email, schedule, pack, seconds, await keysFor(email));
    const publishAt = publishAtFor(date, schedule);
    if (Date.parse(publishAt) <= Date.now() + 5*60000) {
      return { ...existing.result, duplicatePrevented: true, premakeJobId: existing.id,
        scheduledError: 'publish_time_too_close_daily_upload_will_publish' };
    }
    const r = await publishToAll(email, pack, video, ['youtube'], { youtubePublishAt: publishAt });
    const scheduled = r.results.some((u) => u.ok && u.scheduled);
    return { ...existing.result, duplicatePrevented: true, premakeJobId: existing.id,
      pack, title: pack.title, topic: pack.topic, contentSource: pack.source,
      scriptQuality: pack.quality || null,
      uploaded: scheduled, scheduled, publishAt: scheduled ? publishAt : null,
      scheduledUploads: r.results,
      scheduledError: scheduled ? null : (r.blocker || 'youtube_schedule_failed'),
      video: videoMeta(video) };
  }
  const { pack, long, seconds, keys } = await buildPack(email, schedule, date, payload.topicKey);
  const video = await renderPack(email, schedule, pack, seconds, keys);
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
  return { email, date, premakeFor: date, uploaded: scheduled, scheduled,
    publishAt: scheduled ? publishAt : null, scheduledUploads, scheduledError,
    long, seconds, topic: pack.topic, title: pack.title, contentSource: pack.source,
    scriptQuality: pack.quality || null, pack, video: videoMeta(video) };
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
      video = await renderPack(email, schedule, pack, seconds, keys);
    } else if (filePath && fs.existsSync(filePath) &&
        (alreadyScheduled || (premadeVoice && premadeVoice !== 'none'))) {
      video = { ...premade.result.video, filePath };
    } else {
      // Ephemeral disk lost the file, or old premake has no voiceover:
      // re-render the SAME ready pack (voice mandatory).
      const keys = await keysFor(email);
      video = await renderPack(email, schedule, pack, seconds, keys);
    }
  } else {
    const built = await buildPack(email, schedule, date, payload.topicKey);
    pack = built.pack; long = built.long; seconds = built.seconds;
    video = await renderPack(email, schedule, pack, seconds, built.keys);
  }
  const scheduledUploads = (premade?.result?.scheduledUploads || []).filter((u) => u.ok && u.scheduled);
  let platforms = schedule.platforms || ['youtube', 'instagram', 'facebook'];
  if (scheduledUploads.length) platforms = platforms.filter((p) => p !== 'youtube');
  const pub = platforms.length ? await publishToAll(email, pack, video, platforms)
    : { results: [], blocker: null };
  const results = [...scheduledUploads, ...pub.results];
  const blocker = results.some((u) => u.ok) ? null : pub.blocker;
  const postIds = {};
  for (const r of results) if (r.ok) (postIds[r.platform] = postIds[r.platform] || []).push(r.id);
  const comments = schedule.commentReply === false ? [] : await commentSweep(email, postIds);
  return { email, date, long, seconds, usedPremake,
    topic: pack.topic, title: pack.title, contentSource: pack.source,
    scriptQuality: pack.quality || null,
    video: videoMeta(video), uploads: results, blocker, comments };
}

async function runJob(job) {
  const p = job.payload || {};
  switch (job.type) {
    case 'seo': {
      const keys = await keysFor(String(p.email || '').toLowerCase());
      const pack = await content.makePack({ topicKey: p.topicKey, language: p.language || 'hi',
        seed: p.email || '', ...aiKeys(keys) });
      return { placeholder: false, pack };
    }
    case 'make_video': {
      const keys = await keysFor(String(p.email || '').toLowerCase());
      const pack = await content.makePack({ topicKey: p.topicKey, language: p.language || 'hi',
        seconds: p.seconds || 45, seed: p.email || '', ...aiKeys(keys) });
      const video = await render.renderVideo({ seconds: p.seconds || 45, title: pack.title,
        scriptLines: pack.scriptLines, stockQuery: p.stockQuery || pack.stockQuery,
        stockQueries: p.stockQuery ? [p.stockQuery] : pack.stockQueries,
        stockUrl: p.stockUrl, hook: pack.hook, thumbnailText: pack.thumbnailText,
        language: p.language || 'hi',
        elevenLabsKey: keys.elevenlabs, elevenVoiceId: keys.elevenVoiceId, stockKeys: keys });
      return { placeholder: false, pack, video: { fileName: video.fileName,
        url: render.publicMediaUrl(video.fileName), source: video.source,
        background: video.background || null, editing: video.editing || null, voiceSource: video.voiceSource || null, credit: video.credit || null,
        license: video.license || null, sourcePage: video.sourcePage || null,
        bytes: video.bytes } };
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
          stockQueries: pack.stockQueries, language: p.language || 'hi', elevenLabsKey: keys.elevenlabs,
          elevenVoiceId: keys.elevenVoiceId, stockKeys: keys });
      }
      const { results, blocker } = await publishToAll(email, pack, video, p.platforms);
      if (blocker && !results.length) throw new Error(blocker);
      return { placeholder: false, uploads: results, blocker };
    }
    case 'premake_video':
      return { placeholder: false, ...(await premakeVideo(p, job.id)) };
    case 'daily_autopilot':
      return { placeholder: false, ...(await dailyAutopilot(p, job.id)) };
    case 'reply_comments': {
      const email = String(p.email || '').toLowerCase();
      if (!email) throw new Error('email_required');
      const accounts = await accountsFor(email);
      if (!accounts.length) throw new Error('no_connected_account_oauth_connect_first');
      return { placeholder: false, comments: await commentSweep(email, p.postIds || {}) };
    }
    case 'edit_video':
    case 'raw_footage':
      throw new Error('needs_uploaded_file_in_media_storage_first');
    case 'analyse_video':
      throw new Error('needs_video_file_or_url_and_ai_key');
    case 'problem_solver':
      throw new Error('support_email_needs_gmail_oauth_and_owner_approval');
    default:
      throw new Error(`unknown_job_type_${job.type}`);
  }
}

module.exports = { JOB_TYPES, runJob, dailyAutopilot, premakeVideo, publishToAll, commentSweep, publishAtFor };
