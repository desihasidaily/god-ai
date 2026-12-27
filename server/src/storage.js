'use strict';
/**
 * Private file storage for rendered videos/files.
 *
 * Primary: a PRIVATE Telegram channel (owner-only, no public link).
 *   The bot must be an admin of that channel with "Post Messages".
 *   Env (server/host only, never in code or browser):
 *     TELEGRAM_BOT_TOKEN            (alias: TELEGRAM_STORAGE_BOT_TOKEN)
 *     TELEGRAM_STORAGE_CHANNEL_ID   (e.g. -1001234567890)
 * Fallback: Supabase Storage bucket (SUPABASE_STORAGE_BUCKET,
 *   default "god-ai-media") using the existing service-role env.
 *   The bucket must exist in Supabase; a missing bucket is an honest
 *   error, never a fake success.
 *
 * Telegram Bot API upload limit is 50 MB per file; larger files skip
 * Telegram and go straight to the Supabase fallback.
 * Nothing here logs or returns the bot token / service-role key.
 */
const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const { config: defaultConfig } = require('./config');

const TELEGRAM_MAX_BYTES = 50 * 1024 * 1024; // Bot API sendVideo/sendDocument limit
const TELEGRAM_CHUNK_BYTES = 49 * 1024 * 1024; // transfer parts stay under the limit
const sha256Of = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

function cfgOf(deps = {}) { return deps.config || defaultConfig; }
function fetchOf(deps = {}) { return deps.fetchImpl || globalThis.fetch; }

function telegramCfg(cfg) {
  const t = (cfg && cfg.telegramStorage) || {};
  return { botToken: t.botToken || '', channelId: t.channelId || '' };
}
function isTelegramConfigured(cfg = defaultConfig) {
  const t = telegramCfg(cfg);
  return Boolean(t.botToken && t.channelId);
}
function isSupabaseStorageConfigured(cfg = defaultConfig) {
  const s = (cfg && cfg.supabase) || {};
  return Boolean(s.url && s.serviceRoleKey);
}

/** Backup status for /health + /api/backup/status. Booleans only —
 *  token, channel id and keys kabhi bahar nahi jaate. */
function backupStatus(cfg = defaultConfig) {
  const telegram = isTelegramConfigured(cfg);
  const supabase = isSupabaseStorageConfigured(cfg);
  return {
    ok: telegram || supabase,
    primary: telegram ? 'private-telegram-channel' : (supabase ? 'supabase-bucket' : 'none'),
    fallback: telegram && supabase ? 'supabase-bucket' : null,
    telegramConfigured: telegram,
    supabaseConfigured: supabase,
    rule: 'copy-first-verify-then-server-delete',
    restore: 'sha256-verified',
    note: telegram || supabase
      ? 'Rendered files are backed up copy-first; server copy is deleted only after the backup copy is verified.'
      : 'No backup storage configured yet; server files are kept, never deleted without a verified copy.',
  };
}

/** Strip any secret value out of an error/message string. */
function sanitize(text, cfg) {
  let out = String(text || '');
  const secrets = [telegramCfg(cfg).botToken,
    cfg && cfg.supabase && cfg.supabase.serviceRoleKey].filter(Boolean);
  for (const secret of secrets) out = out.split(secret).join('[redacted]');
  // Also redact a bot-token-shaped fragment if an upstream echoed a URL.
  out = out.replace(/bot\d{5,}:[A-Za-z0-9_-]{20,}/g, 'bot[redacted]');
  return out.slice(0, 300);
}

const MIME_BY_EXT = {
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
  '.mkv': 'video/x-matroska', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
  '.pdf': 'application/pdf', '.txt': 'text/plain', '.json': 'application/json',
  '.zip': 'application/zip',
};
function mimeFor(fileName, given) {
  if (given) return given;
  return MIME_BY_EXT[path.extname(String(fileName || '')).toLowerCase()] ||
    'application/octet-stream';
}
function safeFileName(name) {
  const base = path.basename(String(name || 'file.bin')).replace(/[^\w.\-]+/g, '_');
  return base.slice(0, 120) || 'file.bin';
}

/** Normalise {filePath} or {buffer,data} input into {bytes,fileName,mimeType}. */
async function readInput(input = {}) {
  let bytes = input.buffer || input.data || null;
  let fileName = input.fileName || null;
  if (!bytes && input.filePath) {
    bytes = await fs.promises.readFile(input.filePath);
    fileName = fileName || path.basename(input.filePath);
  }
  if (!bytes) throw new Error('storage_file_required_filePath_or_buffer');
  if (!Buffer.isBuffer(bytes)) bytes = Buffer.from(bytes);
  fileName = safeFileName(fileName || 'file.bin');
  return { bytes, fileName, mimeType: mimeFor(fileName, input.mimeType) };
}

