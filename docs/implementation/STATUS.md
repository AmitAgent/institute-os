# Implementation status

Update this file at the end of every working session.

```text
Current phase: 19 - Parent portal MVP: DONE (19A.1, 19A.2, 19B). Phases 16, 17, 18 DONE. Next: Phase 20 (attendance).
Current branch: phase/19b-parent-receipts, built on phase/19a2-to-main (#47). Its PR targets MAIN directly (no more
  stacked PRs: they lost work twice when merged quickly). Until #47 is merged, the 19B PR also contains 19A.2; merge
  in either order.
Roadmap: docs/implementation/EXECUTION_CHECKPOINTS.md has the checkpoint plan for ALL remaining phases and the session start and
  end procedure. Follow its "Ending a session" steps every time.
Phase 19 summary: guardian email + password sign-in (ADR-0024, the user's choice); child access layer
  src/modules/parent-portal (ADR-0025); 19B (ADR-0026): parent receipt list and audited download through the layer
  (route /parent/children/{studentId}/receipts/{paymentId}), staff "Hide from parents / Show to parents" on the
  student page, mobile-first card layout, Devanagari font stack and Hindi line height, Hindi wording plan (message
  bundle for the parent portal, waiting for Sir's wording).
Commands/tests run and results (this session, Node 26.12 locally (engines say 22), PostgreSQL 16 in docker): format:check
  clean; lint clean (0 warnings); typecheck clean; npm test 552 passed; npm run test:db 513 passed (20 files; new
  parent receipt matrix: own receipt + audit actor, void listed, another family via either child id, hidden
  program, fees-off link, unknown, malformed, staff owner -> null with no audit row, teacher refused);
  drizzle-kit check fine; npm run build compiled. Smoke with next start: parent sees and downloads own receipt
  (200, application/pdf attachment); other family's payment via own or their child id 404; malformed 404; signed
  out 307; staff on parent route 404; student page shows visibility and the hide button; one parent audit row.
Known bugs or incomplete work: MANUAL CHECK ON A REAL PHONE NOT DONE (Phases 16-19). NO EMAIL PROVIDER (guardian setup
  links only printed in local development). Hindi interface wording waits for Sir. Receipt look and number format
  still to confirm (00B).
Database migration status: 0000 to 0025 (19B adds none).
Security/tenant-isolation checks: parent pages read only through the parent-portal layer; unchecked receipt loader
  callable only by finance and the parent download, after the list check (unit test); all foreign ids identical 404.
Next smallest task: Phase 20 first checkpoint (attendance MVP); read its brief and "Needs first" before code.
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
