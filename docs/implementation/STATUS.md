# Implementation status

Update this file at the end of every working session.

```text
Current phase: 19 - Parent portal MVP: IN PROGRESS (19A.1 done). Phases 16, 17 and 18 DONE.
Current branch: phase/19a-guardian-access, stacked on phase/18-receipts-finance-reports (#43) -> phase/16b-invoice-
  screens (#38). Merge #43, then #38 into main, then this one (retarget to main if GitHub does not).
  Why #43 exists: #39 was merged before #40, so Phase 18 never reached #38's branch; #43 carries it (same content as
  phase/18b-finance-reports, which CI passed).
Roadmap: docs/implementation/EXECUTION_CHECKPOINTS.md has the checkpoint plan for ALL remaining phases and the session start and
  end procedure. Follow its "Ending a session" steps every time.
Completed in 19A.1 (ADR-0024; the user chose email + password on 2026-12-11): migration 0024 guardians.membership_id
  (composite FK to tenant_memberships, unique per membership); permission guardians.portal (owner, principal);
  checked membership services grantParentPortalMembership / removeParentPortalMembership (never reactivate a removed
  membership); src/modules/students/portal-access.ts (create: verified guardian only, account found or created
  without a password, parent role only, setup link = password-reset link; revoke: unlink, drop parent role, revoke
  membership if no role left; both audited, email never in the audit log); createPortalAccounts in users.ts; guardian
  page "Parent portal" section; /admin redirects parent-only members to /parent.
Commands/tests run and results (this session, Node 26.12 locally (engines say 22), PostgreSQL 16 in docker): format:check
  clean; lint clean (0 warnings); typecheck clean; npm test 544 passed; npm run test:db 510 passed (20 files, new
  guardian-portal suite: real Better Auth on a throwaway database - setup link, password, sign-in, parent-only
  permissions, verified-only, permission and institute checks, removed-membership and shared-email refusals,
  teacher-parent, revocation, enumeration-safe sign-in and reset); drizzle-kit check fine; npm run build compiled.
  Smoke with next start on a scratch database: guardian page shows "Signs in as ..."; guardian sign-in 401 before
  setup; setup link from the dev mailer -> password 200 -> sign-in 200; /admin, /admin/fees, /admin/students,
  /admin/guardians all 307 to /parent; /parent 200; only permission portal.parent.access; staff receipt route 403.
Known bugs or incomplete work: NO EMAIL PROVIDER - setup links are only printed in local development, so guardians
  cannot get their link in production until one is chosen (open since ADR-0004). /parent shows no child data yet
  (19A.2). Manual mobile check of Phase 16-19 screens outstanding. Receipt look and number format still to confirm (00B).
Database migration status: 0000 to 0024.
Security/tenant-isolation checks: guardian accounts get only portal.parent.access; staff pages and APIs refuse them;
  other institutes refused; unverified or revoked links cannot get access; removed memberships never reactivated.
Next smallest task: 19A.2 (child access layer and read-only views: one server function deriving the guardian's
  children from guardians.membership_id and verified links on every request; full A-cannot-see-B matrix).
Do not do yet: approvals (Phase 27), WhatsApp delivery (Phase 25).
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
| 15    | Complete (merged)  | PR #34           | 2026-12-10 | Money, fee heads and structures, fee accounts (ADR-0017). Demo amounts until 00B    |
| 16    | Complete (PR open) | PR #37, #38      | 2026-12-11 | Invoices, balance (ADR-0018); cancellation by reversal, revisions, screens (0019)   |
| 17    | Complete (PR open) | next PR          | 2026-12-11 | Payments, allocations, reversals, screens (ADR-0020). Split across accounts default |
