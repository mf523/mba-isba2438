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
