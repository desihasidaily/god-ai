'use strict';
/**
 * Memory guard for the free 512 MB Render instance (OOM restarts
 * 27 Dec 2026, twice in one day).
 *
 * Sach ye hai: Telegram storage alag hai (file godam), Render RAM
 * alag hai (chhoti table jahan kaam hota hai). Video render me
 * ffmpeg + Node dono isi 512 MB me rehte hain, isliye:
 *  - Maker (render) ek time par sirf 1, aur RAM zyada bhari ho toh
 *    naya Maker job thoda ruk kar (queue me) chalega, crash nahi.
 *  - Badi file RAM me poori load nahi hogi — stream hogi.
 *  - Cache/rate-limit maps ki hard cap + TTL hai, bina ruke nahi badhenge.
 *  - Beech ki temp files job ke baad + startup par saaf hongi.
 *    Render ki .mp4 kabhi yahan delete nahi hoti (copy-first rule:
 *    pehle Telegram copy+verify, tabhi server delete — storage.js).
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MB = 1024 * 1024;
const LIMIT_MB = Math.max(128,
  Number(process.env.GOD_MEMORY_LIMIT_MB) || 512);
// Node RSS is limit ke upar ho toh ffmpeg ke liye jagah nahi bachegi.
const MAKER_MAX_RSS_RATIO = 0.55; // 512MB par ~281MB; ffmpeg ko ~231MB headroom (29 Dec OOM)
const WARN_RATIO = 0.50;
const HIGH_RATIO = 0.80;
// Voice halka hai (network stream -> disk, ffmpeg render nahi), isliye
// Maker rukne par bhi voice chalta rahega. Sirf critical par voice
// thoda rukega (queue.js limited wait, fir chalega hi).
const VOICE_MAX_RSS_RATIO = HIGH_RATIO;

const round1 = (n) => Math.round(n * 10) / 10;

// Chhota server (Render free 512MB): render profile, verify, clones
// aur civilization save — sab isi ek flag se halke mode me jate hain.
// Bada server (GOD_MEMORY_LIMIT_MB > 640) aate hi pura quality wapas.
const SMALL_SERVER = LIMIT_MB <= 640;

// Render chal raha hai ya nahi (counter, nested-safe). Civilization
// snapshot save aur dusri lane isse dekh kar render ke beech me
// bhaari kaam nahi karte — 29 Dec OOM loop ki ek wajah yahi thi.
let renderActiveCount = 0;
function beginRender() { renderActiveCount += 1; return renderActiveCount; }
function endRender() {
  renderActiveCount = Math.max(0, renderActiveCount - 1);
  return renderActiveCount;
}
function isRenderActive() { return renderActiveCount > 0; }

function memoryStatus(usage = process.memoryUsage(), limitMb = LIMIT_MB) {
  const rssMb = usage.rss / MB;
  const ratio = rssMb / limitMb;
  const pressure = ratio >= HIGH_RATIO ? 'critical'
    : ratio >= MAKER_MAX_RSS_RATIO ? 'high'
    : ratio >= WARN_RATIO ? 'warn' : 'ok';
  return {
    rssMb: round1(rssMb),
    heapUsedMb: round1((usage.heapUsed || 0) / MB),
    heapTotalMb: round1((usage.heapTotal || 0) / MB),
    externalMb: round1((usage.external || 0) / MB),
    arrayBuffersMb: round1((usage.arrayBuffers || 0) / MB),
    limitMb,
    headroomMb: round1(Math.max(0, limitMb - rssMb)),
    pressure,
    makerAllowed: ratio < MAKER_MAX_RSS_RATIO,
    renderAllowed: ratio < MAKER_MAX_RSS_RATIO,
    voiceAllowed: ratio < VOICE_MAX_RSS_RATIO,
    makerMaxRssMb: Math.floor(limitMb * MAKER_MAX_RSS_RATIO),
    voiceMaxRssMb: Math.floor(limitMb * VOICE_MAX_RSS_RATIO),
    thresholds: { warnRatio: WARN_RATIO,
      makerMaxRatio: MAKER_MAX_RSS_RATIO, voiceMaxRatio: VOICE_MAX_RSS_RATIO,
      criticalRatio: HIGH_RATIO,
      warnMb: Math.floor(limitMb * WARN_RATIO),
      criticalMb: Math.floor(limitMb * HIGH_RATIO) },
    note: 'Node process RSS only; ffmpeg child memory is extra, ' +
      'so Maker pauses well before the limit.',
  };
}

/** GC sirf tab jab --expose-gc ke saath chala ho; warna chup-chaap no-op. */
function tryGc() {
  try {
    if (typeof global.gc === 'function') { global.gc(); return true; }
  } catch { /* ignore */ }
  return false;
}

