# GOD AI — Free Server Backend

Node API + job queue + real OAuth posting backend for GOD AI.
**Zero npm dependencies** (Node ≥18 built-ins only) so free-tier cold
starts are fast and `npm install` can never break the deploy.
**No secrets in this folder** — everything comes from environment variables.

> Honest status: posting backend is REAL code (OAuth token exchange,
> AES-256-GCM encrypted token storage, ffmpeg render, YouTube/Facebook/
> Instagram upload APIs, comment replies, 18:30 IST scheduler) and is
> covered by mocked-API tests. It goes live for a user only after the
> one-time free setup below — until then every route returns an honest
> blocker instead of faking success.

## What's inside

```
server/
  package.json          scripts: start / dev / test
  .env.example          every variable, no real values
  render.yaml           Render free web service blueprint
  vercel.json + api/    Vercel serverless entry (see limits below)
  src/
    index.js            HTTP server entry (Render / local)
    app.js              routes, CORS, rate limit, API-key check
    config.js           env config + safe /status (booleans only)
    store.js            jobs in Supabase REST, or memory for dev
    queue.js            in-process queue, concurrency, retry/backoff
    handlers.js         placeholder job handlers + job types
    oauth.js            YouTube/Gmail (Google), Facebook/Instagram (Meta)
  supabase/schema.sql   tables + RLS (run once in SQL Editor)
  test/smoke.test.js    node --test
```

## API

| Route | What |
|---|---|
| `GET /health` | status, configured features, job types |
| `GET /api/status` | same, compact (never returns secret values) |
| `POST /api/jobs` `{type, payload, userId?, runAt?}` | queue a job → `202` |
| `GET /api/jobs?status=queued&limit=50` | list jobs |
| `GET /api/jobs/:id` | one job |
| `POST /api/jobs/:id/cancel` / `/retry` | cancel / re-queue |
| `GET /api/oauth/:provider/start` | `youtube` \| `gmail` \| `facebook` \| `instagram` → official consent, or `501` + setup steps if not configured |
| `GET /api/oauth/:provider/callback` | validates state; token exchange = next step |

Job types: `make_video`, `edit_video`, `analyse_video`, `seo`,
`upload_post`, `reply_comments`, `problem_solver`, `daily_autopilot`,
`raw_footage`.

Admin and cron routes need their own keys (see config.js).

## Run locally

```bash
cd server
cp .env.example .env   # optional; defaults work with in-memory store
npm start              # http://localhost:3000/health
npm test

curl -X POST localhost:3000/api/jobs -H 'Content-Type: application/json' \
  -d '{"type":"seo","payload":{"topic":"cat comedy"}}'
```

## Supabase (free) — 5 minutes

1. supabase.com → New project (free). Note the project URL.
2. SQL Editor → paste `supabase/schema.sql` → Run.
   Creates `profiles`, `connected_accounts`, `jobs`, `memories`,
   `schedules`, `ai_messages`, `usage_daily` — all with Row Level
   Security so each user only ever sees their own rows.
3. Project Settings → API: copy `service_role` key into the **server's**
   env (`SUPABASE_SERVICE_ROLE_KEY`). It bypasses RLS — server-only,
   never put it in the website/browser. The publishable/anon key is the
   only one safe for the frontend.
4. Set `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` on the server and
   restart: jobs now persist in Supabase and queued jobs resume on boot.

Free-tier reality: Supabase free projects pause after ~1 week of
inactivity (one click to restore) and have storage/bandwidth caps —
fine to launch, upgrade only when users actually arrive.

## Deploy free — Render (recommended for the worker)

Render free web service runs a real long-lived Node process, so the
queue works. It spins down when idle (first request waits ~30–60s).

1. Push this repo to GitHub (server folder included).
2. render.com → New → **Blueprint** → select repo (`render.yaml` is
   picked up; it expects the repo root to contain `server/` — if you
   deploy the `server/` folder alone as repo root, delete `rootDir: server`).
   Or New → Web Service manually: Runtime Node, Build `npm install --omit=dev`,
   Start `npm start`, Health check `/health`, Plan **Free**.
