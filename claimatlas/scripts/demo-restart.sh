#!/usr/bin/env bash
# Persistence restart demo (audit M5 / func 3.5).
#
# Proves ClaimAtlas records survive a full Docker Compose teardown:
# create map + user-authored claim through the API -> `docker compose down`
# (named volume pgdata kept) -> `docker compose up -d postgres` -> the same
# records are served again under the same anonymous device identity.
#
# Arrangement: postgres runs in Docker (image-only service, no build);
# the web server runs on the host for the duration of the script. The
# compose `web`/`worker`/`migrate` services need image builds that are
# deferred until host disk space is freed (see devlog session #6) — the
# persistence claim under test is the pgdata volume, which is identical.
#
# Usage: scripts/demo-restart.sh [run-label]
# Exit 0 = green, 1 = failure. Safe to run repeatedly (unique map per run).
set -euo pipefail

LABEL="${1:-run}"
PORT=3111
BASE="http://localhost:${PORT}"
DB="postgresql://claimatlas:claimatlas@localhost:5432/claimatlas"
COMPOSE="docker compose -f docker-compose.yml"

log() { printf '\033[32m[demo]\033[0m %s\n' "$*"; }
fail() { printf '\033[31m[demo] FAIL:\033[0m %s\n' "$*" >&2; exit 1; }

WEB_PID=""
cleanup() {
  if [ -n "$WEB_PID" ] && kill -0 "$WEB_PID" 2>/dev/null; then
    kill "$WEB_PID" 2>/dev/null || true
    wait "$WEB_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT

cd "$(dirname "$0")/.."

# 1. Bring up postgres and apply migrations (idempotent).
log "starting postgres (compose, named volume pgdata)"
$COMPOSE up -d postgres
$COMPOSE exec -T postgres sh -c 'until pg_isready -U claimatlas -d claimatlas >/dev/null 2>&1; do sleep 1; done'
DATABASE_URL="$DB" npx prisma migrate deploy >/dev/null 2>&1 || fail "migrate deploy"

# 2. Web server on the host (no image build needed).
LOCK_PID="$(cat .next/dev/dev-server-info.json 2>/dev/null | python3 -c 'import json,sys; print(json.load(sys.stdin).get("pid",""))' 2>/dev/null || true)"
if [ -n "$LOCK_PID" ] && kill -0 "$LOCK_PID" 2>/dev/null; then
  fail "another next dev server for this project is running (pid ${LOCK_PID}) — stop it first: kill ${LOCK_PID}"
fi
log "starting web server on :${PORT}"
DATABASE_URL="$DB" npx next dev -p "$PORT" >/tmp/demo-restart-web.log 2>&1 &
WEB_PID=$!
for _ in $(seq 1 60); do
  curl -sf "${BASE}/api/health" >/dev/null 2>&1 && break
  sleep 1
done
curl -sf "${BASE}/api/health" >/dev/null || fail "web server did not become healthy"

# 3. Create records through the public API under one device identity.
JAR="$(mktemp)"
TITLE="persistence-demo-${LABEL}-$(date +%s)"
curl -sf -c "$JAR" "${BASE}/api/v1/session" >/dev/null || fail "session bootstrap"
MAP=$(curl -sf -b "$JAR" -X POST "${BASE}/api/v1/maps" \
  -H 'content-type: application/json' -d "{\"title\":\"${TITLE}\"}") || fail "create map"
MAP_ID=$(printf '%s' "$MAP" | python3 -c 'import json,sys; print(json.load(sys.stdin)["map"]["id"])')
CLAIM=$(curl -sf -b "$JAR" -X POST "${BASE}/api/v1/claims" \
  -H 'content-type: application/json' \
  -d '{"text":"ClaimAtlas records survive a full postgres restart."}') || fail "create claim"
CLAIM_ID=$(printf '%s' "$CLAIM" | python3 -c 'import json,sys; print(json.load(sys.stdin)["claim"]["id"])')
curl -sf -b "$JAR" -X PATCH "${BASE}/api/v1/maps/${MAP_ID}" \
  -H 'content-type: application/json' \
  -d "{\"mapClaims\":[{\"claimId\":\"${CLAIM_ID}\",\"position\":0}]}" >/dev/null || fail "attach claim to map"
log "created map ${MAP_ID} with 1 user-authored claim"

# 4. Full compose teardown — containers removed, pgdata volume kept.
log "docker compose down (keeping volume pgdata)"
$COMPOSE down >/dev/null 2>&1 || fail "compose down"

# 5. Back up with the same volume.
log "docker compose up -d postgres (same pgdata volume)"
$COMPOSE up -d postgres
$COMPOSE exec -T postgres sh -c 'until pg_isready -U claimatlas -d claimatlas >/dev/null 2>&1; do sleep 1; done'

# 6. Verify records — and the device identity — came back intact.
AFTER=$(curl -sf -b "$JAR" "${BASE}/api/v1/maps/${MAP_ID}") || fail "map GET after restart (map or device identity lost)"
AFTER_FILE="$(mktemp)"
printf '%s' "$AFTER" > "$AFTER_FILE"
python3 - "$TITLE" "$AFTER_FILE" << 'PYEOF' || fail "records did not survive the restart"
import json, sys
title, path = sys.argv[1], sys.argv[2]
with open(path) as fh:
    d = json.load(fh)
m = d["map"]
assert m["title"] == title, f"title mismatch: {m['title']}"
mc = m["mapClaims"]
assert len(mc) == 1, f"expected 1 mapClaim, got {len(mc)}"
assert mc[0]["claim"]["text"] == "ClaimAtlas records survive a full postgres restart."
assert mc[0]["claim"]["isUserAuthored"] is True
assert mc[0]["position"] == 0
PYEOF
rm -f "$AFTER_FILE"

log "map, claim, and device identity all intact after restart"
log "PASS — ${LABEL}: records survived docker compose down/up (volume pgdata)"
rm -f "$JAR"