/**
 * Map ko cap + TTL ke andar rakho (rate-limit, oauth state, trend
 * cache jaise maps bina cap ke hamesha badhte rehte the).
 * timeOf(value) -> ms timestamp; na mile toh sirf size cap lagega.
 * Sabse purane (insertion order) pehle nikalte hain.
 */
function pruneMap(map, { max = 1000, ttlMs = 0, now = Date.now(),
  timeOf = null } = {}) {
  let removed = 0;
  if (ttlMs > 0 && timeOf) {
    for (const [k, v] of map) {
      const t = timeOf(v);
      if (Number.isFinite(t) && now - t > ttlMs) { map.delete(k); removed++; }
    }
  }
  while (map.size > max) {
    const first = map.keys().next();
    if (first.done) break;
    map.delete(first.value); removed++;
  }
  return removed;
}

/* ---------------- streaming file helpers ---------------- */

/** File ka sha256 bina poori file RAM me lade. */
function hashFile(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const rs = fs.createReadStream(filePath);
    rs.on('data', (c) => hash.update(c));
    rs.on('error', reject);
    rs.on('end', () => resolve(hash.digest('hex')));
  });
}

/** File ka ek hissa (chunk/part) stream se hash karo. */
function hashFileRange(filePath, start, length) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const rs = fs.createReadStream(filePath,
      { start, end: start + length - 1 });
    rs.on('data', (c) => hash.update(c));
    rs.on('error', reject);
    rs.on('end', () => resolve(hash.digest('hex')));
  });
}

/**
 * File-backed Blob (fs.openAsBlob, Node >=19.8): FormData upload me
 * undici file ko stream karta hai, poori video RAM me copy nahi hoti.
 * Purane Node par chhoti file ke liye buffer fallback.
 */
async function fileBlob(filePath, type) {
  if (typeof fs.openAsBlob === 'function') {
    return fs.openAsBlob(filePath, type ? { type } : undefined);
  }
  const bytes = await fs.promises.readFile(filePath);
  return new Blob([bytes], type ? { type } : undefined);
}

/** File ke ek hisse ka Blob — badi file ke Telegram parts ke liye. */
async function fileRangeBlob(filePath, start, length, type) {
  const fh = await fs.promises.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(length);
    const { bytesRead } = await fh.read(buf, 0, length, start);
    return new Blob([buf.subarray(0, bytesRead)],
      type ? { type } : undefined);
  } finally { await fh.close(); }
}

/**
 * Download seedha disk par stream karo, RAM me poora buffer nahi.
 * maxBytes se bada hote hi rok kar aadhi file delete kar deta hai.
 * Returns {bytes, head} — head pehle 16 byte (magic-byte check ke liye).
 * Test-mock fetch (sirf arrayBuffer wala) bhi chalta hai.
 */
