> **Superseded 2026-12-21.** The daily refresh is now written by the Paperclip routine "[TPM] daily-refresh", and its format is defined in that routine's instructions. The Dec 3 template below is kept as history.

# Daily Refresh — template

*Save runs as `tpm/runs/daily-YYYY-MM-DD.md`. Time-box: 10 min. Source of truth for status: this file; scope source: [ROADMAP.md](../../ROADMAP.md).*

***Tag every task/blocker with its owner:** **[PM]** / **[PE]** / **[TPM]** = you in that hat · **[AGENT]** = Viber Coding Agent · combine as **[PE→AGENT]** (directs) or **[PM]→[TPM]** (hands off) when an item moves between owners. Status tables follow the col-2 traffic-light standard (§2.3): 🟢 on-track · 🟡 partial/at-risk · 🔴 missing/blocked · ⚪ n/a.*

---

**Date:** YYYY-MM-DD · **W_ D_** · **Milestone:** M_ · **Loop phase:** define / build / review / resolve / refine

**Status:** 🟢 on-track / 🟡 at-risk / 🔴 blocked — *one line why*

**Done since last refresh**
- (increments shipped, PRs merged — cite FR/TDD decision)

**Today's increments** *(max 3; each must be one Viber-promptable unit)*
1.
2.
3.

**Blockers & decisions needed** *(owner · due)*
-

**Risk deltas** *(from ROADMAP §5 — new / changed / hit only)*
-

**Quality gates snapshot**
- CI green: y/n · Eval ≥95%: n/a until M1 / y/n
- Evidence debt (must be zero): devlog __ · diagrams __ · metrics __

**For weekly rollup**
-
