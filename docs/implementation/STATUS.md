# Implementation status

Update this file at the end of every working session.

```text
Current phase: 26 - Notification centre: DONE (26A, 26B) on mock providers. Phase 25 DONE (PR #54 open).
  Next: Phase 27.
Current branch: phase/26-notification-centre, built on phase/25-whatsapp-receipt-delivery (#54). Its PR targets MAIN
  directly (no stacked PRs); until #54 is merged it also contains it.
Roadmap: docs/implementation/EXECUTION_CHECKPOINTS.md has the checkpoint plan for ALL remaining phases and the session start and
  end procedure. Follow its "Ending a session" steps every time.
Phase 26 summary (ADR-0033, docs/development/notifications.md): resolveDelivery is the only place that decides send /
  skip / defer: opt-out first, reminder approval, institute event x channel switch, guardian link (verified, active,
  consent, area), guardian channel and kind, then quiet hours (institute's AND guardian's; deferred, never dropped).
  notification_settings, notification_event_channels, notification_opt_outs (never deleted, only withdrawn once).
  Events receipt, notice, absence, reminder; channels whatsapp, email. Email behind src/integrations/email (off, mock),
  separate from the auth Mailer; address = parent-portal sign-in email. Receipt jobs only for enabled channels. Fee
  reminders built and OFF: need owner approval (audited) and a switch; cron queues one per overdue invoice, channel and
  week; approval re-checked at send time. /admin/messages (settings, reminders, opt-outs), /admin/messages/history
  (failures and retries, branch-scoped), opt-out on the guardian page. Keys messages.read (owner, principal,
  accountant), messages.manage (owner). Migration 0038.
Commands/tests run and results (this session, PostgreSQL 16 in docker): format:check clean; lint clean; typecheck
  clean; npm test 663 passed (resolver matrix, email driver, handler registry, auth Mailer unchanged); npm run test:db
  614 passed (phase25 file now also holds 26A and 26B: opt-out blocks every channel and is only withdrawn, institute
  switch beats a guardian, institute quiet hours defer, email receipt to the portal email and no_email failure,
  reminders off until approved and switched on and re-checked at send time, history scope; migrations 0038 down path
  applies); drizzle-kit check fine; npm run build compiled. NOT RUN: browser smoke of the new screens (Phases 22-26).
Known bugs or incomplete work: GATE G1 NOT RUN. MANUAL CHECK ON A REAL PHONE NOT DONE (Phases 16-26). NO WHATSAPP
  BUSINESS ACCOUNT, NO EMAIL PROVIDER (mock only; both default off). Reminder wording needs the owner's sign-off. Absence
  and notice messages have event types and switches but no sender yet. Resend covers WhatsApp only. Existing
  institutes' non-owner roles do not get messages.* automatically (add-only sync; use npm run access).
Database migration status: 0000 to 0038.
Security/tenant-isolation checks: settings, switches and opt-outs carry tenant (opt-outs tied to the guardian by a
  composite key); every reader and writer is permission-checked and tenant-scoped; history is branch-scoped; nothing
  stores or logs an address or a message body.
Next smallest task: 27A.1 tasks table, create, assign, status and completion note.
Do not do yet: CarryON (Phase 29 onwards).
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
| 22    | Complete (merged)  | PR #53           | 2026-12-12 | Grade scales, exams, marks, states, separate approver, corrections (ADR-0029)       |
| 23    | Complete (merged)  | PR #53           | 2026-12-12 | Private storage, homework and resources, parent view and downloads (ADR-0030)       |
| 24    | Complete (merged)  | PR #53           | 2026-12-12 | Timetable with clash checks, syllabus units, lesson progress (ADR-0031)             |
| 25    | Complete (PR open) | PR #54           | 2026-12-12 | Jobs, WhatsApp receipts, consent gate, webhook, resend, usage (ADR-0032). Mock only |
| 26    | Complete (PR open) | next PR          | 2026-12-12 | Resolver, settings, opt-outs, email channel, reminders (off), history (ADR-0033)    |