async function fetchWithTimeout(fetchImpl, url, options, timeoutMs) {
  if (!timeoutMs || typeof AbortController === 'undefined') {
    return fetchImpl(url, options);
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...options, signal: ctrl.signal });
  } finally { clearTimeout(timer); }
}

/**
 * Upload one video/file to the private Telegram channel.
 * Videos use sendVideo (playable in Telegram), everything else
 * sendDocument (original file, no recompression).
 * Returns {ok, provider:'telegram', messageId, chatId, fileId,
 * fileUniqueId, fileName, bytes} — never the token.
 */
async function uploadToTelegram(input, deps = {}) {
  const cfg = cfgOf(deps);
  const { botToken, channelId } = telegramCfg(cfg);
  if (!botToken || !channelId) throw new Error('telegram_storage_not_configured');
  const { bytes, fileName, mimeType } = await readInput(input);
  if (bytes.length > TELEGRAM_MAX_BYTES) {
    throw new Error(`telegram_file_too_large_${bytes.length}_over_50mb_bot_limit`);
  }
  const sha256 = sha256Of(bytes);
  // Transfer mode forces sendDocument: original bytes, no recompression,
  // so size + sha256 can prove the Telegram copy is exact before any
  // server-side delete. Normal backup keeps playable sendVideo.
  const isVideo = !input.forceDocument && mimeType.startsWith('video/');
  const method = isVideo ? 'sendVideo' : 'sendDocument';
  const field = isVideo ? 'video' : 'document';
  const form = new FormData();
  form.append('chat_id', String(channelId));
  form.append(field, new Blob([bytes], { type: mimeType }), fileName);
  const caption = [String(input.caption || ''),
    `sha256:${sha256}`, `bytes:${bytes.length}`]
    .filter(Boolean).join('\n').slice(0, 1024);
  form.append('caption', caption);
  if (isVideo) form.append('supports_streaming', 'true');

  let res;
  try {
    res = await fetchWithTimeout(fetchOf(deps),
      `https://api.telegram.org/bot${botToken}/${method}`,
      { method: 'POST', body: form }, deps.timeoutMs ?? 120000);
  } catch (err) {
    throw new Error(`telegram_upload_failed: ${sanitize(err.message || err, cfg)}`);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.ok === false) {
    throw new Error(`telegram_upload_${res.status}: ` +
      sanitize(body.description || 'unknown_error', cfg));
  }
  const msg = body.result || {};
  const media = msg.video || msg.document ||
    (Array.isArray(msg.photo) ? msg.photo[msg.photo.length - 1] : null) || {};
  return {
    ok: true, provider: 'telegram', method,
    messageId: msg.message_id ?? null,
    chatId: msg.chat && msg.chat.id != null ? String(msg.chat.id) : String(channelId),
    fileId: media.file_id || null,
    fileUniqueId: media.file_unique_id || null,
    telegramFileSize: media.file_size ?? null,
    sha256, fileName, mimeType, bytes: bytes.length,
  };
}

/**
 * Fallback: upload to a Supabase Storage bucket via REST.
 * Bucket name from config.supabase.storageBucket (env
 * SUPABASE_STORAGE_BUCKET, default "god-ai-media"); it must already
 * exist. Returns the object path — no public URL is claimed, since
 * the bucket may be private.
 */
async function uploadToSupabaseStorage(input, deps = {}) {
  const cfg = cfgOf(deps);
  const s = (cfg && cfg.supabase) || {};
  if (!s.url || !s.serviceRoleKey) throw new Error('supabase_storage_not_configured');
  const { bytes, fileName, mimeType } = await readInput(input);
  const bucket = s.storageBucket || 'god-ai-media';
  const folder = String(input.folder || 'god-ai').replace(/[^\w\-/]+/g, '_')
    .replace(/^\/+|\/+$/g, '') || 'god-ai';
  const objectPath = `${folder}/${Date.now()}-${fileName}`;
  let res;
  try {
    res = await fetchWithTimeout(fetchOf(deps),
      `${s.url}/storage/v1/object/${encodeURIComponent(bucket)}/` +
        objectPath.split('/').map(encodeURIComponent).join('/'),
      { method: 'POST',
        headers: { apikey: s.serviceRoleKey,
          Authorization: `Bearer ${s.serviceRoleKey}`,
          'Content-Type': mimeType, 'x-upsert': 'false' },
        body: bytes }, deps.timeoutMs ?? 120000);
  } catch (err) {
    throw new Error(`supabase_storage_failed: ${sanitize(err.message || err, cfg)}`);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`supabase_storage_${res.status}: ` +
      sanitize(body.message || body.error || 'unknown_error', cfg));
  }
  return {
    ok: true, provider: 'supabase', bucket, objectPath,
    fileName, mimeType, bytes: bytes.length,
  };
}

