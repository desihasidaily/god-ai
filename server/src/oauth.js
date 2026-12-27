'use strict';
/**
 * Real OAuth: YouTube + Gmail (Google), Facebook Pages + Instagram (Meta).
 *   GET /api/oauth/:provider/start?email=user@mail  -> official consent
 *   GET /api/oauth/:provider/callback               -> exchange code,
 *        encrypt tokens (AES-256-GCM), save connected account(s)
 * Passwords/PINs/OTPs are NEVER collected — official consent only.
 * Blockers until configured (honest 501, nothing faked):
 *   - GOOGLE_CLIENT_ID/SECRET + YouTube Data API v3; public upload scope
 *     needs Google verification (OAuth test users work immediately).
 *   - META_APP_ID/SECRET + Facebook Login; Page/IG publish permissions
 *     need Meta App Review for public users (app-role users work now).
 *   - TOKEN_ENCRYPTION_KEY must be set or tokens are refused.
 */
const { randomBytes } = require('node:crypto');
const memory = require('./memory');
const { config } = require('./config');
const store = require('./store');
const vault = require('./crypto');

let fetchImpl = (...a) => fetch(...a);
function _setFetch(fn) { fetchImpl = fn || ((...a) => fetch(...a)); }

const googleConfigured = () => Boolean(config.oauth.googleClientId && config.oauth.googleClientSecret);
const metaConfigured = () => Boolean(config.oauth.metaAppId && config.oauth.metaAppSecret);

const PROVIDERS = {
  youtube: {
    label: 'YouTube (Google)', configured: googleConfigured,
    scopes: ['https://www.googleapis.com/auth/youtube.upload',
      'https://www.googleapis.com/auth/youtube.force-ssl',
      'https://www.googleapis.com/auth/youtube.readonly'],
    authUrl(state) {
      const p = new URLSearchParams({
        client_id: config.oauth.googleClientId,
        redirect_uri: `${config.publicBaseUrl}/api/oauth/youtube/callback`,
        response_type: 'code', access_type: 'offline', prompt: 'consent', state,
        scope: this.scopes.join(' '),
      });
      return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
    },
    setup: 'Google Cloud Console: project, enable YouTube Data API v3, OAuth Web client, redirect URI <PUBLIC_BASE_URL>/api/oauth/youtube/callback, set GOOGLE_CLIENT_ID/SECRET + TOKEN_ENCRYPTION_KEY on Render. Add users as OAuth test users until Google verification.',
  },
  gmail: {
    label: 'Gmail (Google) — support mail', configured: googleConfigured,
    scopes: ['https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/gmail.compose'],
    authUrl(state) {
      const p = new URLSearchParams({
        client_id: config.oauth.googleClientId,
        redirect_uri: `${config.publicBaseUrl}/api/oauth/gmail/callback`,
        response_type: 'code', access_type: 'offline', prompt: 'consent', state,
        scope: this.scopes.join(' '),
      });
      return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
    },
    setup: 'Same Google OAuth client; enable Gmail API; redirect URI <PUBLIC_BASE_URL>/api/oauth/gmail/callback. Sending needs restricted-scope verification — draft-only until then.',
  },
  facebook: {
    label: 'Facebook Profile + Pages (Meta)', configured: metaConfigured,
    scopes: ['pages_show_list', 'pages_manage_posts', 'pages_read_engagement',
      'pages_manage_engagement', 'pages_messaging', 'public_profile'],
    authUrl(state) {
      const p = new URLSearchParams({
        client_id: config.oauth.metaAppId,
        redirect_uri: `${config.publicBaseUrl}/api/oauth/meta/callback`,
        response_type: 'code', state, scope: this.scopes.join(','),
      });
      return `https://www.facebook.com/v21.0/dialog/oauth?${p}`;
    },
    setup: 'developers.facebook.com: app, Facebook Login, redirect URI <PUBLIC_BASE_URL>/api/oauth/meta/callback (single Meta callback for Facebook+Instagram), set META_APP_ID/SECRET + TOKEN_ENCRYPTION_KEY. Page publish permissions need Meta App Review for public users.',
  },
  instagram: {
    label: 'Instagram (Meta)', configured: metaConfigured,
    scopes: ['instagram_basic', 'instagram_content_publish', 'instagram_manage_comments',
      'instagram_manage_messages', 'pages_show_list', 'pages_read_engagement'],
    authUrl(state) {
      const p = new URLSearchParams({
        client_id: config.oauth.metaAppId,
        redirect_uri: `${config.publicBaseUrl}/api/oauth/meta/callback`,
        response_type: 'code', state, scope: this.scopes.join(','),
      });
      return `https://www.facebook.com/v21.0/dialog/oauth?${p}`;
    },
    setup: 'Same Meta app; Instagram must be Creator/Business linked to a Facebook Page. Publish/comment permissions need Meta App Review.',
  },
  // One Meta consent connects BOTH Facebook Page(s) and linked Instagram.
  // This is the route users were given (/api/oauth/meta/start) and the
  // callback registered in the Meta app (/api/oauth/meta/callback).
  meta: {
    label: 'Facebook + Instagram (Meta)', configured: metaConfigured,
    scopes: ['pages_show_list', 'pages_manage_posts', 'pages_read_engagement',
      'pages_manage_engagement', 'pages_messaging', 'public_profile',
      'instagram_basic', 'instagram_content_publish', 'instagram_manage_comments',
      'instagram_manage_messages'],
    authUrl(state) {
      const p = new URLSearchParams({
        client_id: config.oauth.metaAppId,
        redirect_uri: `${config.publicBaseUrl}/api/oauth/meta/callback`,
        response_type: 'code', state, scope: this.scopes.join(','),
      });
      return `https://www.facebook.com/v21.0/dialog/oauth?${p}`;
    },
    setup: 'developers.facebook.com: app, Facebook Login, redirect URI <PUBLIC_BASE_URL>/api/oauth/meta/callback, set META_APP_ID/SECRET + TOKEN_ENCRYPTION_KEY. Instagram must be Creator/Business linked to a Facebook Page. Publish permissions need Meta App Review for public users.',
  },
};

