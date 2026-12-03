# Weekly Refresh — W1 kickoff (baseline)

**Week:** W1 (2026-12-03 → 2026-12-09) · **Milestone:** M0 Walking skeleton · **Gate:** pivot (≥8/20 interviews confirm claim-evidence pain)

*Kickoff run: review sections (1–7) have nothing to look back on yet — this run executes the loop's **define** step at milestone scale and sets the W1 baseline. First full end-of-week run: Fri 2026-12-11.*

**1. Demo recap** — n/a (kickoff). Demo standard for W1: `docker compose up` on a clean machine.

**2. Deliverables vs plan**

| Item | Plan | Actual | Evidence |
|---|---|---|---|
| Deadline re-baseline | W1 | open | — |
| M0.1 repo + CI skeleton | W1 | open | — |

**3. Loop check** — Define: done (ROADMAP v2.0: M0 scoped to M0.1–M0.7). Build: starts 12-04. Review/test: CI skeleton is M0.1. Resolve: T1/T5/T2a probes scheduled W3–W4. Refine: interviews scheduled W3–W4.

**4. Quality gates** — CI: skeleton due this week · Eval: n/a until M1 · Evidence debt: devlog init due with M0.1.

**5. Metrics** — n/a (instrumentation lands M2).

**6. Risk deltas**
- ACTIVE: deadline unknown → **due W1**, owner: you + TPM.
- WATCH: T1 (no structured outputs), T5 (two-column PDFs), T2a (COOP/COEP) — probes due M0 exit.

**7. Retro** — n/a (kickoff). Standing change from ROADMAP §5: daily refresh starts tomorrow.

**8. Next-week scope-lock (W2, P0 only)**
1. M0.2: Compose stack running end-to-end (postgres volume + healthcheck → migrate + seed → web → worker).
2. M0.3: Prisma schema v1 (9 models per TDD §5) + first checked-in migration.
3. Seed: 20-paper arXiv corpus + demo user + sample map rows.

**9. Gate tracker — M0 exit criteria**
- [ ] Clean-machine `compose up` renders seeded sample map
- [ ] Real arXiv PDF → claims+edges via hosted provider
- [ ] T1 measured · [ ] T5 measured · [ ] T2a probed
- [ ] 20 interviews done → pivot decision recorded
- [ ] Architecture + ER diagram v1 drafted
- [ ] Pivot/continue gate decided (PRD §8)