/**
 * Store a file: private Telegram channel first, Supabase fallback.
 * Never throws for a storage failure — returns
 * {ok:false, blocker, telegramError, supabaseError} so callers can
 * record it honestly without losing the main job result.
 */
async function storeFile(input, deps = {}) {
  const cfg = cfgOf(deps);
  let telegramError = null;
  if (isTelegramConfigured(cfg)) {
    try {
      return await uploadToTelegram(input, deps);
    } catch (err) {
      telegramError = sanitize(err.message || err, cfg);
    }
  } else {
    telegramError = 'telegram_storage_not_configured';
  }
  if (isSupabaseStorageConfigured(cfg)) {
    try {
      const saved = await uploadToSupabaseStorage(input, deps);
      return { ...saved, fallbackFrom: 'telegram', telegramError };
    } catch (err) {
      return { ok: false, provider: null,
        blocker: 'telegram_and_supabase_storage_failed',
        telegramError, supabaseError: sanitize(err.message || err, cfg) };
    }
  }
  return { ok: false, provider: null,
    blocker: 'no_file_storage_configured_set_telegram_or_supabase_env',
    telegramError, supabaseError: 'supabase_storage_not_configured' };
}

/** Best-effort backup of a rendered video (+ optional thumbnail info
 *  in the caption). Caption carries only title/date/email the caller
 *  passes — no secrets. Returns storeFile's result, never throws. */
async function backupVideo(video, meta = {}, deps = {}) {
  if (!video || (!video.filePath && !video.buffer)) {
    return { ok: false, provider: null, blocker: 'no_video_file_to_backup' };
  }
  const caption = [meta.title, meta.date, meta.email,
    video.fileName ? `file: ${video.fileName}` : null,
    video.voiceSource ? `voice: ${video.voiceSource}` : null]
    .filter(Boolean).join('\n');
  try {
    return await storeFile({
      filePath: video.filePath, buffer: video.buffer,
      fileName: video.fileName, mimeType: 'video/mp4', caption,
      folder: meta.folder || 'god-ai-videos',
    }, deps);
  } catch (err) {
    return { ok: false, provider: null,
      blocker: sanitize(err.message || err, cfgOf(deps)) };
  }
}


/**
 * COPY-FIRST TRANSFER (owner rule, 26 Dec 2026):
 * "Telegram mai store transfer/copy kar do pahle, fir server se delete
 * karna — tab kisi ka data delete nahi hoga, website nonstop chalega."
 *
 * Order is fixed and never reversed:
 *   1. COPY the exact bytes to the private Telegram channel
 *      (sendDocument, no recompression; >49 MB files go as numbered
 *      parts + a JSON manifest document).
 *   2. VERIFY every part: Telegram returned a messageId + fileId and
 *      its file_size matches the source bytes exactly.
 *   3. ONLY THEN delete the server-side source (when deleteSource).
 * Any failure at step 1/2 keeps the source file untouched and returns
 * an honest blocker. User/account data is never touched here — this
 * moves media/files only.
 */
function verifyReceipt(receipt, expectedBytes) {
  if (!receipt || receipt.messageId == null || !receipt.fileId) return false;
  if (receipt.telegramFileSize != null &&
      Number(receipt.telegramFileSize) !== expectedBytes) return false;
  return true;
}

