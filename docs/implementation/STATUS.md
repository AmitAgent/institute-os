# Implementation status

Update this file at the end of every working session.

```text
Current phase: 24 - Timetable and syllabus: DONE (24A.1, 24A.2, 24B). Phase 23 DONE (PR #52), Phase 22 DONE (PR #51).
  Next: Phase 25.
Current branch: phase/24-timetable-syllabus, built on phase/23-homework-resources (#52) and phase/22-exams-marks (#51).
  Its PR targets MAIN directly (no stacked PRs); until #51 and #52 are merged it also contains them.
Roadmap: docs/implementation/EXECUTION_CHECKPOINTS.md has the checkpoint plan for ALL remaining phases and the session start and
  end procedure. Follow its "Ending a session" steps every time.
Phase 24 summary (ADR-0031): one weekly slot model, timetable_slots (section XOR batch, weekday, times, optional
  subject, teacher, room, period; draft -> published -> retired). coaching_batch_slots (13A) unchanged; "copy the
  batch's schedule" reads it into drafts. Periods (timetable_sessions) and classrooms are per-branch data, so pilot
  period lengths need no code. Clash = same weekday, strictly overlapping times (touching is fine), and the same teacher
  (any branch), room or group: a pure function for messages, and a trigger (per-institute advisory lock, no
  btree_gist) that refuses publishing a clash. Publishing a group is refused while any clash exists; the message names
  each one. A slot's teacher must hold the class (and subject) assignment. Migration 0034 timetable, 0035
  syllabus_units + lesson_progress (one row per unit and group, never deleted, audited). Keys timetable.read,
  timetable.manage (principal, coordinator), syllabus.manage (principal, coordinator), syllabus.progress (teacher:
  only as the group's subject teacher for that subject). Screens /admin/timetable, /admin/timetable/{group},
  /admin/timetable/{group}/progress, /admin/timetable/syllabus.
Commands/tests run and results (this session, PostgreSQL 16 in docker): format:check clean; lint clean (0 warnings);
  typecheck clean; npm test 629 passed; npm run test:db 585 passed (25 files; phase24: 14 tests: cross-branch teacher
  double booking, touching and identical times, room and group clashes, DB publish guard, frozen published slots,
  read scope, batch copy, editor choices, named clash message, unit and progress scope matrix, never-deleted progress;
  migrations: down files 0035..0000 apply); drizzle-kit check fine; npm run build compiled. NOT RUN: a browser smoke of
  the new screens (Phases 22-24).
Known bugs or incomplete work: GATE G1 NOT RUN. MANUAL CHECK ON A REAL PHONE NOT DONE (Phases 16-24). NO STORAGE
  ACCOUNT (mock only). No virus scanning. No student portal. Holidays, substitutions and teacher availability are out of
  Phase 24. Existing institutes' roles do not get exams.* / homework.* / timetable.* / syllabus.* automatically (add-only
  sync; use npm run access).
Database migration status: 0000 to 0035.
Security/tenant-isolation checks: every slot, room, period, unit and progress row carries tenant and is tied to its
  branch and branch-program by composite foreign keys or a trigger; foreign groups and ids return null or 404.
Next smallest task: 25A.1 notification_jobs and the bounded runner (ADR draft ready).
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
| 23    | Complete (PR open) | PR #52           | 2026-12-12 | Private storage, homework and resources, parent view and downloads (ADR-0030)       |
| 24    | Complete (PR open) | next PR          | 2026-12-12 | Timetable with clash checks, syllabus units, lesson progress (ADR-0031)             |
