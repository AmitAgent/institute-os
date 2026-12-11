# Implementation status

Update this file at the end of every working session.

```text
Current phase: 19 - Parent portal MVP: IN PROGRESS (19A.1, 19A.2 done). Phases 16, 17 and 18 DONE.
Current branch: phase/19a2-child-access, stacked on phase/18-19a-to-main (#45, into main). Merge #45, then this one
  (retarget to main if GitHub does not).
  Why #45 exists: #38 was merged into main before #43 and #44 were merged into its stacked branches, so Phase 18 and
  19A.1 never reached main; #45 carries them (same content as phase/19a-guardian-access, which CI passed).
Roadmap: docs/implementation/EXECUTION_CHECKPOINTS.md has the checkpoint plan for ALL remaining phases and the session start and
  end procedure. Follow its "Ending a session" steps every time.
Completed in 19A.1 (ADR-0024): guardian email + password sign-in (the user's choice), guardians.membership_id,
  guardians.portal permission, parent role only, setup link = reset link, /admin redirects parents to /parent.
Completed in 19A.2 (ADR-0025): src/modules/parent-portal (listMyChildren, getMyChild, getMyChildFees) - guardian from
  context.membershipId, children from verified links, every request; any id not in the list -> null/404. Migration
  0025 student_enrollments.visible_to_guardians + setEnrollmentGuardianVisibility (enrollments.manage, audited).
  Pages /parent (children) and /parent/children/[studentId] (details, programs, fees when the link allows "fees").
Commands/tests run and results (this session, Node 26.12 locally (engines say 22), PostgreSQL 16 in docker): format:check
  clean; lint clean (0 warnings); typecheck clean; npm test 549 passed; npm run test:db 512 passed (20 files; new
  matrix: A vs B, shared child, unverified, revoked, unknown, malformed, other institute, staff owner sees none,
  teacher refused, link revoked and portal revoked with a stale context, fees-area off, hidden enrollment, fees
  follow cancellation and reversal); drizzle-kit check fine; npm run build compiled. Smoke with next start: parent
  setup -> sign-in; /parent lists only their child; child page shows details, program and fees matching the ledger
  (Rs 10,000 billed, Rs 100 paid, Rs 9,900 overdue); another family's, unknown and malformed ids all 404.
Known bugs or incomplete work: NO EMAIL PROVIDER (setup links only printed in local development). No staff button for
  the enrollment visibility flag yet (19B). Mobile and Hindi-friendly layout pass and receipt download for parents
  are 19B. Manual mobile check of Phase 16-19 screens outstanding. Receipt look and number format still to confirm.
Database migration status: 0000 to 0025.
Security/tenant-isolation checks: parent pages import only the parent-portal layer (unit test); guardian derived
  only from the session's membership; all foreign ids identical 404; layer never writes.
Next smallest task: 19B (parent receipt download through the access layer, mobile and Hindi-friendly layout,
  visibility toggle on the staff side, Phase 19 close-out).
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
