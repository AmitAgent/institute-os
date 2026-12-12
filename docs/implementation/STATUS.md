# Implementation status

Update this file at the end of every working session.

```text
Current phase: 25 - WhatsApp receipt delivery: DONE (25A.1, 25A.2, 25B.1, 25B.2) on the mock provider. Phases 22-24
  merged (PR #53, which contained #51 and #52; both closed). Next: Phase 26.
Current branch: phase/25-whatsapp-receipt-delivery, rebased on main after #53. Its PR targets MAIN (no stacked PRs).
Roadmap: docs/implementation/EXECUTION_CHECKPOINTS.md has the checkpoint plan for ALL remaining phases and the session start and
  end procedure. Follow its "Ending a session" steps every time.
Phase 25 summary (ADR-0032, docs/development/notifications.md): notification_jobs (idempotency key unique per institute,
  event, channel), bounded runner (SKIP LOCKED, 10 minute lease, backoff 1/5/30/120/720 minutes, defer without spending
  an attempt), POST /api/cron/jobs with CRON_SECRET. Provider interface: off (default), mock, Cloud API. recordPayment
  writes the receipt job in a savepoint of its own transaction (outbox): a queuing failure never blocks the payment.
  Consent gate before every send (verified + active link, may_receive_messages, fees access, guardian WhatsApp and fee
  preferences on); quiet hours defer in institute time. Deliveries move forward only (trigger); never store a phone
  number or text. Webhook POST /api/webhooks/whatsapp checks X-Hub-Signature-256 on the raw body before parsing.
  Resend (messages.resend: owner, principal, accountant) queues a fresh audited job; refused while one waits or for a
  reversed payment. Usage this month (messages.usage: owner) on the admin home. Delivery list on the payment page.
  Migrations 0036, 0037.
Commands/tests run and results (this session, PostgreSQL 16 in docker): format:check clean; lint clean; typecheck
  clean; npm test 647 passed (54 files; whatsapp-webhook: forged, missing, wrong-key and tampered signatures refused
  before parsing, verify handshake, status parsing); npm run test:db 606 passed (26 files; phase25: 21 tests: one job
  per payment, consent matrix, provider crash leaves payment and receipt unchanged and never sends twice, give-up,
  quiet-hours deferral, missing template, queuing failure still records the payment, cross-tenant job, forward-only
  states, resend permission and audit, usage scope); npm run build compiled. NOT RUN: a browser smoke of the new screens
  (Phases 22-25).
Known bugs or incomplete work: GATE G1 NOT RUN. MANUAL CHECK ON A REAL PHONE NOT DONE (Phases 16-25). NO WHATSAPP
  BUSINESS ACCOUNT, TEMPLATE OR CREDENTIALS (mock only; nothing is sent with the default driver "off"). NO STORAGE
  ACCOUNT. Hostinger cron limits unconfirmed. Existing institutes' non-owner roles do not get messages.resend
  automatically (add-only sync; use npm run access).
Database migration status: 0000 to 0037.
Security/tenant-isolation checks: jobs and deliveries carry tenant with composite foreign keys; the handler reads the
  payment only within the job's institute (a foreign job gives up as payment_missing); resend, delivery list and usage
  are tenant- and branch-scoped; webhook matches only on the provider's globally unique message id.
Next smallest task: 26A institute-level notification settings and the precedence resolver.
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
| 25    | Complete (PR open) | next PR          | 2026-12-12 | Jobs, WhatsApp receipts, consent gate, webhook, resend, usage (ADR-0032). Mock only |