const states = new Map();

function start(provider, email) {
  const p = PROVIDERS[provider];
  if (!p) return { status: 404, body: { error: 'unknown_provider', providers: Object.keys(PROVIDERS) } };
  if (!p.configured()) {
    return { status: 501, body: { error: 'oauth_not_configured', provider, label: p.label, setup: p.setup } };
  }
  if (!vault.configured()) {
    return { status: 501, body: { error: 'token_encryption_not_configured', provider,
      setup: 'Set TOKEN_ENCRYPTION_KEY in Render Environment (32-byte base64), then reconnect. Tokens are never stored unencrypted.' } };
  }
  const em = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) {
    return { status: 400, body: { error: 'email_required',
      message: 'Connect link me ?email=apka@email likho, taaki account sahi user se jude.' } };
  }
  const state = randomBytes(16).toString('hex');
  states.set(state, { provider, email: em, at: Date.now() });
  // Cap+TTL: aadhe chhode connect try RAM me hamesha nahi rahenge.
  memory.pruneMap(states, { max: 1000, ttlMs: 10 * 60 * 1000,
    timeOf: (v) => v && v.at });
  return { status: 302, location: p.authUrl(state) };
}

async function jsonOrThrow(res, what) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data.error_description || data.error?.message || data.error || res.status;
    throw new Error(`${what}_failed: ${String(msg).slice(0, 200)}`);
  }
  return data;
}

async function connectGoogle(provider, email, code) {
  const tok = await jsonOrThrow(await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code, client_id: config.oauth.googleClientId,
      client_secret: config.oauth.googleClientSecret,
      redirect_uri: `${config.publicBaseUrl}/api/oauth/${provider}/callback`,
      grant_type: 'authorization_code',
    }),
  }), 'google_token_exchange');
  let accountId = ''; let displayName = null; let meta = {};
  if (provider === 'youtube') {
    const data = await jsonOrThrow(await fetchImpl(
      'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
      { headers: { Authorization: `Bearer ${tok.access_token}` } }), 'youtube_channel_lookup');
    const ch = data.items && data.items[0];
    if (!ch) throw new Error('no_youtube_channel_found_for_this_google_account');
    accountId = ch.id; displayName = ch.snippet?.title || null;
    meta = { channelTitle: displayName };
  } else {
    const data = await jsonOrThrow(await fetchImpl(
      'https://gmail.googleapis.com/gmail/v1/users/me/profile',
      { headers: { Authorization: `Bearer ${tok.access_token}` } }), 'gmail_profile_lookup');
    accountId = data.emailAddress || ''; displayName = data.emailAddress || null;
  }
  return [await store.saveAccount({
    email, provider, accountId, displayName, scopes: PROVIDERS[provider].scopes,
    accessTokenEncrypted: vault.encrypt(tok.access_token),
    refreshTokenEncrypted: tok.refresh_token ? vault.encrypt(tok.refresh_token) : null,
    tokenExpiresAt: tok.expires_in ? new Date(Date.now() + tok.expires_in * 1000).toISOString() : null,
    meta, status: 'connected',
  })];
}

