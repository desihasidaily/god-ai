'use strict';
/**
 * OAuth placeholders: YouTube + Gmail (Google), Facebook Pages + Instagram (Meta).
 *
 * Flow once provider apps exist:
 *   GET /api/oauth/:provider/start     -> redirect to official consent screen
 *   GET /api/oauth/:provider/callback  -> exchange code, store tokens ENCRYPTED
 *
 * Until GOOGLE_CLIENT_ID/SECRET or META_APP_ID/SECRET are set, /start
 * returns 501 with setup steps instead of redirecting anywhere.
 * Passwords/PINs/OTPs are NEVER collected here — only official consent.
 * Token exchange/storage is intentionally not faked: it needs the
 * connected_accounts table + an encryption key (see README "Next steps").
 */
const { randomBytes } = require('node:crypto');
const { config } = require('./config');

const PROVIDERS = {
  youtube: {
    label: 'YouTube (Google)',
    configured: () => Boolean(config.oauth.googleClientId && config.oauth.googleClientSecret),
    authUrl(state) {
      const p = new URLSearchParams({
        client_id: config.oauth.googleClientId,
        redirect_uri: `${config.publicBaseUrl}/api/oauth/youtube/callback`,
        response_type: 'code', access_type: 'offline', prompt: 'consent', state,
        scope: [
          'https://www.googleapis.com/auth/youtube.upload',
          'https://www.googleapis.com/auth/youtube.force-ssl', // comments
          'https://www.googleapis.com/auth/youtube.readonly',
        ].join(' '),
      });
      return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
    },
    setup: 'Google Cloud Console: create project, enable YouTube Data API v3, create OAuth Web client, add redirect URI <PUBLIC_BASE_URL>/api/oauth/youtube/callback, set GOOGLE_CLIENT_ID/SECRET. Upload scope needs Google app verification for public users.',
  },
  gmail: {
    label: 'Gmail (Google) — support mail',
    configured: () => Boolean(config.oauth.googleClientId && config.oauth.googleClientSecret),
    authUrl(state) {
      const p = new URLSearchParams({
        client_id: config.oauth.googleClientId,
        redirect_uri: `${config.publicBaseUrl}/api/oauth/gmail/callback`,
        response_type: 'code', access_type: 'offline', prompt: 'consent', state,
        // Start read/compose only. gmail.send is a restricted scope and
        // needs Google verification + owner-approval rules before use.
        scope: [
          'https://www.googleapis.com/auth/gmail.readonly',
          'https://www.googleapis.com/auth/gmail.compose',
        ].join(' '),
      });
      return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
    },
    setup: 'Same Google OAuth client as YouTube; enable Gmail API; add redirect URI <PUBLIC_BASE_URL>/api/oauth/gmail/callback. Sending mail on behalf of users needs restricted-scope verification — draft-only until then.',
  },
  facebook: {
    label: 'Facebook Profile + Pages (Meta)',
    configured: () => Boolean(config.oauth.metaAppId && config.oauth.metaAppSecret),
    authUrl(state) {
      const p = new URLSearchParams({
        client_id: config.oauth.metaAppId,
        redirect_uri: `${config.publicBaseUrl}/api/oauth/facebook/callback`,
        response_type: 'code', state,
        scope: 'pages_show_list,pages_manage_posts,pages_read_engagement,pages_manage_engagement,pages_messaging',
      });
      return `https://www.facebook.com/v21.0/dialog/oauth?${p}`;
    },
    setup: 'developers.facebook.com: create app, add Facebook Login, add redirect URI <PUBLIC_BASE_URL>/api/oauth/facebook/callback, set META_APP_ID/SECRET. Page permissions need Meta App Review for public users; only Pages the user admins can be selected.',
  },
  instagram: {
    label: 'Instagram (Meta)',
    configured: () => Boolean(config.oauth.metaAppId && config.oauth.metaAppSecret),
    authUrl(state) {
      const p = new URLSearchParams({
        client_id: config.oauth.metaAppId,
        redirect_uri: `${config.publicBaseUrl}/api/oauth/instagram/callback`,
        response_type: 'code', state,
        scope: 'instagram_basic,instagram_content_publish,instagram_manage_comments,instagram_manage_messages,pages_show_list',
      });
      return `https://www.facebook.com/v21.0/dialog/oauth?${p}`;
    },
    setup: 'Same Meta app as Facebook; Instagram account must be Creator/Business and linked to a Facebook Page. Publishing/comment permissions need Meta App Review.',
  },
};

// Short-lived state store (CSRF). Move to Supabase/Redis if multi-instance.
const states = new Map();

function start(provider) {
  const p = PROVIDERS[provider];
  if (!p) return { status: 404, body: { error: 'unknown_provider', providers: Object.keys(PROVIDERS) } };
  if (!p.configured()) {
    return { status: 501, body: { error: 'oauth_not_configured', provider, label: p.label, setup: p.setup } };
  }
  const state = randomBytes(16).toString('hex');
  states.set(state, { provider, at: Date.now() });
  return { status: 302, location: p.authUrl(state) };
}

function callback(provider, query) {
  const p = PROVIDERS[provider];
  if (!p) return { status: 404, body: { error: 'unknown_provider' } };
  const { code, state, error } = query;
  if (error) return { status: 400, body: { error: 'consent_denied', provider } };
  const saved = state && states.get(state);
  if (!saved || saved.provider !== provider || Date.now() - saved.at > 10 * 60 * 1000) {
    return { status: 400, body: { error: 'invalid_or_expired_state', provider } };
  }
  states.delete(state);
  if (!code) return { status: 400, body: { error: 'missing_code', provider } };
  // TODO(next step): POST code to provider token endpoint with client
  // secret, encrypt access/refresh tokens, upsert connected_accounts.
  // Deliberately not faked and the code is never logged or returned.
  return {
    status: 501,
    body: {
      error: 'token_exchange_not_implemented',
      provider,
      message: 'Consent received. Token exchange + encrypted storage is the next backend step (see README). No account was connected yet.',
    },
  };
}

module.exports = { PROVIDERS, start, callback };
