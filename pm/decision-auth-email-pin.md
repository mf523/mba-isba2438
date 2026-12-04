# PM Decision — Registration changed: email + 6-digit PIN, OAuth disabled

**Date:** 2026-12-03 (evening) · **Decided by:** human PM seat · **Scope authority:** PRD FR-32, TDD D5

---

DECISION: Registration/sign-in changes from federated OpenID (Google + demo SSO) to **email + 6-digit login PIN** sent to the user's mailbox; all OAuth/OIDC providers disabled and the shipped Google OAuth implementation removed — PM · 2026-12-03

**Rationale:** no external IdP dependency in a graded local demo; no presenter accounts needed; aligns with FR-32's minimum-input rule (email only). Cost accepted: SMTP infrastructure (solved locally via Mailpit, no real-network flake) and PIN security surface (hashed, 10-min expiry, single-use, 5-attempt cap, 60s resend cooldown, per-email/IP rate limits).

**Artifact updates already applied (PM lanes):** PRD FR-32 + §7 free-tier row · TDD D5 rewrite + `LoginCode` model + Mailpit in compose + env changes (`SMTP_URL` in, `AUTH_GOOGLE_*` out) + obsolete Keycloak question closed · storyboard frame 5 modal (email + code entry).

**For TPM:** the Google OAuth implementation (`src/app/api/auth/google/*`, `src/lib/oauth.ts`) is shipped code on `main` — queue a work order: **remove OAuth, add email+PIN auth (D5 addendum rules), Mailpit service, registration-upgrade merge preserved.** PE to record the ADR addendum (D5) in `pe/` and re-gate affected PRs (auth touches WO-002 identity + WO-004 sign-in UI).

**Security note for PE:** PIN reset = new code, never an editable field; codes never logged outside MOCK mode.
