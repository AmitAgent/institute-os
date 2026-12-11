# Implementation status

Update this file at the end of every working session.

```text
Current phase: 21 - Parent attendance and notices: DONE (21A.1, 21A.2, 21B). Phase 20 DONE (PR #49). Next: Phase 22.
Current branch: phase/21-parent-attendance-notices, built on phase/20-attendance-mvp (#49). Its PR targets MAIN directly
  (no stacked PRs). Until #47, #48 and #49 are merged, the Phase 21 PR also contains them; merge in any order.
Roadmap: docs/implementation/EXECUTION_CHECKPOINTS.md has the checkpoint plan for ALL remaining phases and the session start and
  end procedure. Follow its "Ending a session" steps every time.
Phase 21 summary (ADR-0028): migration 0027 notices (draft/published/expired, scheduled start, optional end) and
  notice_audiences (institute, branch, program, class, section, batch, named guardian); triggers: never deleted,
  publish needs an audience, published notices and audiences frozen except expiring. listNoticesForGuardian
  resolves on the server from verified active links that allow notices, visible active enrollments, current
  placements and open batch assignments. New keys notices.read and notices.manage (owner, principal, coordinator;
  branch-limited staff only target and see their branches). Migration 0028 guardian_notification_preferences,
  STORED ONLY; defaults: every channel off, notices/attendance/fees on, quiet 21:00-07:00. Screens: /admin/notices
  (list, new, edit, publish now or later, expire); parent /parent/attendance, /parent/children/{id}/attendance (60
  days, submitted only), /parent/notices, /parent/preferences.
Commands/tests run and results (this session, Node 26.12 locally (engines say 22), PostgreSQL 16 in docker): format:check
  clean; lint clean (0 warnings); typecheck clean; npm test 578 passed; npm run test:db 542 passed (22 files; new
  phase21 file: audience matrix for every kind, drafts/scheduled/ended/expired hidden, unverified/revoked/no-notices
  link, hidden/withdrawn enrollment, ended batch assignment, tenant isolation, database refusals, branch-limited
  staff, parent attendance by changed id, corrections shown, preferences defaults/save/audit/refusals);
  drizzle-kit check fine; npm run build compiled. Smoke with next start on a throwaway database: owner creates,
  publishes and expires a notice through the forms (audit rows); teacher on /admin/notices redirected; parent sees
  only the notice for their child's section, their child's submitted attendance (corrected mark shown), 404 for
  another child; preferences show defaults, save, refuse equal quiet hours; owner (not a guardian) 404.
Known bugs or incomplete work: GATE G1 NOT RUN (needs a person and the hosting account). MANUAL CHECK ON A REAL PHONE
  NOT DONE (Phases 16-21). No notice types yet (title and body only) until the institute names them. Preferences
  are not used for sending until Phase 25. Existing institutes' principal and coordinator roles do not get the new
  attendance.review / notices.* keys automatically (add-only sync). NO EMAIL PROVIDER. Hindi wording waits for Sir.
Database migration status: 0000 to 0028.
Security/tenant-isolation checks: notice audiences resolved only on the server from the session's guardian; drafts,
  scheduled and expired notices never reach a guardian; parent attendance only through the child access layer;
  all foreign ids give null/404.
Next smallest task: Phase 22 first checkpoint (22A.1 grade scales and examination setup); read "Needs first".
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
| 20    | Complete (PR open) | PR #49           | 2026-12-11 | Attendance sessions, marks, corrections, owner view (ADR-0027). Gate G1 not run     |
| 21    | Complete (PR open) | next PR          | 2026-12-11 | Notices, audiences, parent attendance, notification preferences (ADR-0028)          |
