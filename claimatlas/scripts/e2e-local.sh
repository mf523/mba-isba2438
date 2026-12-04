#!/usr/bin/env bash
# Local e2e parity with CI: run Playwright against the TEST database (:5433)
# with a MOCK extraction worker (no OLLAMA_API_KEY in scope), so hosted
# variance can never break deterministic e2e assertions.
# Usage: scripts/e2e-local.sh [extra playwright args...]
set -euo pipefail
cd "$(dirname "$0")/.."

: "${TEST_DATABASE_URL:=postgresql://claimatlas:claimatlas@localhost:5433/claimatlas}"
export DATABASE_URL="$TEST_DATABASE_URL"
export TEST_DATABASE_URL

npx prisma migrate deploy >/dev/null
npm run db:seed >/dev/null

export WORKER_PID=""
start_worker() {
  npx tsx src/worker.ts >/tmp/e2e-worker.log 2>&1 &
  WORKER_PID=$!
}
trap 'kill ${WORKER_PID:-} 2>/dev/null || true' EXIT

start_worker
npx playwright test "$@"