async function metaGet(path, token) {
  const sep = path.includes('?') ? '&' : '?';
  return jsonOrThrow(await fetchImpl(
    `https://graph.facebook.com/v21.0/${path}${sep}access_token=${encodeURIComponent(token)}`), 'meta_graph');
}

async function connectMeta(provider, email, code) {
  const short = await jsonOrThrow(await fetchImpl(
    'https://graph.facebook.com/v21.0/oauth/access_token?' + new URLSearchParams({
      client_id: config.oauth.metaAppId, client_secret: config.oauth.metaAppSecret,
      redirect_uri: `${config.publicBaseUrl}/api/oauth/meta/callback`, code,
    })), 'meta_token_exchange');
  const long = await jsonOrThrow(await fetchImpl(
    'https://graph.facebook.com/v21.0/oauth/access_token?' + new URLSearchParams({
      grant_type: 'fb_exchange_token', client_id: config.oauth.metaAppId,
      client_secret: config.oauth.metaAppSecret, fb_exchange_token: short.access_token,
    })), 'meta_long_lived_exchange');
  const userToken = long.access_token;
  const expiresAt = long.expires_in ? new Date(Date.now() + long.expires_in * 1000).toISOString() : null;
  const pages = await metaGet(
    'me/accounts?fields=id,name,access_token,instagram_business_account{id,username}&limit=50', userToken);
  const list = pages.data || [];
  if (!list.length) throw new Error('no_facebook_page_found_admin_a_page_first');
  const saved = [];
  for (const page of list) {
    if (provider === 'facebook' || provider === 'meta') {
      saved.push(await store.saveAccount({
        email, provider: 'facebook', accountId: page.id, displayName: page.name,
        scopes: PROVIDERS.facebook.scopes,
        accessTokenEncrypted: vault.encrypt(page.access_token),
        refreshTokenEncrypted: vault.encrypt(userToken),
        tokenExpiresAt: expiresAt, meta: { pageName: page.name }, status: 'connected',
      }));
    }
    if ((provider === 'instagram' || provider === 'meta') && page.instagram_business_account?.id) {
      saved.push(await store.saveAccount({
        email, provider: 'instagram', accountId: page.instagram_business_account.id,
        displayName: page.instagram_business_account.username || page.name,
        scopes: PROVIDERS.instagram.scopes,
        accessTokenEncrypted: vault.encrypt(page.access_token),
        refreshTokenEncrypted: vault.encrypt(userToken),
        tokenExpiresAt: expiresAt,
        meta: { pageId: page.id, pageName: page.name,
          igUsername: page.instagram_business_account.username || null },
        status: 'connected',
      }));
    }
  }
  if (!saved.length) {
    throw new Error(provider === 'instagram'
      ? 'no_instagram_business_account_linked_to_your_page'
      : 'no_facebook_page_found_admin_a_page_first');
  }
  return saved;
}

async function callback(provider, query) {
  const p = PROVIDERS[provider];
  if (!p) return { status: 404, body: { error: 'unknown_provider' } };
  const { code, state, error } = query;
  if (error) return { status: 400, body: { error: 'consent_denied', provider } };
  const savedState = state && states.get(state);
  const metaFamily = ['facebook', 'instagram', 'meta'];
  const providerMatches = savedState && (savedState.provider === provider ||
    (metaFamily.includes(savedState.provider) && metaFamily.includes(provider)));
  if (!savedState || !providerMatches || Date.now() - savedState.at > 10 * 60 * 1000) {
    return { status: 400, body: { error: 'invalid_or_expired_state', provider } };
  }
  states.delete(state);
  if (!code) return { status: 400, body: { error: 'missing_code', provider } };
  try {
    const accounts = (provider === 'youtube' || provider === 'gmail')
      ? await connectGoogle(provider, savedState.email, code)
      : await connectMeta(savedState.provider, savedState.email, code);
    const user = await store.getUser(savedState.email).catch(() => null);
    if (user) {
      const conn = { ...(user.connections || {}) };
      for (const a of accounts) conn[a.provider] = true;
      if (provider !== 'meta') conn[provider] = true;
      await store.upsertUser({ email: savedState.email, connections: conn });
    }
    return { status: 200, html: successPage(p.label, accounts) };
  } catch (err) {
    return { status: 502, body: { error: 'connect_failed', provider,
      message: String(err.message || err).slice(0, 300) } };
  }
}

