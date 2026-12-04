# ClaimAtlas

Turn one paper into a verifiable map of supporting and contradicting evidence across research. (Working name; PRD §1.)

Status: M0 walking skeleton (milestone 0 of 4). See the [PRD](../PRD.md), [TDD](../TDD.md), and [roadmap](../ROADMAP.md) in the repo root.

## Stack

Next.js 16 (App Router, TypeScript) · Prisma 7 + PostgreSQL 16 · worker container (tsx) · Docker Compose.

## Local setup

Prerequisites: Node 22, Docker (with Compose), npm.

```sh
cp .env.example .env        # fill in OLLAMA_API_KEY for hosted extraction (optional in M0)
npm ci
docker compose up --build   # postgres → migrate (migrations + seed) → web + worker
```

- Web: http://localhost:3000
- Health check: http://localhost:3000/api/health
- Seeded sample: demo user `demo@claimatlas.local` (PRO plan, ledger grant) and one sample map.

## Migrations and seed

```sh
npm run db:migrate          # prisma migrate deploy (compose runs this automatically)
npm run db:seed             # demo user + sample map (idempotent)
```

## Persistence restart demo

ClaimAtlas records live in a named Docker volume (`pgdata`) and survive a full
compose teardown. The scripted demo creates a map and a user-authored claim
through the public API under one anonymous device identity, runs
`docker compose down` (containers removed, volume kept), brings postgres back
up, and verifies the same records are served again under the same device
cookie:

```sh
scripts/demo-restart.sh first    # exit 0, prints PASS
scripts/demo-restart.sh second   # safe to repeat — unique map per run
```

A captured green double-run is in
[docs/demo-restart-capture-2026-12-03.txt](docs/demo-restart-capture-2026-12-03.txt).

Note: the script runs postgres in Docker (image-only compose service) and the
web server on the host for the duration of the demo. The compose `web` /
`worker` / `migrate` services use image builds that are deferred until host
disk space is freed (see devlog session #6); the persistence claim under test
is the `pgdata` volume, which behaves identically. Once images can be built,
the same flow works with the full compose stack.

## Enable Google sign-in

Sign-in is optional — the app works anonymously (device cookie) with a 3
uploads/hour cap. Registered users bypass the cap, and signing in merges the
anonymous session's maps, papers, claims, and credit ledger into the real
account.

1. Open <https://console.cloud.google.com/apis/credentials> →
   **Create credentials → OAuth client ID → Web application**.
2. Add authorized redirect URI:
   `http://localhost:3000/api/auth/google/callback`
   (add one per port you serve on, e.g. `:3111` for the demo script).
3. Copy the client ID and secret into `claimatlas/.env`:

   ```sh
   AUTH_GOOGLE_ID=xxxx.apps.googleusercontent.com
   AUTH_GOOGLE_SECRET=GOCSPX-xxxx
   ```

4. Restart the dev server. The header's **Sign in with Google** button now
   runs the real flow.

Unconfigured installs return an honest `501 NOT_IMPLEMENTED` envelope instead
of crashing. The session cookie is HMAC-signed with `AUTH_SECRET` (7-day
expiry); no adapter tables — the anonymous `User` row is retained with
`mergedIntoUserId` for audit (TDD §2, D5).

## Development

```sh
npm run dev                 # Next.js dev server
npm run worker              # job worker (tsx)
npm run lint && npm run typecheck && npm test

docker compose --profile test up -d postgres-test
DATABASE_URL=postgresql://claimatlas:claimatlas@localhost:5433/claimatlas \
TEST_DATABASE_URL=postgresql://claimatlas:claimatlas@localhost:5433/claimatlas \
  npm run test:integration
docker compose --profile test down
```

Environment variables (safe example values in [.env.example](.env.example)):
`DATABASE_URL` · `OLLAMA_API_KEY` (server-only) · `AUTH_SECRET` · `AUTH_GOOGLE_ID` · `AUTH_GOOGLE_SECRET` · `STORAGE_PATH`.

## License

MIT — see the [LICENSE](../LICENSE) at the repository root.
