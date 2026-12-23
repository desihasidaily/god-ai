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
  'upload_post', 'reply_comments', 'problem_solver', 'daily_autopilot', 'raw_footage'];

async function accountsFor(email, platforms) {
  const all = await store.listAccounts(email);
  return all.filter((a) => a.status === 'connected' &&
    (!platforms || platforms.includes(a.provider)));
}

async function publishToAll(email, pack, video, platforms) {
  const accounts = await accountsFor(email, platforms);
  const results = [];
  if (!accounts.length) {
    return { results, blocker: 'no_connected_account_oauth_connect_first' };
  }
  for (const account of accounts) {
    try {
      let posted;
      if (account.provider === 'youtube') {
        posted = await providers.youtubeUpload(account, { filePath: video.filePath,
          title: pack.title, description: pack.description, tags: pack.tags,
          categoryId: pack.categoryId });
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

async function dailyAutopilot(payload) {
  const email = String(payload.email || '').toLowerCase();
  if (!email) throw new Error('email_required');
  const schedule = payload.schedule || await store.getSchedule(email);
  const dayNumber = Math.floor(Date.now() / 86400000);
  const long = schedule.longVideoEveryDays > 0 &&
    dayNumber % schedule.longVideoEveryDays === 0;
  const seconds = Math.min(schedule.maxDurationSeconds || 180,
    long ? 150 : (schedule.durationSeconds || 45));
  const keys = await keysFor(email);
  const pack = await content.makePack({ topicKey: payload.topicKey,
    language: schedule.language || 'hi', long, allowedTopics: schedule.topics,
    seed: email, geminiKey: keys.gemini, hfToken: keys.huggingface });
  const video = await render.renderVideo({ seconds, width: schedule.renderWidth, height: schedule.renderHeight, title: pack.title,
    scriptLines: pack.scriptLines, stockQuery: pack.stockQuery,
    language: schedule.language || 'hi', elevenLabsKey: keys.elevenlabs,
    elevenVoiceId: keys.elevenVoiceId, stockKeys: keys });
  const { results, blocker } = await publishToAll(email, pack, video,
    schedule.platforms || ['youtube', 'instagram', 'facebook']);
  const postIds = {};
  for (const r of results) if (r.ok) (postIds[r.platform] = postIds[r.platform] || []).push(r.id);
  const comments = schedule.commentReply === false ? [] : await commentSweep(email, postIds);
  return { email, date: payload.date || null, long, seconds,
    topic: pack.topic, title: pack.title, contentSource: pack.source,
    video: { fileName: video.fileName, source: video.source, credit: video.credit,
      license: video.license || null, voiceSource: video.voiceSource || null,
      sourcePage: video.sourcePage, bytes: video.bytes },
    uploads: results, blocker, comments };
}

async function runJob(job) {
  const p = job.payload || {};
  switch (job.type) {
    case 'seo': {
      const keys = await keysFor(String(p.email || '').toLowerCase());
      const pack = await content.makePack({ topicKey: p.topicKey, language: p.language || 'hi',
        seed: p.email || '', geminiKey: keys.gemini, hfToken: keys.huggingface });
      return { placeholder: false, pack };
    }
    case 'make_video': {
      const keys = await keysFor(String(p.email || '').toLowerCase());
      const pack = await content.makePack({ topicKey: p.topicKey, language: p.language || 'hi',
        seed: p.email || '', geminiKey: keys.gemini, hfToken: keys.huggingface });
      const video = await render.renderVideo({ seconds: p.seconds || 45, title: pack.title,
        scriptLines: pack.scriptLines, stockQuery: p.stockQuery || pack.stockQuery,
        stockUrl: p.stockUrl, language: p.language || 'hi',
        elevenLabsKey: keys.elevenlabs, elevenVoiceId: keys.elevenVoiceId, stockKeys: keys });
      return { placeholder: false, pack, video: { fileName: video.fileName,
        url: render.publicMediaUrl(video.fileName), source: video.source,
        voiceSource: video.voiceSource || null, credit: video.credit || null,
        license: video.license || null, sourcePage: video.sourcePage || null,
        bytes: video.bytes } };
    }
    case 'upload_post': {
      const email = String(p.email || '').toLowerCase();
      if (!email) throw new Error('email_required');
      const keys = await keysFor(email);
      const pack = p.pack || await content.makePack({ topicKey: p.topicKey, language: p.language || 'hi',
        seed: email, geminiKey: keys.gemini, hfToken: keys.huggingface });
      let video;
      if (p.fileName && fs.existsSync(`${render.mediaDir()}/${p.fileName}`)) {
        video = { fileName: p.fileName, filePath: `${render.mediaDir()}/${p.fileName}` };
      } else {
        video = await render.renderVideo({ seconds: p.seconds || 45, title: pack.title,
          scriptLines: pack.scriptLines, stockQuery: pack.stockQuery,
          language: p.language || 'hi', elevenLabsKey: keys.elevenlabs,
          elevenVoiceId: keys.elevenVoiceId, stockKeys: keys });
      }
      const { results, blocker } = await publishToAll(email, pack, video, p.platforms);
      if (blocker && !results.length) throw new Error(blocker);
      return { placeholder: false, uploads: results, blocker };
    }
    case 'daily_autopilot':
      return { placeholder: false, ...(await dailyAutopilot(p)) };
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

module.exports = { JOB_TYPES, runJob, dailyAutopilot, publishToAll, commentSweep };