function successPage(label, accounts) {
  const names = accounts.map((a) => a.displayName || a.accountId).join(', ');
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<body style="font-family:system-ui;background:#0b0b12;color:#fff;text-align:center;padding:48px 20px">` +
    `<h1>✅ ${label} connected</h1><p>${names}</p>` +
    `<p>Ab GOD AI website par wapas jao aur ACTIVATE GOD dabao.</p>` +
    `<p><a style="color:#ffd76a" href="${config.siteUrl}">GOD AI kholo</a></p></body>`;
}

async function accessTokenFor(account) {
  const expiresSoon = account.tokenExpiresAt &&
    new Date(account.tokenExpiresAt).getTime() < Date.now() + 5 * 60 * 1000;
  if (!expiresSoon && account.accessTokenEncrypted) return vault.decrypt(account.accessTokenEncrypted);
  if (account.provider === 'youtube' || account.provider === 'gmail') {
    if (!account.refreshTokenEncrypted) throw new Error('google_refresh_token_missing_reconnect');
    const tok = await jsonOrThrow(await fetchImpl('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: config.oauth.googleClientId,
        client_secret: config.oauth.googleClientSecret,
        refresh_token: vault.decrypt(account.refreshTokenEncrypted),
        grant_type: 'refresh_token',
      }),
    }), 'google_token_refresh');
    await store.saveAccount({ ...account,
      accessTokenEncrypted: vault.encrypt(tok.access_token),
      tokenExpiresAt: tok.expires_in ? new Date(Date.now() + tok.expires_in * 1000).toISOString() : null });
    return tok.access_token;
  }
  if (account.refreshTokenEncrypted) {
    const long = await jsonOrThrow(await fetchImpl(
      'https://graph.facebook.com/v21.0/oauth/access_token?' + new URLSearchParams({
        grant_type: 'fb_exchange_token', client_id: config.oauth.metaAppId,
        client_secret: config.oauth.metaAppSecret,
        fb_exchange_token: vault.decrypt(account.refreshTokenEncrypted),
      })), 'meta_token_refresh');
    const pageId = account.provider === 'facebook' ? account.accountId : account.meta?.pageId;
    const pages = await metaGet('me/accounts?fields=id,access_token&limit=50', long.access_token);
    const page = (pages.data || []).find((x) => x.id === pageId);
    if (!page) throw new Error('meta_page_no_longer_admin_reconnect');
    await store.saveAccount({ ...account,
      accessTokenEncrypted: vault.encrypt(page.access_token),
      refreshTokenEncrypted: vault.encrypt(long.access_token),
      tokenExpiresAt: long.expires_in ? new Date(Date.now() + long.expires_in * 1000).toISOString() : null });
    return page.access_token;
  }
  if (account.accessTokenEncrypted) return vault.decrypt(account.accessTokenEncrypted);
  throw new Error('no_token_stored_reconnect');
}

/** Meta USER token (refreshTokenEncrypted me rakha hai) — Instagram
 * Hashtag Search ko Page token nahi, user token chahiye. Token kabhi
 * return ke alawa log/store-plain nahi hota. */
async function metaUserTokenFor(account) {
  if (!account || !['instagram', 'facebook'].includes(account.provider)) {
    throw new Error('meta_account_required');
  }
  const expiresSoon = account.tokenExpiresAt &&
    new Date(account.tokenExpiresAt).getTime() < Date.now() + 5 * 60 * 1000;
  if (!expiresSoon && account.refreshTokenEncrypted) {
    return vault.decrypt(account.refreshTokenEncrypted);
  }
  if (!account.refreshTokenEncrypted) throw new Error('meta_user_token_missing_reconnect');
  const long = await jsonOrThrow(await fetchImpl(
    'https://graph.facebook.com/v21.0/oauth/access_token?' + new URLSearchParams({
      grant_type: 'fb_exchange_token', client_id: config.oauth.metaAppId,
      client_secret: config.oauth.metaAppSecret,
      fb_exchange_token: vault.decrypt(account.refreshTokenEncrypted),
    })), 'meta_user_token_refresh');
  await store.saveAccount({ ...account,
    refreshTokenEncrypted: vault.encrypt(long.access_token),
    tokenExpiresAt: long.expires_in
      ? new Date(Date.now() + long.expires_in * 1000).toISOString() : null });
  return long.access_token;
}

module.exports = { PROVIDERS, start, callback, accessTokenFor,
  metaUserTokenFor, _setFetch };
