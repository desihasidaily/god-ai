#!/usr/bin/env bash
# Lightning AI Studio (16GB) — GOD AI premake-only worker.
# Run inside the studio after cloning god-ai repo + npm install.
# Secrets come from the studio env settings, never from this file.
set -euo pipefail
cd "$(dirname "$0")/../../server" 2>/dev/null || cd server
export GOD_WORKER_ROLE=premake
export GOD_MEMORY_LIMIT_MB="${GOD_MEMORY_LIMIT_MB:-16384}"
export PORT="${PORT:-7860}"
# PUBLIC_BASE_URL stays Render (OAuth/media links public server par).
export PUBLIC_BASE_URL="${PUBLIC_BASE_URL:-https://god-ai-server.onrender.com}"
echo "Starting GOD AI premake worker (16GB, premake/daily only)..."
exec node --max-old-space-size=4096 src/index.js