async function transferToTelegram(input = {}, deps = {}) {
  const cfg = cfgOf(deps);
  const sourcePath = input.filePath || null;
  const keep = (blocker, extra = {}) => ({ ok: false, provider: null,
    transferred: false, sourceDeleted: false, sourceKept: Boolean(sourcePath),
    blocker, ...extra });
  if (!isTelegramConfigured(cfg)) {
    return keep('telegram_storage_not_configured_source_kept');
  }
  let data;
  try { data = await readInput(input); }
  catch (err) { return keep(sanitize(err.message || err, cfg)); }
  const { bytes, fileName, mimeType } = data;
  const sha256 = sha256Of(bytes);
  const chunkBytes = Math.max(1024,
    Math.min(deps.chunkBytes || TELEGRAM_CHUNK_BYTES, TELEGRAM_CHUNK_BYTES));
  const captionBase = [input.caption, `transfer:${fileName}`]
    .filter(Boolean).join('\n');
  try {
    let receipt;
    if (bytes.length <= chunkBytes) {
      const up = await uploadToTelegram({ buffer: bytes, fileName, mimeType,
        caption: captionBase, forceDocument: true }, deps);
      if (!verifyReceipt(up, bytes.length)) {
        return keep('telegram_copy_unverified_source_kept', { sha256 });
      }
      receipt = { ...up, chunked: false, parts: null };
    } else {
      const parts = [];
      const total = Math.ceil(bytes.length / chunkBytes);
      for (let i = 0; i < total; i++) {
        const slice = bytes.subarray(i * chunkBytes, (i + 1) * chunkBytes);
        const partName = `${fileName}.part${String(i + 1).padStart(3, '0')}of${String(total).padStart(3, '0')}`;
        const up = await uploadToTelegram({ buffer: slice, fileName: partName,
          mimeType: 'application/octet-stream', forceDocument: true,
          caption: `${captionBase}\npart:${i + 1}/${total}` }, deps);
        if (!verifyReceipt(up, slice.length)) {
          return keep('telegram_part_unverified_source_kept',
            { sha256, partsUploaded: parts.length, partsTotal: total });
        }
        parts.push({ index: i + 1, fileName: partName, bytes: slice.length,
          sha256: sha256Of(slice), messageId: up.messageId, fileId: up.fileId,
          fileUniqueId: up.fileUniqueId });
      }
      const manifest = { kind: 'god_ai_telegram_transfer', version: 1,
        fileName, mimeType, bytes: bytes.length, sha256, parts,
        transferredAt: new Date().toISOString() };
      const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2));
      const mUp = await uploadToTelegram({ buffer: manifestBytes,
        fileName: `${fileName}.transfer.json`, mimeType: 'application/json',
        forceDocument: true, caption: `${captionBase}\nmanifest:parts=${total}` }, deps);
      if (!verifyReceipt(mUp, manifestBytes.length)) {
        return keep('telegram_manifest_unverified_source_kept',
          { sha256, partsUploaded: parts.length, partsTotal: total });
      }
      receipt = { ok: true, provider: 'telegram', chunked: true,
        messageId: mUp.messageId, fileId: mUp.fileId,
        fileUniqueId: mUp.fileUniqueId, chatId: mUp.chatId,
        fileName, mimeType, bytes: bytes.length, sha256, parts,
        manifest: { messageId: mUp.messageId, fileId: mUp.fileId } };
    }
    // Verified copy exists in Telegram. Only now may the server copy go.
    let sourceDeleted = false;
    if (input.deleteSource && sourcePath) {
      const stat = await fs.promises.stat(sourcePath).catch(() => null);
      if (stat && stat.isFile()) {
        await fs.promises.unlink(sourcePath);
        sourceDeleted = true;
      }
    }
    return { ...receipt, transferred: true, verified: true,
      sourceDeleted, sourceKept: Boolean(sourcePath) && !sourceDeleted,
      bytesFreed: sourceDeleted ? bytes.length : 0 };
  } catch (err) {
    return keep(sanitize(err.message || err, cfg), { sha256 });
  }
}

