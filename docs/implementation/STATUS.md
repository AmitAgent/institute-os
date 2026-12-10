# Implementation status

Update this file at the end of every working session.

```text
Current phase: 15 - Fee structures and fee accounts (15A.1, 15A.2 and 15B DONE on one branch = Phase 15 done; PR to open)
Current branch: phase/15-fee-structures-accounts (from main at 3872824, after Phase 14 PR #31 merged).
Roadmap: docs/implementation/EXECUTION_CHECKPOINTS.md has the checkpoint plan for ALL remaining phases and the session start and
  end procedure. Follow its "Ending a session" steps every time.
Completed in Phase 15 (ADR-0017, docs/development/finance.md):
  15A.1: migration 0016 fee_heads and fee_structures (pair, optional year, class or course; integer paise with positive and
  upper-limit checks; INR; one_time or recurring every N months; due day; one active structure per head and target;
  archive only); src/modules/finance money helpers (no floats) and configuration services; new permission fees.configure
  (owner only until Phase 27).
  15A.2: /admin/fees overview, head page, two-step new structure, structure page with edit terms and archive; eight thin
  actions behind fees.configure; error mapping that never logs values; DEV_FEES demo seed marked "(demo)".
  15B: migration 0017 fee_accounts (one per enrollment, composite key to the enrollment's pair and branch, frozen rows,
  backfill); insertActiveEnrollment opens the account in the same transaction; ensureFeeAccount, backfillFeeAccounts;
  read-only fee account line per enrollment on the student page (fees.read).
Commands/tests run and results (this session, Node 22, local PostgreSQL 16): format:check clean; lint clean; typecheck clean;
  npm test 499 passed (new: tests/unit/finance-money.test.ts, tests/unit/finance-boundaries.test.ts); npm run test:db 453
  passed (new: tests/integration/finance.test.ts, 20 tests; migrations test covers 0016 and 0017 and their down paths;
  admissions and enrollment suites pass unchanged); drizzle-kit check fine; npm run build compiled.
  Page smoke check on a scratch database (migrated, seeded twice: 3 heads and 5 structures both times, throwaway owner;
  dropped afterwards): /admin/fees (with and without archived), a head page, new structure (both steps) and a structure
  page all returned 200 with the demo rows and schedules; /admin/students 200; no errors in the dev server log.
Known bugs or incomplete work: fee amounts are DEMO until 00B (the meeting with Sir). NO manual browser check and NO real
  click-through of the forms (services are covered by database tests). Smoke check was as the owner only. No balances yet
  (Phase 16). The student page fee line was not smoke-checked with an enrolled student (the seed has none); database tests
  cover the listing.
Database migration status: 0000 to 0017.
Security/tenant-isolation checks: fees.configure is owner-only (unit test on role templates); accountant and principal can
  read but not change, teachers cannot read (database test); branch-limited readers see their branches only; another
  institute sees and changes nothing; the database refuses cross-pair, cross-tenant and mismatched targets, deletes and
  account changes; actions take no institute, branch or paise from the form and never log (unit test).
Next smallest task: open the pull request for Phase 15. Then 00B (real fee amounts) before 16A (invoices and balances).
Do not do yet: invoices, balances, payments, receipts, approvals (Phases 16, 17, 18, 27).
```

## Phase log

| Phase | Status             | Commit           | Date       | Notes                                                                               |
| ----- | ------------------ | ---------------- | ---------- | ----------------------------------------------------------------------------------- |
| 00    | Not started        |                  |            |                                                                                     |
| 01    | Complete           | PR #2, #3        | 2026-12-03 | Single project layout (ADR-0001), npm, Node 22. CI green, merged to main            |
| 02    | Complete (merged)  | PR #4            | 2026-12-03 | Dev role switch is temporary until Phase 06. Manual UI checks outstanding           |
| 03    | Complete           | PR #5            | 2026-12-03 | Drizzle chosen over Prisma (ADR-0002). Baseline migration only                      |
| 04    | Complete (merged)  | PR #7            | 2026-12-03 | Host-based tenancy (ADR-0003), pilot tenant seeded, branded shell                   |
| 05    | Complete (merged)  | PR #8            | 2026-12-03 | Better Auth + Drizzle (ADR-0004), no self sign-up, global users                     |
| 06    | Complete (merged)  | PR #9            | 2026-12-03 | Memberships, roles, permissions, audit log (ADR-0005). Dev role switch removed      |
| 07    | Complete (merged)  | PR #10           | 2026-12-04 | Branches, programs, branch scope (ADR-0006). Pilot arrangement is seed data only    |
| 08    | Complete (merged)  | PR #11           | 2026-12-04 | Configurable public website, everything closed by default (ADR-0007)                |
| 09    | Complete (merged)  | PR #12           | 2026-12-05 | Public enquiry and staff list, rate limits without Redis (ADR-0008)                 |
| 10    | Complete (merged)  | PR #14           | 2026-12-05 | Students, guardians, verified links (ADR-0009). Access = verified and not revoked   |
| 11    | Complete (merged)  | PR #15           | 2026-12-06 | Applications, duplicate review, admission numbers, enrollments (ADR-0010)           |
| 12    | Complete (merged)  | PR #17           | 2026-12-06 | Structure and seed (ADR-0011); screens, placement, copy sections (ADR-0012)         |
| 13    | Complete (merged)  | PR #18 to #27    | 2026-12-10 | Coaching courses, batches (ADR-0013); batch assignments, seats, screens (ADR-0014)  |
| 14    | Complete (merged)  | PR #28, #30, #31 | 2026-12-10 | Staff records (ADR-0015); assignments, canTeachGroup (ADR-0016); assignment screens |
| 15    | Complete (PR open) | next PR          | 2026-12-10 | Money, fee heads and structures, fee accounts (ADR-0017). Demo amounts until 00B    |
