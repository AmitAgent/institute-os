# Implementation status

Update this file at the end of every working session.

```text
Current phase: 23 - Homework and resources: DONE (23A.1, 23A.2, 23B.1, 23B.2). Phase 22 DONE (PR #51). Next: Phase 24.
Current branch: phase/23-homework-resources, built on phase/22-exams-marks (#51). Its PR targets MAIN directly (no
  stacked PRs); until #51 is merged it also contains Phase 22.
Roadmap: docs/implementation/EXECUTION_CHECKPOINTS.md has the checkpoint plan for ALL remaining phases and the session start and
  end procedure. Follow its "Ending a session" steps every time.
Phase 23 summary (ADR-0030): src/integrations/storage: StorageAdapter with S3Storage (S3-compatible private bucket,
  SigV4 presigned URLs written on node:crypto, checked against the AWS documentation example; no new dependency) and
  MockStorage (in memory, HMAC-signed expiring links served by /api/storage/mock). STORAGE_DRIVER=mock|s3 plus S3_*;
  staging/production refuse the mock. Upload type decided by bytes (PDF, PNG, JPEG, WebP, Office with extension),
  10 MB cap, safe names, keys tenants/<tenant>/<purpose>/<yyyy>/<mm>/<uuid>.<ext>. Migration 0032 stored_files (never
  changes); 0033 learning_items (kind homework|resource, draft → published → archived, published frozen, publish needs
  an audience) and resource_assignments (section or batch of the item's branch-program). Keys homework.read,
  homework.manage (teacher: only groups they teach), homework.review (principal, coordinator: their branches).
  Guardians see published items via links allowing "homework" (notice resolver reused, per child). File downloads
  check the rules, audit file.downloaded and redirect to a five-minute signed link. Screens /admin/homework (list,
  new with upload, item with publish/archive/file), /parent/homework.
Commands/tests run and results (this session, PostgreSQL 16 in docker): format:check clean; lint clean (0 warnings);
  typecheck clean; npm test 615 passed; npm run test:db 571 passed (24 files; phase23: 12 tests: storage prefix and
  refusals, cross-tenant links, audience matrix, teacher scope, staff read rules, DB freezes, disguised file refused,
  signed-in parent download); drizzle-kit check fine; npm run build compiled. NOT RUN: a browser smoke of the new
  screens (Phases 22-23); no real bucket was used (mock only).
Known bugs or incomplete work: GATE G1 NOT RUN. MANUAL CHECK ON A REAL PHONE NOT DONE (Phases 16-23). NO STORAGE
  ACCOUNT: the mock loses files on restart. No virus scanning. No student portal (services ready). An object stored
  for an item whose database write then fails stays unreferenced in the bucket. Existing institutes' roles do not get
  exams.* / homework.* automatically (add-only sync; use npm run access).
Database migration status: 0000 to 0033.
Security/tenant-isolation checks: no public bucket path in code; keys carry the tenant prefix (checked in the database
  and before signing); every download checks item visibility (staff scope or guardian link) first; foreign ids 404.
Next smallest task: 24A.1 timetable model and conflict detection (src/modules/timetable/conflicts.ts already drafted
  on the next branch).
Do not do yet: approvals (Phase 27).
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
| 18    | Complete (merged)  | PR #43, #45      | 2026-12-11 | Receipts, PDF, finance reports (ADR-0021 to 0023)                                   |
| 19    | Complete (PR open) | PR #44 to #48    | 2026-12-11 | Guardian sign-in, child access layer, parent receipts (ADR-0024 to 0026)            |
| 20    | Complete (PR open) | PR #49           | 2026-12-11 | Attendance sessions, marks, corrections, owner view (ADR-0027). Gate G1 not run     |
| 21    | Complete (PR open) | PR #50           | 2026-12-11 | Notices, audiences, parent attendance, notification preferences (ADR-0028)          |
| 22    | Complete (PR open) | PR #51           | 2026-12-12 | Grade scales, exams, marks, states, separate approver, corrections (ADR-0029)       |
| 23    | Complete (PR open) | next PR          | 2026-12-12 | Private storage, homework and resources, parent view and downloads (ADR-0030)       |
