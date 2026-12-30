# Lightning AI Studio — GOD AI premake worker kit

Studio: `desi-hasi-daily` (Free, 4 CPU / 16GB, auto-sleep ~10 min idle)
`platform.lightning.ai/desi-hasi-daily/default-project/studios/desi-hasi-daily/code`

## Honest role

16GB RAM is for **rendering** (premake tomorrow's videos at full
Premium profile), not for being a second public API: the studio
sleeps when idle, so it suits a scheduled evening premake window,
not 24/7 traffic. Render stays the public API + scheduler.

## ✅ Atomic claim shipped in code (30 Dec 2026)

`store.claimJob()` PATCHes `status=eq.queued` — Render + Lightning
me se sirf ek server job jeetega, dusra skip karega. Stale-running
revival bhi atomic hai (`requeueStaleRunning`, updated_at cutoff).
Tests: `server/test/lightning-security.test.js`.
**Shart:** ye patch pehle Render par deploy hona chahiye (GitHub push +
Render deploy), tabhi studio worker start karo — purana Render code
bina claim ke chal raha ho toh double-run risk wapas aa jayega.

Worker role: `GOD_WORKER_ROLE=premake` — sirf `premake_video` +
`daily_autopilot` claim hoga, scheduler/civilization band (Render
owner), har 2 min naye premake job ki halki poll. Start:
`bash free-servers/lightning-worker/start-premake.sh`
(16GB par full quality profile apne aap: GOD_MEMORY_LIMIT_MB=16384).

## Setup steps (browser, in the studio terminal)

1. Wake the studio; run `node check.js` from this folder
   (copy it in, or recreate it — it is dependency-free).
   Expect: Node ≥18, ffmpeg present (else `sudo apt-get install -y ffmpeg`
   if the studio allows, or use a static build), ~16GB RAM shown.
2. Clone ONLY the god-ai server repo into the studio
   (never the 796MB `mew-live/` folder, never any keystore).
3. `cd server && npm install --omit=dev`
4. Set env in the studio's own secret/env settings (never in a file
   that gets committed, never in chat): same names as Render —
   `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `TOKEN_ENCRYPTION_KEY`,
   `GROQ_API_KEY`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`,
   `PUBLIC_BASE_URL` (keep pointing at Render so /media + OAuth
   callbacks stay on the public server).
5. Env me ye bhi set karo: `GOD_WORKER_ROLE=premake`,
   `GOD_MEMORY_LIMIT_MB=16384`, `GROQ_API_KEY`,
   `UPSTASH_REDIS_REST_URL/TOKEN`, `TURSO_DATABASE_URL/TOKEN`
   (values studio secret settings me, kabhi file/chat me nahi).
6. `bash free-servers/lightning-worker/start-premake.sh` chalao,
   `/health` par `workerRole:"premake"` dekho. 20:00 IST premake
   window me studio jagao; kaam ke baad auto-sleep (10 min) theek hai.
   Ek premake job Lightning par render + schedule verify karo, aur
   Render par wahi job duplicate nahi hua ye bhi check karo.

## check.js

Dependency-free environment report: node version, CPU count, total
RAM, ffmpeg presence/version, free disk. Prints no secrets.
