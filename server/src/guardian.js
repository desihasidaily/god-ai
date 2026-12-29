'use strict';
/**
 * GUARDIAN Assistant — GOD AI ke andar ka khud-problem-solve karne wala
 * assistant (Normal par 4th, Premium par 6th; sabke liye chalta hai).
 *
 * Har 15 minute (aur server wake hone par) ye khud check karta hai:
 *  1) STUCK job  — bahut der se "running" atka hai toh wapas queue me.
 *  2) FAILED job — error samajh kar classify karta hai. Network/timeout/
 *     5xx jaisi temporary problem ho toh khud dobara try (max 2 baar).
 *     Permanent problem (account connect nahi, file nahi, owner approval)
 *     par bewajah retry nahi — saaf bata deta hai kisko kya karna hai.
 *  3) PROBLEM REPORT — user ki report par khud action: agar problem sach
 *     me solve ho chuki hai (account connect + activate ho gaya, ya report
 *     ke baad video/upload success ho gaya) toh report khud resolved +
 *     reply. Nahi toh "working" + category ke hisab se sahi next step.
 *     Fake resolved kabhi nahi — saboot (evidence) chahiye.
 *  4) MISSED video — kisi activated user ka aaj ka post / kal ka premake
 *     miss ho gaya ho (server soya tha) toh khud job bana kar queue me
 *     dal deta hai. Duplicate kabhi nahi (pehle existing job check).
 *  5) PAGE UPDATE — website ke liye roz ka live update khud banata hai
 *     (aaj ka trend topic, system status, roz badalne wali tip/feature
 *     note). Page server se ye padh kar khud update ho jata hai —
 *     bina redeploy, bina owner ke kuch kiye.
 *
 * Honest limit: Guardian server ke andar ki problems khud solve karta
 * hai. Code/page ka design badalna, paisa/deal approve karna, secret
 * dalna — ye owner ka kaam hai; Guardian wahan sirf saaf report deta
 * hai, khud nahi karta.
 */
const store = require('./store');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const storage = require('./storage');
const { config } = require('./config');

const STUCK_MS = 45 * 60 * 1000;      // render premium ~140s; 45min = sach me atka
const MAX_GUARDIAN_RETRIES = 2;
const MIN_RUN_GAP_MS = 10 * 60 * 1000;

let lastRun = null; // { at, issues, actions, queued }
let running = false;

/** Error ko samjho: temporary (khud retry) ya permanent (insaan chahiye). */
function classifyError(message) {
  const m = String(message || '').toLowerCase();
  const permanent = [
    [/no_connected_account|oauth_connect_first/, 'account_connect',
      'User ko YouTube/Instagram/Facebook connect karna hai'],
    [/needs_uploaded_file|needs_video_file/, 'file_needed',
      'User ko file/video upload karna hai'],
    [/owner_approval|support_email_needs/, 'owner_approval',
      'Owner ki approval chahiye'],
    [/email_required|valid_email|invalid_/, 'bad_input',
      'Sahi email/detail chahiye'],
    [/not_configured|admin_not_configured|cron_not_configured|encryption_not_configured/,
      'server_setup', 'Server par setting/secret owner ko dalna hai'],
    [/unauthorized|invalid_grant|token.*(expired|revoked)|401|403/,
      'auth', 'Account dobara connect karna pad sakta hai'],
  ];
  for (const [re, kind, fix] of permanent) {
    if (re.test(m)) return { kind, retryable: false, fix };
  }
  const retryable = [
    [/timeout|timed out|econnreset|econnrefused|enotfound|network|fetch failed|socket/,
      'network', 'Network problem — khud dobara try'],
    [/429|rate.?limit|quota|too many/, 'rate_limit', 'Limit lagi — thodi der baad khud try'],
    [/50[0-9]|502|503|504|server_error|internal/, 'platform_5xx', 'Platform/server error — khud dobara try'],
    [/ffmpeg|render|voice|tts|music|stock|download/, 'render', 'Render/voice/music fail — khud dobara try'],
  ];
  for (const [re, kind, fix] of retryable) {
    if (re.test(m)) return { kind, retryable: true, fix };
  }
  return { kind: 'unknown', retryable: true, fix: 'Samajh nahi aaya — ek baar khud dobara try' };
}

const jobEmail = (j) => String((j.payload || {}).email || '').toLowerCase();
const isRealJob = (j) => !(j.payload && ['god_user', 'problem_report', 'payment'].includes(j.payload.kind));

