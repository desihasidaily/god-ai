'use strict';
/**
 * Job handlers — PLACEHOLDERS.
 * Each handler records what WOULD happen and what connection is still
 * needed. Nothing here uploads, posts, replies, emails or charges anyone.
 * Replace a handler with a real implementation only after that provider's
 * OAuth app + user consent + token storage are in place (see README).
 */
const { config } = require('./config');

const needs = {
  make_video: 'AI/stock/voice provider keys + render worker',
  edit_video: 'uploaded file storage (Supabase Storage) + render worker',
  analyse_video: 'AI provider key',
  seo: 'AI provider key (template fallback possible)',
  upload_post: 'YouTube/Meta OAuth connected account',
  reply_comments: 'YouTube/Meta OAuth connected account',
  problem_solver: 'AI provider key; support email needs Gmail OAuth + owner approval',
  daily_autopilot: 'connected accounts + scheduler (cron)',
  raw_footage: 'file storage (Supabase Storage) + render worker',
};

const JOB_TYPES = Object.keys(needs);

async function runJob(job) {
  const wait = Math.min(2000, 200 + Math.random() * 500);
  await new Promise((r) => setTimeout(r, wait));
  return {
    placeholder: true,
    type: job.type,
    message: `Job accepted and processed by placeholder handler. Real execution needs: ${needs[job.type] || 'provider setup'}.`,
    supabaseConfigured: config.supabase.configured,
    payloadEcho: job.payload || {},
  };
}

module.exports = { JOB_TYPES, runJob };
