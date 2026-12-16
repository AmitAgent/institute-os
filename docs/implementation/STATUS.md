# Implementation status

Update this file at the end of every working session.

```text
Current phase: 35 - Live chat draft assistant: DONE against mocked YouTube and AI. Phases 31-35 built 2026-12-16 at the
  user's request ("complete till phase 35"), one branch and one PR against main.
Current branch: phase/31-35-carryon-publishing (from main after Phase 30, #61).
Roadmap: docs/implementation/EXECUTION_CHECKPOINTS.md has the checkpoint plan for ALL remaining phases and the session start and
  end procedure. Follow its "Ending a session" steps every time.
Phase 31 (ADR-0038): content projects (long form, Short, live), AI metadata with versions, edits, review, approval;
  branding block appended; nothing published without approved metadata.
Phase 32 (ADR-0039): direct resumable upload browser -> YouTube (server never holds the file; session URI encrypted),
  pause and resume, attach an existing video, processing status by cron. "Add publishing access" scope upgrade.
Phase 33 (ADR-0040): AI thumbnail briefs, uploaded PNG/JPEG checked for size and shape, checklist approval, send to
  YouTube. No image generation provider yet (interface only).
Phase 34 (ADR-0041): live classes from approved metadata with confirmation: broadcast, bind to the OBS stream setting,
  verified association, YouTube state, reschedule, cancel, thumbnail. Never reads a stream key or controls the stream.
Phase 35 (ADR-0042): chat polled on the one-minute cron within YouTube's interval, de-duplicated, back-off, stop switch;
  fixed-rule classification escalates fees, marks, attendance, personal, contact, abuse and prompt injection without
  AI; drafts use only the teacher's lesson context; modes ignore, draft only, human approval (no auto-reply anywhere);
  draft limit and budget; inbox approve, edit, discard; chat deleted after 7 days.
Commands/tests run and results: see the PR (format, lint, typecheck, unit, build, full integration suite).
Known bugs or incomplete work: GATE G1 NOT RUN. MANUAL CHECK ON A REAL PHONE AND DESKTOP NOT DONE (Phases 16-35). NO
  GOOGLE CLOUD PROJECT, NO xAI KEY (everything mock only). Direct upload CORS from a browser to Google is unconfirmed
  (ADR-0039 manual test). The OBS test (docs/manual-tests/phase-34-live-broadcast.md) is not run. No image provider.
Database migration status: 0000 to 0049 (0045 content projects, 0046 uploads, 0047 thumbnails, 0048 live broadcasts,
  0049 live chat). Down files in drizzle/down.
Security/tenant-isolation checks: every new row keyed (tenant_id, ...) with composite foreign keys; services take the
  institute from the access context; CarryON boundary allows only CarryON tables; chat text never reaches AI when it
  touches sensitive topics; nothing is posted to YouTube chat without a person.
Next smallest task: review and merge the Phases 31-35 PR; then Gate G1, a real Google project and the manual tests.
Do not do yet: Phase 36 onwards until asked. Real AI or YouTube credentials before Gate G1.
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
| 26    | Complete (PR open) | PR #55           | 2026-12-12 | Resolver, settings, opt-outs, email channel, reminders (off), history (ADR-0033)    |
| 27    | Complete (PR open) | PR #56           | 2026-12-12 | Tasks, temporary grants, approval engine with fee changes (ADR-0034)                |
| 28    | Complete (PR open) | PR #57           | 2026-12-12 | Owner dashboard: students, attendance, fees = 18B reports, waiting work (ADR-0035)  |
| 29    | Complete (PR open) | PR #60           | 2026-12-12 | CarryON workspace, settings, boundary in CI, providers, budget guard (ADR-0036)     |
| 30    | Complete (merged)  | PR #61           | 2026-12-12 | YouTube OAuth with PKCE, encrypted tokens, refresh, revoke on disconnect (0037)     |
| 31    | Complete (PR open) | next PR          | 2026-12-16 | Content projects, AI metadata, versions, review and approval (ADR-0038)             |
| 32    | Complete (PR open) | next PR          | 2026-12-16 | Direct resumable upload, processing status (ADR-0039). CORS manual test outstanding |
| 33    | Complete (PR open) | next PR          | 2026-12-16 | Thumbnail briefs, checks, checklist approval, send (ADR-0040)                       |
| 34    | Complete (PR open) | next PR          | 2026-12-16 | Live scheduling, stream binding, state (ADR-0041). OBS manual test outstanding      |
| 35    | Complete (PR open) | next PR          | 2026-12-16 | Live chat classification, drafts, approval inbox, stop switch (ADR-0042)            |
