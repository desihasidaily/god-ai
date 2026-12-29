'use strict';
/**
 * Real upload + comment APIs (official only):
 *  - YouTube: resumable upload, commentThreads list, comments insert.
 *  - Facebook Page: /{page}/videos multipart, comments list/reply/like.
 *  - Instagram: Reels container (needs PUBLIC video_url) -> publish,
 *    comments list/reply. Our /media/:file route serves the render.
 * Every call needs a connected account token (oauth.accessTokenFor).
 * Quota note: YouTube upload = 1600 units, default quota 10,000/day
 * (~6 uploads/day/project) until Google grants more — free, but capped.
 */
const fs = require('node:fs');
const oauth = require('./oauth');
const trends = require('./trends');
const memory = require('./memory'); // file-backed Blob stream, poori video RAM me nahi
const { replyFor } = require('./content');

let fetchImpl = (...a) => fetch(...a);
function _setFetch(fn) { fetchImpl = fn || ((...a) => fetch(...a)); }

async function jsonOrThrow(res, what) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data.error?.message || data.error_description || data.error || res.status;
    throw new Error(`${what}_failed_${res.status}: ${String(msg).slice(0, 250)}`);
  }
  return data;
}

/* ---------------- YouTube ---------------- */
async function youtubeUpload(account, { filePath, title, description, tags, categoryId, privacy = 'public', publishAt, thumbnailPath }) {
  const token = await oauth.accessTokenFor(account);
  // Size stat se, body file-backed Blob se stream — poori video
  // RAM me load nahi hoti (parallel platform upload par bhi nahi).
  const size = fs.statSync(filePath).size;
  const init = await fetchImpl(
    'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json',
        'X-Upload-Content-Type': 'video/mp4', 'X-Upload-Content-Length': String(size) },
      body: JSON.stringify({
        snippet: { title: String(title).slice(0, 100), description: description || '',
          tags: tags || [], categoryId: categoryId || '24' },
        status: { privacyStatus: publishAt ? 'private' : privacy, selfDeclaredMadeForKids: false,
          containsSyntheticMedia: true,
          ...(publishAt ? { publishAt } : {}) },
      }),
    });
  if (!init.ok) await jsonOrThrow(init, 'youtube_upload_init');
  const sessionUrl = init.headers.get('location');
  if (!sessionUrl) throw new Error('youtube_upload_no_session_url');
  const put = await fetchImpl(sessionUrl, {
    method: 'PUT', headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(size) },
    body: await memory.fileBlob(filePath, 'video/mp4'),
  });
  const data = await jsonOrThrow(put, 'youtube_upload');
  const out = { platform: 'youtube', id: data.id, url: `https://youtube.com/shorts/${data.id}`,
    privacyStatus: publishAt ? 'private' : privacy,
    ...(publishAt ? { scheduled: true, publishAt } : {}) };
  // Auto thumbnail (best effort): custom thumbnails need a phone-verified
  // channel; failure is reported honestly, upload itself never fails.
  if (thumbnailPath && fs.existsSync(thumbnailPath)) {
    try {
      const thumb = await fetchImpl(
        `https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(data.id)}`,
        { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'image/jpeg' },
          body: await memory.fileBlob(thumbnailPath, 'image/jpeg') });
      if (!thumb.ok) throw new Error(`thumbnail_${thumb.status}`);
      out.thumbnailSet = true;
    } catch (err) { out.thumbnailSet = false; out.thumbnailError = String(err.message || err).slice(0, 160); }
  }
  return out;
}

async function youtubeComments(account, limit = 20) {
  const token = await oauth.accessTokenFor(account);
  const data = await jsonOrThrow(await fetchImpl(
    'https://www.googleapis.com/youtube/v3/commentThreads?part=snippet,replies' +
    `&allThreadsRelatedToChannelId=${encodeURIComponent(account.accountId)}&maxResults=${limit}&order=time`,
    { headers: { Authorization: `Bearer ${token}` } }), 'youtube_comments');
  return (data.items || []).map((item) => {
    const top = item.snippet?.topLevelComment;
    return { id: top?.id, threadId: item.id,
      text: top?.snippet?.textOriginal || '',
      author: top?.snippet?.authorDisplayName || '',
      authorChannelId: top?.snippet?.authorChannelId?.value || '',
      replyCount: item.snippet?.totalReplyCount || 0 };
  }).filter((c) => c.id);
}

async function youtubeReply(account, parentId, text) {
  const token = await oauth.accessTokenFor(account);
  const data = await jsonOrThrow(await fetchImpl(
    'https://www.googleapis.com/youtube/v3/comments?part=snippet', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ snippet: { parentId, textOriginal: text } }),
    }), 'youtube_reply');
  return { id: data.id };
}

/* ---------------- Facebook Page ---------------- */
async function facebookUpload(account, { filePath, title, description }) {
  const token = await oauth.accessTokenFor(account);
  const form = new FormData();
  form.append('source', await memory.fileBlob(filePath, 'video/mp4'), 'god-ai.mp4');
  form.append('title', String(title || '').slice(0, 100));
  form.append('description', description || '');
  form.append('published', 'true');
  form.append('access_token', token);
  const data = await jsonOrThrow(await fetchImpl(
    `https://graph.facebook.com/v21.0/${account.accountId}/videos`,
    { method: 'POST', body: form }), 'facebook_upload');
  return { platform: 'facebook', id: data.id,
    url: `https://www.facebook.com/${account.accountId}/videos/${data.id}` };
}

