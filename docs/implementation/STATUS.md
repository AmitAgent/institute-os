# Implementation status

Update this file at the end of every working session.

```text
Current phase: 05 - Authentication (implemented, awaiting review and merge)
Current branch: phase/05-authentication
Latest commit: feat: add authentication and protected routes (Phase 05)
Completed in this session: Better Auth + Drizzle (ADR-0004); users, sessions, accounts, verifications, rate_limits
  (migration 0002 + down path, set_updated_at triggers, email normalisation CHECK + unique index); email/password
  sign-in and sign-out; password reset (single use, 1 h, no enumeration, sessions revoked, dev mailer); sign-up disabled;
  scripts/create-owner (hidden prompt or OWNER_PASSWORD); database-backed rate limiting; explicit CSRF/origin checks with
  tenant-domain trusted origins; three-layer route protection (edge cookie check, requireSession in every portal layout
  and page, requireApiSession + default-private /api/*); /sign-in, /forgot-password, /reset-password pages; sign-out button.
Files changed: see the phase/05-authentication pull request.
Commands/tests run and results: format:check, lint, typecheck, build (clean, no edge warnings; also without DATABASE_URL)
  pass; npm test 142+ unit tests pass; npm run test:db 35 passed on PostgreSQL 16 (18 new authentication tests);
  manual: production server checked with curl (anonymous redirect/401, forged cookie, sign-in, session, sign-out,
  evil-origin POST 403, open-redirect attempt, reset request, unknown host 404).
Bugs found and fixed during the phase: the library switches CSRF/origin checks off under test runners (now explicit);
  importing better-auth/cookies in the middleware bloated the edge bundle and warned (own cookie-name check instead);
  "//admin" lost its return path (slashes now collapsed before building next).
Known bugs or incomplete work: Phase 02 manual device check still outstanding, and the new sign-in pages have not been
  checked on a real phone yet. No email provider: reset mail only prints in local/test. No per-account lockout (per-IP
  only). One AUTH_BASE_URL per deployment. A signed-in user has no tenant authority until Phase 06.
Database migration status: 0000_baseline_conventions, 0001_tenant_foundation, 0002_authentication.
Security/tenant-isolation checks: users are global by design (ADR-0004); no page or endpoint grants tenant data on a
  session alone; trusted origins come from tenants.primary_domain in the database; no secrets in the repo
  (.env.example holds placeholders); passwords are never logged; unconfigured mailer logs no token or address.
Next smallest task: review and merge Phase 05, then read docs/phases/phase-06-memberships-permissions.md.
Do not do yet: memberships/permissions and RLS (06), branches and programs (07), full public website (08).
```

## Phase log

| Phase | Status            | Commit    | Date       | Notes                                                                     |
| ----- | ----------------- | --------- | ---------- | ------------------------------------------------------------------------- |
| 00    | Not started       |           |            |                                                                           |
| 01    | Complete          | PR #2, #3 | 2026-12-03 | Single project layout (ADR-0001), npm, Node 22. CI green, merged to main  |
| 02    | Complete (merged) | PR #4     | 2026-12-03 | Dev role switch is temporary until Phase 06. Manual UI checks outstanding |
| 03    | Complete          | PR #5     | 2026-12-03 | Drizzle chosen over Prisma (ADR-0002). Baseline migration only            |
| 04    | Complete (merged) | PR #7     | 2026-12-03 | Host-based tenancy (ADR-0003), pilot tenant seeded, branded shell         |
| 05    | Complete (review) |           | 2026-12-03 | Better Auth + Drizzle (ADR-0004), no self sign-up, global users           |
