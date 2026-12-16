# mba-isba2438

Course repository for ISBA2438 (Santa Clara University). Two programs:

- **`assignment1/`** — the completed Python CLI assignment (frozen; do not modify).
- **[`claimatlas/`](claimatlas/)** — the assessed course app: turn one paper — or one of your own claims — into a verifiable map of supporting and contradicting evidence against a curated arXiv corpus, with a Markdown literature-review export.

**Start with [`claimatlas/README.md`](claimatlas/README.md)** — what the app is, who it's for, setup, and step-by-step instructions for both workflows. The [architecture overview](claimatlas/docs/architecture.md) carries the system diagram and entity relationship diagram.

Program artifacts live at the root: [PRD](PRD.md) · [TDD](TDD.md) · [ROADMAP](ROADMAP.md) · [PR-FAQ](PR-FAQ.md). The grading contract is under [`course_requirements/`](course_requirements/).

## Quick start (ClaimAtlas)

```sh
cd claimatlas
cp .env.example .env
npm ci
docker compose up --build   # → http://localhost:3000
```

MIT — see [LICENSE](LICENSE).
