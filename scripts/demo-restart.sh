#!/usr/bin/env bash
# Verify a full Docker Compose restart and leave the stack running.
# Usage: scripts/demo-restart.sh [label]
# Optional: COMPOSE_PROJECT_NAME, DEMO_PROJECT_DIR, DEMO_BASE_URL, DEMO_BUILD=0.
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT_DIR="${DEMO_PROJECT_DIR:-$REPO_ROOT}"
BASE="${DEMO_BASE_URL:-http://localhost:3000}"
BASE="${BASE%/}"
COMPOSE=(docker compose --project-directory "$PROJECT_DIR" -f "$PROJECT_DIR/docker-compose.yml")
log() { printf '[demo] %s\n' "$*"; }
fail() { printf '[demo] FAIL: %s\n' "$*" >&2; exit 1; }
for tool in docker curl python3; do command -v "$tool" >/dev/null || fail "$tool is required"; done
mkdir -p "$REPO_ROOT/test-results"
DEMO_TMP="$(mktemp -d "$REPO_ROOT/test-results/restart.XXXXXX")"
NEEDS_START=0
cleanup() {
  if [ "$NEEDS_START" = 1 ]; then "${COMPOSE[@]}" up -d --no-build || true; fi
  rm -rf "$DEMO_TMP"
}
trap cleanup EXIT
wait_for_stack() {
  local deadline=$((SECONDS + 180))
  until curl --fail --silent --max-time 3 "$BASE/api/health" >/dev/null; do
    if [ "$SECONDS" -ge "$deadline" ]; then
      "${COMPOSE[@]}" logs --tail 30 migrate web worker
      fail "web did not become healthy at $BASE"
    fi
    sleep 1
  done
  local services
  services="$("${COMPOSE[@]}" ps --status running --services)"
  for service in postgres web worker; do
    printf '%s\n' "$services" | grep -Fx "$service" >/dev/null || fail "$service is not running"
  done
}
log "starting the full Docker stack"
if [ "${DEMO_BUILD:-1}" = 1 ]; then "${COMPOSE[@]}" up -d --build; else "${COMPOSE[@]}" up -d --no-build; fi
wait_for_stack
JAR="$DEMO_TMP/cookies"
TITLE="persistence-demo-${1:-run}-$(date +%s)"
CLAIM_TEXT="ClaimAtlas records survive a full Docker stack restart."
curl --fail --silent --show-error --max-time 30 -c "$JAR" "$BASE/api/v1/session" > "$DEMO_TMP/session.json" || fail "session bootstrap"
MAP_JSON="$(python3 -c 'import json,sys; print(json.dumps({"title":sys.argv[1]}))' "$TITLE")"
curl --fail --silent --show-error --max-time 30 -b "$JAR" -X POST "$BASE/api/v1/maps" -H 'content-type: application/json' --data "$MAP_JSON" > "$DEMO_TMP/map.json" || fail "create map"
MAP_ID="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["map"]["id"])' "$DEMO_TMP/map.json")"
CLAIM_JSON="$(python3 -c 'import json,sys; print(json.dumps({"text":sys.argv[1]}))' "$CLAIM_TEXT")"
curl --fail --silent --show-error --max-time 30 -b "$JAR" -X POST "$BASE/api/v1/claims" -H 'content-type: application/json' --data "$CLAIM_JSON" > "$DEMO_TMP/claim.json" || fail "create claim"
CLAIM_ID="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["claim"]["id"])' "$DEMO_TMP/claim.json")"
ATTACH_JSON="$(python3 -c 'import json,sys; print(json.dumps({"mapClaims":[{"claimId":sys.argv[1],"position":0}]}))' "$CLAIM_ID")"
curl --fail --silent --show-error --max-time 30 -b "$JAR" -X PATCH "$BASE/api/v1/maps/$MAP_ID" -H 'content-type: application/json' --data "$ATTACH_JSON" >/dev/null || fail "attach claim"
log "created map $MAP_ID with claim $CLAIM_ID"
log "taking down every app container while retaining named volumes"
NEEDS_START=1
"${COMPOSE[@]}" down || fail "compose down"
"${COMPOSE[@]}" up -d --no-build || fail "compose up"
wait_for_stack
NEEDS_START=0
curl --fail --silent --show-error --max-time 30 -b "$JAR" "$BASE/api/v1/session" > "$DEMO_TMP/session-after.json" || fail "session after restart"
curl --fail --silent --show-error --max-time 30 -b "$JAR" "$BASE/api/v1/maps/$MAP_ID" > "$DEMO_TMP/map-after.json" || fail "map after restart"
python3 - "$DEMO_TMP" "$MAP_ID" "$CLAIM_ID" "$TITLE" "$CLAIM_TEXT" <<'PYEOF'
import json,pathlib,sys
folder,map_id,claim_id,title,text=sys.argv[1:]
def read(name): return json.loads((pathlib.Path(folder)/name).read_text())
before,after=read("session.json"),read("session-after.json")
assert before["userId"]==after["userId"], "device identity changed"
m=read("map-after.json")["map"]
assert m["id"]==map_id and m["title"]==title, "map changed"
assert m["ownerId"]==after["userId"], "map owner changed"
assert len(m["mapClaims"])==1, "map entries changed"
entry=m["mapClaims"][0]
assert entry["claimId"]==claim_id and entry["position"]==0, "claim attachment changed"
assert entry["claim"]["text"]==text and entry["claim"]["isUserAuthored"], "claim changed"
PYEOF
log "PASS: map, claim, attachment and device identity survived the full Docker restart"
log "postgres, web and worker are running at $BASE"