3. Environment: set only the essential secrets listed in `render.yaml`
   (Supabase, Google/Meta OAuth, admin/cron/token-encryption, LiveKit)
   and after first deploy `PUBLIC_BASE_URL=https://<your-service>.onrender.com`.
   Optional settings have code defaults in `src/config.js`; provider
   API keys are per-user (connected in GOD AI), not server env vars.
4. Open `https://<your-service>.onrender.com/health` → `"ok": true`.

## Deploy free — Vercel (API only, no worker)

`vercel.json` + `api/index.js` expose the same routes serverlessly:
import the repo in Vercel, set Root Directory to `server`, add the same
env vars, deploy. **Limits:** functions time out (60s here) and there is
no background worker, so queued jobs only progress during requests.
Use Vercel for the API front door if you like, but keep Render (or a
cron that drains Supabase `jobs`) for actual job processing.

## OAuth placeholders — what to create

- **Google (YouTube + Gmail):** Google Cloud Console → enable YouTube
  Data API v3 + Gmail API → OAuth consent screen → Web client with
  redirect URIs `<PUBLIC_BASE_URL>/api/oauth/youtube/callback` and
  `.../gmail/callback` → set `GOOGLE_CLIENT_ID/SECRET`.
  Public use of upload/Gmail scopes needs Google verification; until
  then only test users you add can connect. Gmail starts read/compose
  (drafts) — auto-send is a restricted scope, plus owner-approval rules
  for money/deals/deleting always apply.
- **Meta (Facebook Pages + Instagram):** developers.facebook.com →
  create app → Facebook Login → redirect URIs
  `<PUBLIC_BASE_URL>/api/oauth/meta/callback` (one callback for
  Facebook + Instagram) → set `META_APP_ID/SECRET`.
  Page/Instagram publishing permissions need Meta App Review for public
  users. Instagram must be Creator/Business linked to a Facebook Page.
- Users only ever sign in on the **official** Google/Meta screens.
  GOD AI never asks for password/PIN/OTP (Live Screen → Take Control).

## Next steps (in order)

1. Deploy on Render + Supabase schema; point the website at `/health`.
2. Token exchange in `oauth.js` callback + encrypt tokens
   (`connected_accounts.*_encrypted`, key from env/KMS) + refresh logic.
3. Real handlers one by one: `seo` (AI key) → `make_video`
   (stock + voice + render) → `upload_post` / `reply_comments`.
4. Scheduler for `daily_autopilot` (Render cron is paid; free options:
   Supabase `pg_cron`, GitHub Actions schedule hitting an endpoint, or
   check `schedules` on each boot/request).
5. Per-user auth on job routes (Supabase JWT) instead of shared API key,
   plus `usage_daily` quota checks before AI calls.

## Free-tier limits, plainly

When free limits finish: Render sleeps/slows, Supabase pauses or caps,
AI/voice APIs stop at quota. The site itself stays up (static GitHub
Pages); background work queues in Supabase until capacity returns or a
small paid tier is added. No user data is lost if jobs live in Supabase.

## Activation + owner admin panel (23 Dec 2026 fix)
- Why activation failed before: it demanded YouTube+Instagram+Facebook+Gmail
  AND an AI API key, all on one device. Now: **email + any ONE** of
  YouTube/Instagram/Facebook activates. Gmail/AI are recommended, not blockers.
- `POST /api/activate {email, connections:{youtube,instagram,facebook,gmail,ai}}`
  registers/activates the user on the server. `GET /api/activate/status?email=`
- Storage: `public.god_users` if `supabase/002_god_users.sql` has been run;
  until then records persist in the existing `jobs` table
  (`payload.kind='god_user'`, status done) — real storage, no fake success.
- Hidden admin panel on the website: tap the footer text 5 times, or open
  the site with `#admin`. It calls `GET /api/admin/overview` and
  `POST /api/admin/activate` with header `x-admin-key`.
- **Required once:** in Render > god-ai-server > Environment, add
  `ADMIN_KEY` = a secret only the owner knows. Without it admin returns 503
  with that message. Never put ADMIN_KEY in website code or chat.