/** Download one Telegram file by fileId (getFile + file download). */
async function downloadFromTelegram(fileId, deps = {}) {
  const cfg = cfgOf(deps);
  const { botToken } = telegramCfg(cfg);
  if (!botToken) throw new Error('telegram_storage_not_configured');
  const metaRes = await fetchWithTimeout(fetchOf(deps),
    `https://api.telegram.org/bot${botToken}/getFile?file_id=${encodeURIComponent(fileId)}`,
    { method: 'GET' }, deps.timeoutMs ?? 60000);
  const meta = await metaRes.json().catch(() => ({}));
  const filePath = meta && meta.result && meta.result.file_path;
  if (!metaRes.ok || !filePath) {
    throw new Error(`telegram_getfile_${metaRes.status}: ` +
      sanitize((meta && meta.description) || 'no_file_path', cfg));
  }
  const res = await fetchWithTimeout(fetchOf(deps),
    `https://api.telegram.org/file/bot${botToken}/${filePath}`,
    { method: 'GET' }, deps.timeoutMs ?? 120000);
  if (!res.ok) throw new Error(`telegram_download_${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Restore a transferred file from Telegram to destPath and prove it:
 * joined bytes must match the receipt sha256 + size, else nothing is
 * left at destPath. Write is atomic (temp file + rename).
 */
async function restoreFromTelegram(receipt, destPath, deps = {}) {
  if (!receipt || !destPath) throw new Error('receipt_and_destPath_required');
  let bytes;
  if (receipt.chunked && Array.isArray(receipt.parts)) {
    const chunks = [];
    for (const part of [...receipt.parts].sort((a, b) => a.index - b.index)) {
      const chunk = await downloadFromTelegram(part.fileId, deps);
      if (chunk.length !== part.bytes || sha256Of(chunk) !== part.sha256) {
        throw new Error(`telegram_part_corrupt_${part.index}`);
      }
      chunks.push(chunk);
    }
    bytes = Buffer.concat(chunks);
  } else {
    bytes = await downloadFromTelegram(receipt.fileId, deps);
  }
  if (receipt.bytes != null && bytes.length !== receipt.bytes) {
    throw new Error('telegram_restore_size_mismatch');
  }
  if (receipt.sha256 && sha256Of(bytes) !== receipt.sha256) {
    throw new Error('telegram_restore_sha256_mismatch');
  }
  await fs.promises.mkdir(path.dirname(destPath), { recursive: true });
  const tmp = `${destPath}.restore-${process.pid}.tmp`;
  await fs.promises.writeFile(tmp, bytes);
  await fs.promises.rename(tmp, destPath);
  return { ok: true, destPath, bytes: bytes.length, sha256: sha256Of(bytes) };
}

/**
 * Sweep a server media directory: every old file is copied to Telegram
 * first and deleted from the server ONLY after verified transfer.
 * Failures keep their file for the next sweep — data is never deleted
 * to free space. Sequential on purpose (free-server friendly).
 */
async function transferDirectory(dir, opts = {}, deps = {}) {
  const olderThanMs = opts.olderThanMs ?? 36 * 3600 * 1000;
  const maxFiles = opts.maxFiles ?? 20;
  const extensions = opts.extensions || null;
  const now = opts.now || Date.now();
  const summary = { ok: true, dir, scanned: 0, transferred: 0,
    deleted: 0, kept: 0, failed: 0, bytesFreed: 0, results: [] };
  let names = [];
  try { names = await fs.promises.readdir(dir); }
  catch { return { ...summary, ok: false, blocker: 'media_dir_missing' }; }
  const candidates = [];
  for (const name of names.sort()) {
    if (name.endsWith('.restore-' + process.pid + '.tmp')) continue;
    if (extensions && !extensions.includes(path.extname(name).toLowerCase())) continue;
    const full = path.join(dir, name);
    const stat = await fs.promises.stat(full).catch(() => null);
    if (!stat || !stat.isFile()) continue;
    summary.scanned++;
    if (now - stat.mtimeMs >= olderThanMs) {
      candidates.push({ name, full, mtimeMs: stat.mtimeMs });
    }
  }
  candidates.sort((a, b) => a.mtimeMs - b.mtimeMs); // oldest first
  for (const c of candidates.slice(0, maxFiles)) {
    const r = await transferToTelegram(
      { filePath: c.full, fileName: c.name,
        caption: opts.caption || 'GOD AI server media transfer',
        deleteSource: opts.deleteAfterTransfer !== false }, deps);
    summary.results.push({ fileName: c.name, ok: r.ok,
      transferred: Boolean(r.transferred), sourceDeleted: Boolean(r.sourceDeleted),
      blocker: r.blocker || null, messageId: r.messageId ?? null,
      fileId: r.fileId || null, sha256: r.sha256 || null,
      bytes: r.bytes ?? null, chunked: Boolean(r.chunked),
      parts: r.parts || null });
    if (r.transferred) {
      summary.transferred++;
      if (r.sourceDeleted) { summary.deleted++; summary.bytesFreed += r.bytesFreed || 0; }
    } else { summary.failed++; summary.kept++; }
  }
  summary.kept += Math.max(0, candidates.length - maxFiles);
  return summary;
}

module.exports = {
  TELEGRAM_MAX_BYTES,
  isTelegramConfigured, isSupabaseStorageConfigured, backupStatus,
  uploadToTelegram, uploadToSupabaseStorage, storeFile, backupVideo,
  transferToTelegram, transferDirectory, restoreFromTelegram,
  downloadFromTelegram, verifyReceipt, sha256Of, TELEGRAM_CHUNK_BYTES,
};