async function facebookComments(account, postId, limit = 25) {
  const token = await oauth.accessTokenFor(account);
  const data = await jsonOrThrow(await fetchImpl(
    `https://graph.facebook.com/v21.0/${postId}/comments?fields=id,message,from&limit=${limit}` +
    `&access_token=${encodeURIComponent(token)}`), 'facebook_comments');
  return (data.data || []).map((c) => ({ id: c.id, text: c.message || '',
    author: c.from?.name || '', authorId: c.from?.id || '' }));
}

async function facebookReply(account, commentId, text) {
  const token = await oauth.accessTokenFor(account);
  const data = await jsonOrThrow(await fetchImpl(
    `https://graph.facebook.com/v21.0/${commentId}/comments`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ message: text, access_token: token }),
    }), 'facebook_reply');
  // Like the comment too (best effort, never fail the reply for a like).
  await fetchImpl(`https://graph.facebook.com/v21.0/${commentId}/likes`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ access_token: token }),
  }).catch(() => null);
  return { id: data.id };
}

/* ---------------- Instagram ---------------- */
async function instagramUpload(account, { videoUrl, caption }) {
  if (!videoUrl || !/^https:\/\//.test(videoUrl)) {
    throw new Error('instagram_needs_public_https_video_url');
  }
  const token = await oauth.accessTokenFor(account);
  const igId = account.accountId;
  const container = await jsonOrThrow(await fetchImpl(
    `https://graph.facebook.com/v21.0/${igId}/media`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ media_type: 'REELS', video_url: videoUrl,
        caption: caption || '', share_to_feed: 'true', access_token: token }),
    }), 'instagram_container');
  // Poll until Instagram finishes processing (max ~3 min).
  for (let i = 0; i < 36; i += 1) {
    const st = await jsonOrThrow(await fetchImpl(
      `https://graph.facebook.com/v21.0/${container.id}?fields=status_code` +
      `&access_token=${encodeURIComponent(token)}`), 'instagram_status');
    if (st.status_code === 'FINISHED') break;
    if (st.status_code === 'ERROR' || st.status_code === 'EXPIRED') {
      throw new Error(`instagram_processing_${st.status_code.toLowerCase()}`);
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
  const published = await jsonOrThrow(await fetchImpl(
    `https://graph.facebook.com/v21.0/${igId}/media_publish`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ creation_id: container.id, access_token: token }),
    }), 'instagram_publish');
  return { platform: 'instagram', id: published.id,
    url: `https://www.instagram.com/reel/${published.id}` };
}

async function instagramComments(account, mediaId, limit = 25) {
  const token = await oauth.accessTokenFor(account);
  const data = await jsonOrThrow(await fetchImpl(
    `https://graph.facebook.com/v21.0/${mediaId}/comments?fields=id,text,username&limit=${limit}` +
    `&access_token=${encodeURIComponent(token)}`), 'instagram_comments');
  return (data.data || []).map((c) => ({ id: c.id, text: c.text || '', author: c.username || '' }));
}

async function instagramReply(account, commentId, text) {
  const token = await oauth.accessTokenFor(account);
  const data = await jsonOrThrow(await fetchImpl(
    `https://graph.facebook.com/v21.0/${commentId}/replies`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ message: text, access_token: token }),
    }), 'instagram_reply');
  return { id: data.id };
}

/**
 * Reply to recent comments for one account. Skips own comments, spam and
 * brand offers (owner decides deals). Dedupe via account.meta.repliedIds.
 * opts.postIds: facebook/instagram media ids to sweep (from post log).
 */
async function replyToComments(account, { postIds = [], maxReplies = 10 } = {}) {
  const done = new Set(account.meta?.repliedIds || []);
  const results = { replied: [], skipped: 0, flaggedOffers: [] };
  let comments = [];
  if (account.provider === 'youtube') {
    comments = (await youtubeComments(account)).filter((c) => c.authorChannelId !== account.accountId);
  } else if (account.provider === 'facebook') {
    for (const pid of postIds) comments.push(...await facebookComments(account, pid));
    comments = comments.filter((c) => c.authorId !== account.accountId);
  } else if (account.provider === 'instagram') {
    for (const mid of postIds) comments.push(...await instagramComments(account, mid));
  }
  for (const c of comments) {
    if (results.replied.length >= maxReplies) break;
    if (done.has(c.id)) { results.skipped += 1; continue; }
    if (/brand|collab|sponsor|promotion|business|deal/i.test(c.text)) {
      results.flaggedOffers.push({ commentId: c.id, author: c.author, text: c.text.slice(0, 200) });
      done.add(c.id); continue;
    }
    const text = replyFor(c.text, c.id.length);
    if (!text) { results.skipped += 1; done.add(c.id); continue; }
    if (account.provider === 'youtube') await youtubeReply(account, c.id, text);
    else if (account.provider === 'facebook') await facebookReply(account, c.id, text);
    else await instagramReply(account, c.id, text);
    done.add(c.id);
    results.replied.push({ commentId: c.id, author: c.author, reply: text });
  }
  return { ...results, repliedIds: [...done].slice(-500) };
}

/** Recent Instagram trend check (official Hashtag Search). Sirf format/
 * category/velocity signal milta hai — caption/audio copy nahi. */
async function instagramTrendSignals(account, { niche = '', hashtags } = {}) {
  if (!account || account.provider !== 'instagram') {
    return trends.fetchInstagramTrendSignals({ niche, hashtags });
  }
  const token = await oauth.metaUserTokenFor(account);
  return trends.fetchInstagramTrendSignals({
    igUserId: account.accountId, accessToken: token, niche, hashtags });
}

module.exports = { youtubeUpload, facebookUpload, instagramUpload,
  youtubeComments, facebookComments, instagramComments, instagramTrendSignals,
  replyToComments, _setFetch };
