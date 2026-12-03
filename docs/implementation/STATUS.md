# Implementation status

Update this file at the end of every working session.

```text
Current phase: 04 - Tenant and institute foundation (implemented, awaiting review and merge)
Current branch: phase/04-tenant-foundation
Latest commit: feat: add tenant and institute configuration foundation (Phase 04)
Completed in this session: tenants, tenant_settings, tenant_branding (migration 0001 + down path); tenant_id /
  UNIQUE (tenant_id, id) pattern; tenancy module (host normalisation, repository, typed service, Zod validation,
  brand theme helpers); host-based tenant resolution (ADR-0003); pilot tenant seeded idempotently with the
  institute crest; branded shell (header, footer, public home, browser title/icon, html lang) driven by tenant config;
  real 404 for unknown hosts and sections.
Files changed: see the phase/04-tenant-foundation pull request.
Commands/tests run and results: format:check, lint, typecheck, build (also without DATABASE_URL, as CI does) pass;
  npm test (unit) all pass; npm run test:db 17 passed on PostgreSQL 16; manual: production server answered per Host header
  (pilot vs second tenant), unknown host 404 with no tenant data, spoofed headers/cookie/query ignored; screenshots
  checked at 1280px and 390px.
Bugs found and fixed during the phase: logo path rule accepted protocol-relative URLs; Drizzle nulls a left-joined
  object when its first column is null (repository now leads with the id); domain regex escaping.
Known bugs or incomplete work: Phase 02 manual device check still outstanding. Root loading.tsx removed (see ADR-0003 #8).
  Contact details, address and the production domain are not entered yet (unconfirmed, README 3.3). The "Aashirwad Batch"
  brand headline is an assumption taken from the crest: confirm with Sir.
Database migration status: 0000_baseline_conventions, 0001_tenant_foundation.
Security/tenant-isolation checks: tenant derived from Host only; DEFAULT_TENANT_SLUG refused in staging/production;
  colours and logo paths validated in DB and app; no secrets or personal data committed (crest is institute branding).
  RLS deferred to Phase 06 (ADR-0003).
Next smallest task: review and merge Phase 04, then read docs/phases/phase-05-authentication.md.
Do not do yet: users and login (05), memberships/permissions (06), branches and programs (07), full public website (08).
```

## Phase log

| Phase | Status            | Commit    | Date       | Notes                                                                     |
| ----- | ----------------- | --------- | ---------- | ------------------------------------------------------------------------- |
| 00    | Not started       |           |            |                                                                           |
| 01    | Complete          | PR #2, #3 | 2026-12-03 | Single project layout (ADR-0001), npm, Node 22. CI green, merged to main  |
| 02    | Complete (merged) | PR #4     | 2026-12-03 | Dev role switch is temporary until Phase 06. Manual UI checks outstanding |
| 03    | Complete          | PR #5     | 2026-12-03 | Drizzle chosen over Prisma (ADR-0002). Baseline migration only            |
| 04    | Complete (review) |           | 2026-12-03 | Host-based tenancy (ADR-0003), pilot tenant seeded, branded shell         |