/** Pure diagnosis (testable): kya-kya problem hai, bina kuch badle. */
function diagnose({ jobs = [], reports = [], users = [], now = Date.now() } = {}) {
  const issues = [];
  for (const j of jobs.filter(isRealJob)) {
    const updated = Date.parse(j.updatedAt || j.createdAt || 0) || 0;
    if (j.status === 'running' && now - updated > STUCK_MS) {
      issues.push({ kind: 'stuck_job', jobId: j.id, type: j.type,
        email: jobEmail(j) || null, action: 'requeue',
        detail: `${j.type} job ${Math.round((now - updated) / 60000)} minute se atka hai` });
    } else if (j.status === 'failed' && j.type !== 'problem_solver') {
      const c = classifyError(j.error);
      const retries = Number((j.payload || {}).guardianRetries || 0);
      issues.push({ kind: 'failed_job', jobId: j.id, type: j.type,
        email: jobEmail(j) || null, errorKind: c.kind, fix: c.fix,
        action: c.retryable && retries < MAX_GUARDIAN_RETRIES ? 'retry' : 'report_only',
        detail: String(j.error || 'failed').slice(0, 200) });
    }
  }
  for (const r of reports) {
    if (r.reportStatus === 'resolved') continue;
    const ageMin = Math.round((now - (Date.parse(r.createdAt) || now)) / 60000);
    issues.push({ kind: 'open_report', reportId: r.id, category: r.category,
      email: r.email || null, action: 'handle_report',
      detail: `Report ${ageMin} minute se open hai (${r.category})` });
  }
  for (const u of users) {
    if (u.activated && u.connections &&
        !u.connections.youtube && !u.connections.instagram && !u.connections.facebook) {
      issues.push({ kind: 'activated_no_account', email: u.email,
        action: 'report_only',
        detail: 'Activated hai lekin koi account connect nahi — video nahi jayega' });
    }
  }
  return issues;
}

const REPORT_NEXT_STEP = {
  connect: '🛠️ Guardian Assistant checked: your account connection does not look complete yet. Use the YouTube connect link below to log in + Allow, then press ACTIVATE GOD. As soon as it connects, I will verify it myself and mark this report solved.',
  login: '🛠️ Guardian Assistant checked: login/connect does not look complete yet. Log in + Allow again using the connect link, then press ACTIVATE GOD. As soon as it is done, I will verify it myself and mark it solved.',
  video: '🛠️ Guardian Assistant checked and put the video system on retry. When the video is made, the update will appear here.',
  upload: '🛠️ Guardian Assistant checked: the upload is on retry. When the upload finishes, the update will appear here.',
  voice: '🛠️ Guardian Assistant checked: a video without voice will not be posted — it is being made again with voice.',
  payment: '🛠️ Guardian Assistant checked. Only the owner approves payment money/deals, so this report has been sent to the owner — the update will appear here.',
  other: '🛠️ Guardian Assistant checked and started working. Solved or taking time, the update will appear on this link.',
};

/**
 * Ek report par khud action. Resolved sirf saboot par:
 * - connect/login: user activated + kam se kam ek account connected
 * - video/upload/voice: report ke BAAD us user ka job success (upload ok
 *   ya voice wala video bana)
 * Saboot na ho toh working + sahi next step (admin reply overwrite nahi).
 */
async function handleReport(report, deps = {}) {
  const db = deps.store || store;
  if (!report || report.reportStatus === 'resolved') {
    return { reportId: report && report.id, action: 'already_resolved' };
  }
  const email = String(report.email || '').toLowerCase();
  let evidence = null;
  if (email && ['connect', 'login'].includes(report.category)) {
    const user = await db.getUser(email).catch(() => null);
    const accounts = await db.listAccounts(email).catch(() => []);
    const connected = accounts.some((a) => a.status === 'connected' &&
      ['youtube', 'instagram', 'facebook'].includes(a.provider));
    if ((user && user.activated && user.connections &&
        (user.connections.youtube || user.connections.instagram || user.connections.facebook)) ||
        connected) {
      evidence = 'account connected + activated, verified';
    }
  } else if (email && ['video', 'upload', 'voice'].includes(report.category)) {
    const since = Date.parse(report.createdAt) || 0;
    const jobs = deps.jobs || await db.listJobs({ limit: 200 }).catch(() => []);
    const ok = jobs.filter(isRealJob).find((j) => j.status === 'done' &&
      jobEmail(j) === email &&
      (Date.parse(j.updatedAt || j.createdAt) || 0) >= since &&
      (((j.result || {}).uploads || []).some((u) => u.ok) ||
       ((j.result || {}).video && (j.result.video.voiceSource || '') !== 'none' &&
        j.result.video.voiceSource)));
    if (ok) evidence = `${ok.type} succeeded after the report`;
  }
  if (evidence) {
    await db.updateProblemReport(report.id, 'resolved',
      '✅ Guardian Assistant checked and solved it automatically — ' + evidence +
      '. Please try again. If the problem comes back, send a new report.');
    return { reportId: report.id, action: 'resolved', evidence };
  }
  // Admin/owner ne khud reply diya ho toh use overwrite mat karo.
  const alreadyGuardian = String(report.reply || '').includes('Guardian Assistant');
  if (report.reportStatus === 'open' && !alreadyGuardian) {
    await db.updateProblemReport(report.id, 'working',
      REPORT_NEXT_STEP[report.category] || REPORT_NEXT_STEP.other);
    return { reportId: report.id, action: 'working_reply' };
  }
  return { reportId: report.id, action: 'waiting', category: report.category };
}

