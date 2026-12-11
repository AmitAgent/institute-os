# Implementation status

Update this file at the end of every working session.

```text
Current phase: 20 - Attendance MVP: DONE (20A.1, 20A.2, 20B). Phase 19 DONE. Next: Phase 21 (parent attendance, notices).
Current branch: phase/20-attendance-mvp, built on phase/19b-parent-receipts (#48). Its PR targets MAIN directly (no
  stacked PRs). Until #47 and #48 are merged, the Phase 20 PR also contains 19A.2 and 19B; merge in any order.
Roadmap: docs/implementation/EXECUTION_CHECKPOINTS.md has the checkpoint plan for ALL remaining phases and the session start and
  end procedure. Follow its "Ending a session" steps every time.
Phase 20 summary (ADR-0027): migration 0026 attendance_sessions (one section or batch, date, label; unique),
  attendance_records (per enrollment; composite keys stop school/coaching mixing), attendance_corrections (insert
  only). Triggers: nothing deleted; submitted sessions frozen; a submitted mark changes only with a matching
  correction row. Marking = attendance.manage + canTeachGroup on the session date (the owner does not mark).
  New keys attendance.review (owner view; owner, principal, coordinator templates) and attendance.correct (owner
  only). Screens: /admin/attendance (open register, recent registers, submitted list with date and branch filter),
  /admin/attendance/sessions/{id} (mobile register: mark all present, save draft, submit; correction form and
  history).
Commands/tests run and results (this session, Node 26.12 locally (engines say 22), PostgreSQL 16 in docker): format:check
  clean; lint clean (0 warnings); typecheck clean; npm test 562 passed; npm run test:db 528 passed (21 files; new
  attendance file: raw-SQL refusals, scope matrix incl. ended assignment and other institute, draft vs submitted,
  batch roster, corrections, owner list); drizzle-kit check fine; npm run build compiled. Smoke with next start
  on a throwaway database: teacher opens a register (future date refused), saves a draft, incomplete submit
  refused, submit, re-edit refused; owner reads it, correction without reason refused, correction saved with
  history and audit row; teacher posting a correction redirected; parent on staff route redirected; malformed 404.
Known bugs or incomplete work: GATE G1 NOT RUN (manual mobile and desktop pass, Hostinger staging test, backup and
  restore drill, secrets and real-data scan): it needs a person and the hosting account. MANUAL CHECK ON A REAL
  PHONE NOT DONE (Phases 16-20). Attendance roster for a past date uses today's roster (ADR-0027). Existing
  institutes' principal and coordinator roles do not get attendance.review automatically (add-only sync).
  NO EMAIL PROVIDER. Hindi wording waits for Sir. Receipt look and number format still to confirm (00B).
Database migration status: 0000 to 0026.
Security/tenant-isolation checks: marking needs teacher scope on the session date; reads need teaching scope or
  attendance.review in the branch; corrections need attendance.correct and the branch; foreign ids give 404/null.
Next smallest task: Phase 21 first checkpoint (21A.1 notices and audience resolution).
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
| 18    | Complete (merged)  | PR #43, #45      | 2026-12-11 | Receipts, PDF, finance reports (ADR-0021 to 0023)                                   |
| 19    | Complete (PR open) | PR #44 to #48    | 2026-12-11 | Guardian sign-in, child access layer, parent receipts (ADR-0024 to 0026)            |
| 20    | Complete (PR open) | next PR          | 2026-12-11 | Attendance sessions, marks, corrections, owner view (ADR-0027). Gate G1 not run     |