- Deploy: push updated `server/` to GitHub repo `desihasidaily/god-ai`,
  then Render > Manual Deploy (public-repo connection may not auto-deploy),
  and publish updated `index.html` to both `god-ai` and
  `desihasidaily.github.io` repos.


## Real posting backend — one-time free setup (owner)

1. **Supabase**: run `supabase/003_posting.sql` (connected accounts +
   schedules tables; RLS on, server-only).
2. **Render env** (Environment tab, never in code/chat):
   `TOKEN_ENCRYPTION_KEY` (32-byte base64), `CRON_SECRET`,
   `PUBLIC_BASE_URL=https://god-ai-server.onrender.com`,
   `GOOGLE_CLIENT_ID/SECRET`, `META_APP_ID/SECRET`.
   (Provider keys are per-user, connected in GOD AI — not env vars.)
3. **Deploy as Docker** (`Dockerfile` includes ffmpeg; Render native
   Node has none). Render service → Settings → Runtime: Docker, or
   Blueprint from `render.yaml`. Free plan is fine.
4. **Google**: Cloud Console project → enable YouTube Data API v3 →
   OAuth Web client → redirect URIs
   `https://god-ai-server.onrender.com/api/oauth/youtube/callback` (+ gmail).
   Add each user as OAuth **test user** (works immediately, free);
   public upload scope needs Google verification later.
   Quota: upload = 1,600 units, default 10,000/day ≈ 6 uploads/day.
5. **Meta**: developers.facebook.com app → Facebook Login → redirect URIs
   `.../api/oauth/meta/callback` (single Meta callback; `/api/oauth/meta/start?email=` connects Facebook Page + linked Instagram in one consent).
   Instagram must be Creator/Business linked to a Facebook Page.
   Page/IG publish permissions need **Meta App Review** for public
   users; app-role/test users work immediately.
6. **Free external cron** (Render free sleeps when idle): cron-job.org
   (free) → POST `https://god-ai-server.onrender.com/api/cron/tick`
   every 10 min with header `x-cron-secret: <CRON_SECRET>`. This wakes
   the server and fires the 18:30 IST daily post exactly once/day.
7. **User connect links** (official consent, password never on GOD AI):
   `GET /api/oauth/youtube/start?email=<user email>` (same for
   facebook/instagram/gmail). After consent the account is stored
   encrypted and daily posting can run.

Daily flow per activated user (default schedule, editable via
`POST /api/schedule`): 18:30 Asia/Kolkata → topic rotation (relatable
comedy, hacks/DIY, heartwarming, satisfying, mini-drama, facts/tech)
→ script/SEO (Gemini if key set, else template) → render vertical
720x1280, 45s Short/Reel daily, ~150s long video every 4th day, hard
cap 180s → stock clip (Pexels/Pixabay free licence, credit recorded)
or code-animated background → upload YouTube + Facebook Page +
Instagram Reel (public `/media/:file` URL) → comment sweep (warm
replies, spam skipped, brand offers flagged for owner, never
auto-accepted). Per-platform failures are recorded in the job result.

Known free-tier limits: Render free 512MB/0.1CPU (render is slow,
720p chosen), disk ephemeral (media URL dies on restart — Instagram
must fetch before that, it does so during publish), instance sleeps
(external cron above), Supabase free pauses after ~1 week idle.


## Legal pages + cron wake (23 Dec 2026)
- `GET /privacy`, `GET /terms`, `GET /data-deletion` on the server, and
  `privacy.html` / `terms.html` / `data-deletion.html` on the website.
  Use these URLs in Meta app settings (Privacy Policy URL, Terms URL,
  Data Deletion URL) before publishing / App Review.
- `GET /api/cron/wake` is a public wake ping for free cron; scheduler
  posts still need `POST /api/cron/tick` with `x-cron-secret`.
  Set the same `CRON_SECRET` in Render Environment and in the cron
  service (cron-job.org header, or GitHub repo secret for
  `.github/workflows/god-ai-cron.yml`).