/* ---- Page ka roz ka live update (page khud update hota rahe) ---- */
const DAILY_TIPS = [
  'Tip: Put the hook in the first 2 seconds — that is where people stop.',
  'Tip: One video, one point. Too many points = fewer views.',
  'Tip: Write the words in your title that people search for.',
  'Tip: Reply to comments quickly — the channel looks active.',
  'Tip: Post at the same time every day; the audience gets used to it.',
  'Tip: Keep only 3-4 big words on the thumbnail.',
  'Tip: Ask one question at the end of the video — comments grow.',
];
const FEATURE_NOTES = [
  'Guardian Assistant now checks problems and fixes them itself.',
  'The trend system chooses the topic itself every day — from season, festivals and views.',
  'Emotional stories now get full code animation — character expressions, weather and scene change with the story. Pro gets the richer version.',
  'No watermark on any video — not even on Free.',
  'Planner, Maker and Distributor work together — videos are made faster.',
  'On Premium, Sound + Quality assistants check top sound and quality.',
  'Tomorrow\'s video is ready today (premake) — no waiting at post time.',
];
function istDateStr(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata',
    year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
/** Roz badalne wala page update — deterministic, bina redeploy ke. */
function pageUpdate({ now = new Date(), trendPick = null, systemOk = true,
  openIssues = 0 } = {}) {
  const date = istDateStr(now);
  const day = Math.floor(Date.parse(`${date}T12:00:00Z`) / 86400000);
  return {
    date,
    updatedBy: 'guardian',
    headline: systemOk
      ? '🟢 GOD AI is running — all assistants are at work'
      : '🟡 GOD AI is waking up — everything will run in a little while',
    trendTopic: trendPick ? (trendPick.label || trendPick.topicKey || null) : null,
    trendReason: trendPick && trendPick.reasons ? trendPick.reasons[0] || null : null,
    tip: DAILY_TIPS[day % DAILY_TIPS.length],
    featureNote: FEATURE_NOTES[day % FEATURE_NOTES.length],
    assistants: { normal: 4, premium: 6,
      names: ['Planner', 'Maker', 'Distributor', 'Guardian',
        'Sound (Premium)', 'Quality (Premium)'] },
    openIssues,
    note: 'Guardian Assistant changes this update itself every day — refresh the page to see the new one.',
  };
}

/**
 * Poora guardian round: diagnose -> safe auto-fix -> report.
 * deps.enqueue(jobId, type) queue me dalta hai (circular import se bachne
 * ke liye bahar se aata hai). Throttle: 10 minute se jaldi dobara nahi,
 * force=true par turant.
 */
async function runGuardian(deps = {}) {
  const nowMs = deps.now || Date.now();
  if (running) return { skipped: 'already_running', lastRun };
  if (!deps.force && lastRun && nowMs - lastRun.atMs < MIN_RUN_GAP_MS) {
    return { skipped: 'throttled', lastRun };
  }
  running = true;
  const db = deps.store || store;
  const enqueue = deps.enqueue || (() => {});
  const actions = [];
  const queued = [];
  try {
    const [runningJobs, failedJobs, recentJobs, reports, users] = await Promise.all([
      db.listJobs({ status: 'running', limit: 50 }).catch(() => []),
      db.listJobs({ status: 'failed', limit: 50 }).catch(() => []),
      db.listJobs({ limit: 60 }).catch(() => []),
      db.listProblemReports(100).catch(() => []),
      db.listUsers(200).catch(() => []),
    ]);
    const jobs = [...new Map([...runningJobs, ...failedJobs, ...recentJobs].map((j) => [j.id, j])).values()];
    const issues = diagnose({ jobs, reports, users, now: nowMs });
    const byId = new Map(jobs.map((j) => [j.id, j]));

    for (const issue of issues) {
      try {
        if (issue.action === 'requeue' || issue.action === 'retry') {
          const job = byId.get(issue.jobId);
          if (!job) continue;
          const retries = Number((job.payload || {}).guardianRetries || 0) + 1;
          await db.updateJob(job.id, { status: 'queued', attempts: 0,
            error: null,
            payload: { ...(job.payload || {}), guardianRetries: retries,
              guardianFix: issue.action === 'requeue' ? 'stuck_requeue' : issue.errorKind } });
          enqueue(job.id, job.type);
          queued.push({ jobId: job.id, type: job.type });
          actions.push({ ...issue, done: issue.action === 'requeue'
            ? 'atka job wapas queue me dala' : 'failed job khud dobara try par lagaya' });
        } else if (issue.action === 'handle_report') {
          const report = reports.find((r) => r.id === issue.reportId);
          const r = await handleReport(report, { store: db, jobs });
          actions.push({ ...issue, done: r.action, evidence: r.evidence || null });
        } else {
          actions.push({ ...issue, done: 'report_only' });
        }
      } catch (err) {
        actions.push({ ...issue, done: 'fix_failed',
          error: String(err && err.message || err).slice(0, 200) });
      }
    }

    // Missed video backup: scheduler miss kar gaya ho toh Guardian
    // khud job banata hai (duplicate check ke saath).
    if (deps.checkMissed !== false && deps.scheduler) {
      const sched = deps.scheduler;
      for (const user of users.filter((u) => u.activated)) {
        try {
          const schedule = await db.getSchedule(user.email).catch(() => null);
          if (!schedule || schedule.active === false) continue;
          const { date } = sched.istParts(new Date(nowMs), schedule.timezone || 'Asia/Kolkata');
          const wanted = [];
          if (sched.isDue(schedule, new Date(nowMs))) {
            wanted.push({ type: 'daily_autopilot', date });
          }
          const target = sched.premakeTarget(schedule, new Date(nowMs));
          if (target) wanted.push({ type: 'premake_video', date: target });
          for (const w of wanted) {
            const exists = jobs.filter(isRealJob).some((j) => j.type === w.type &&
              ['queued', 'running', 'done'].includes(j.status) &&
              jobEmail(j) === String(user.email).toLowerCase() &&
              ((j.payload || {}).date === w.date));
            if (exists) continue;
            const job = await db.createJob({ type: w.type,
              payload: { email: String(user.email).toLowerCase(), date: w.date,
                schedule, plannedBy: 'guardian',
                planReason: 'Guardian: miss hua video khud queue me dala' } });
            if (w.type === 'premake_video') {
              await db.saveSchedule(user.email, { premadeFor: w.date });
            } else {
              await db.saveSchedule(user.email, { lastRunDate: w.date });
            }
            enqueue(job.id, job.type);
            queued.push({ jobId: job.id, type: job.type });
            actions.push({ kind: 'missed_video', email: user.email,
              type: w.type, date: w.date, done: 'miss hua job khud banaya' });
          }
        } catch { /* ek user fail ho toh baki chalte rahen */ }
      }
    }

    // COPY-FIRST MEDIA SWEEP: 36h se purani server media pehle private
    // Telegram channel me copy+verify, fir hi server se delete.
    // Transfer fail = file wahi rehti hai. User data kabhi nahi chhuta.
    if (deps.enableTransferSweep) {
      try {
        const dir = config.mediaDir || path.join(os.tmpdir(), 'god-ai-media');
        if (fs.existsSync(dir)) {
          const sweep = await storage.transferDirectory(dir,
            { olderThanMs: 36 * 3600 * 1000, maxFiles: 10,
              caption: 'GOD AI guardian media transfer (copy-first)' },
            deps.storageDeps || {});
          if (sweep.transferred || sweep.failed) {
            actions.push({ kind: 'telegram_transfer_sweep',
              done: sweep.failed ? 'report_only' : 'media_telegram_transfer',
              detail: `${sweep.transferred} file Telegram copy+verify ke baad server se delete, ` +
                `${sweep.bytesFreed} bytes free; ${sweep.failed} fail — woh files server par safe rakhi hain` });
          }
        }
      } catch { /* sweep fail ho toh bhi guardian round chalta rahe */ }
    }

    lastRun = { at: new Date(nowMs).toISOString(), atMs: nowMs,
      issues: issues.length,
      fixed: actions.filter((a) => !['report_only', 'waiting', 'fix_failed'].includes(a.done)).length,
      actions, queued };
    return { ok: true, ...lastRun };
  } finally {
    running = false;
  }
}

function guardianStatus() {
  return { id: 'guardian', name: 'Guardian Assistant', emoji: '🛡️',
    role: 'Problem khud check karke solve karta hai, page roz update karta hai',
    lastRunAt: lastRun ? lastRun.at : null,
    lastIssues: lastRun ? lastRun.issues : null,
    lastFixed: lastRun ? lastRun.fixed : null,
    checkEveryMinutes: 15 };
}

module.exports = { classifyError, diagnose, handleReport, pageUpdate,
  runGuardian, guardianStatus, REPORT_NEXT_STEP, _reset: () => { lastRun = null; } };