async function downloadToFile(res, dest, { maxBytes = 80 * MB } = {}) {
  const declared = Number(res.headers?.get?.('content-length') || 0);
  if (declared > maxBytes) throw new Error('download_too_large');
  let bytes = 0;
  let head = Buffer.alloc(0);
  const note = (chunk) => {
    bytes += chunk.length;
    if (bytes > maxBytes) throw new Error('download_too_large');
    if (head.length < 16) {
      head = Buffer.concat([head, chunk]).subarray(0, 16);
    }
  };
  try {
    if (res.body && typeof res.body[Symbol.asyncIterator] === 'function') {
      const ws = fs.createWriteStream(dest);
      try {
        for await (const chunk of res.body) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          note(buf);
          if (!ws.write(buf)) {
            await new Promise((r) => ws.once('drain', r));
          }
        }
      } finally {
        await new Promise((r) => ws.end(r));
      }
    } else if (typeof res.arrayBuffer === 'function') {
      const buf = Buffer.from(await res.arrayBuffer());
      note(buf);
      await fs.promises.writeFile(dest, buf);
    } else {
      throw new Error('download_no_body');
    }
  } catch (err) {
    try { await fs.promises.unlink(dest); } catch { /* ignore */ }
    throw err;
  }
  return { bytes, head };
}

/* ---------------- temp cleanup ---------------- */

// Sirf beech-ki (intermediate) cheezein. Render .mp4 / thumbnail /
// user file yahan KABHI delete nahi hoti — woh copy-first rule se
// storage.js transferDirectory hi hatata hai, verify ke baad.
const TEMP_DIR_RE = /^(cartoon|cartoon-scenes|fresh|emotional|style3d|scenes|frames)-/;
const TEMP_FILE_RE = /(-music\.bin|-voice-[^/]*\.(wav|mp3|ogg|txt)|-gtts-[^/]*\.(mp3|txt|wav)|\.photo\.mp4|\.restore-\d+\.tmp|-concat\.txt|\.part)$/;
// NOTE: voice-cache/ dir is list me NAHI hai — woh cache hai, temp
// nahi; uski safai voice.js pruneVoiceCache cap/TTL se hoti hai.

function isTempName(name, isDir) {
  return isDir ? TEMP_DIR_RE.test(name) : TEMP_FILE_RE.test(name);
}

/**
 * Purani intermediate temp files/dirs saaf karo (crash hue job ke
 * bache hue frame folder, music/voice temp). maxAgeMs se nayi cheez
 * nahi chhuti — chal raha job safe hai.
 */
async function cleanupTemp(dir, { maxAgeMs = 2 * 3600 * 1000,
  now = Date.now(), prefix = null } = {}) {
  const out = { scanned: 0, removed: 0, bytesFreed: 0, kept: 0 };
  let names = [];
  try { names = await fs.promises.readdir(dir); }
  catch { return out; }
  for (const name of names) {
    const full = path.join(dir, name);
    const stat = await fs.promises.stat(full).catch(() => null);
    if (!stat) continue;
    out.scanned++;
    if (!isTempName(name, stat.isDirectory())) { out.kept++; continue; }
    // prefix diya ho toh sirf usi job ki temp cheezein (dusre chal
    // rahe kaam ki voice/music/frame kabhi nahi udengi).
    if (prefix && !name.includes(prefix)) { out.kept++; continue; }
    if (now - stat.mtimeMs < maxAgeMs) { out.kept++; continue; }
    try {
      if (stat.isDirectory()) {
        // Dir ke andar ka size gin kar hatao (report ke liye).
        let size = 0;
        const walk = async (d) => {
          for (const n of await fs.promises.readdir(d).catch(() => [])) {
            const s = await fs.promises.stat(path.join(d, n)).catch(() => null);
            if (!s) continue;
            if (s.isDirectory()) await walk(path.join(d, n));
            else size += s.size;
          }
        };
        await walk(full);
        await fs.promises.rm(full, { recursive: true, force: true });
        out.bytesFreed += size;
      } else {
        await fs.promises.unlink(full);
        out.bytesFreed += stat.size;
      }
      out.removed++;
    } catch { out.kept++; }
  }
  return out;
}

module.exports = {
  LIMIT_MB, SMALL_SERVER, beginRender, endRender, isRenderActive,
  MAKER_MAX_RSS_RATIO, VOICE_MAX_RSS_RATIO, WARN_RATIO,
  HIGH_RATIO, memoryStatus, tryGc, pruneMap,
  hashFile, hashFileRange, fileBlob, fileRangeBlob, downloadToFile,
  cleanupTemp, isTempName,
};
