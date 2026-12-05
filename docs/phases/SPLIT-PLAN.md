# Split plan: Phases 10 to 38 in small sessions

Goal: finish one **part** in one Claude session (also on the free plan).
This file only cuts the existing phase briefs into smaller parts. It does not change their scope.
If this file and a phase brief disagree, the phase brief and the README win.

## Rules

1. One phase = one branch (`phase/NN-name`). One part = one commit. Push after every part.
2. Open the pull request only after the **last** part of the phase.
3. Each part must be small: one migration, or one service with its screens, plus its tests. Never both a big migration and big screens.
4. Every part runs lint, type-check, unit tests and build. The full checks (README §38.4) are done in the last part.
5. At the end of every part, update `docs/implementation/STATUS.md` with "Next part: NNX".
6. A part that needs a real decision from Sir or a paid service is marked **Needs first**. Do not start it before that is answered. If it is not answered, use the safe default written here and record it.
7. If a part finishes fast, you may do the next part in the same session. If it runs long, stop, commit what passes, and write what is left in STATUS.md.

## Prompt to paste at the start of each session

```text
Clone AmitAgent/institute-os. Read README.md, docs/architecture/, docs/implementation/STATUS.md,
docs/phases/phase-NN-*.md and docs/phases/SPLIT-PLAN.md.
Do ONLY part NNX from the split plan. Do not do other parts or later phases.
Do not ask questions: use the safe defaults and list them at the end.
Give a short plan first, then implement with tests, run lint, type-check, tests and build,
update STATUS.md with the next part, and give a commit message. Never claim a test passed unless you ran it.
```

---

## Phase 10: Student identity and guardian links (5 parts)

- **10A** Database and permissions, no screens. Migration with `students`, `guardians`, `student_guardians`; link unique on (tenant, student, guardian); phone never unique. New permission keys, including one for verifying links. ADR and down path. Fix STATUS.md (Phase 09 is merged).
- **10B** Student service and screens: create, list, view, edit. Audit. No names or phones in logs.
- **10C** Guardian service and screens: create, list, view, edit, contact preferences.
- **10D** Create links from either detail page. New links are always "unverified". Many-to-many. Cross-tenant link is rejected.
- **10E** Verify and revoke (with reason, audited, own permission). One function `hasVerifiedAccess()` that is true only for verified, non-revoked links. Full common checks, docs, PR.

Needs first: field list (safe default: student = full name, optional date of birth, status; guardian = full name, phone, optional email).

## Phase 11: Admissions and enrollment (4 parts)

- **11A** Migration: applications, document checklist, enrollments, enrollment history. Safe admission-number generator per tenant. No screens.
- **11B** Convert an enquiry to an application. Application list and detail screens.
- **11C** Duplicate check: list possible matches for manual review. Never merge automatically.
- **11D** Choose branch and program, owner approval where policy needs it, activate enrollment, write history. Full checks, PR.

Needs first: admission number format (default: `ACI-<year>-<5 digits>`). Documents are checklist and status only. File upload waits for storage in 23A.

## Phase 12: School academic structure (3 parts)

- **12A** Migration and seed: academic years, classes, sections, subjects (Classes 1 to 10 as editable data).
- **12B** Admin screens for years, classes, sections, subjects.
- **12C** Place a school enrollment into a year, class and section. Full checks, PR.

Needs first: real class and section list (default: Classes 1 to 10, sections A to C). Year starts in April.

## Phase 13: Coaching courses and batches (2 parts)

- **13A** Migration and screens for courses and batches, with structured schedule data.
- **13B** Assign an enrollment to one or more batches, with history. Full checks, PR.

Needs first: real courses, timings, capacity (default: placeholders marked as demo data).

## Phase 14: Staff and teacher profiles (2 parts)

- **14A** Staff table, profile screens, list. Optional link to a user account.
- **14B** Staff assignments and teacher assignments. Replace the Phase 12 placeholders. Full checks, PR.

## Phase 15: Fee structures and accounts (2 parts)

- **15A** Fee heads and fee structures (paise, any frequency) with screens.
- **15B** One fee account per enrollment, created at activation. Full checks, PR.

Needs first: real fee categories and amounts from Sir (default: demo amounts only, clearly marked).

## Phase 16: Invoices and balances (2 parts)

- **16A** Tables, generate an invoice for an account and period, no duplicates, balance calculation.
- **16B** Cancel by reversal entry, invoice list and detail screens. Full checks, PR.

Needs first: rounding rule (default: whole paise, no rounding of fractions) and India time zone.

## Phase 17: Payment recording and allocation (3 parts)

- **17A** Payments table, manual recording (cash, UPI, bank), idempotency key.
- **17B** Allocation across invoices, advance remainder, database checks (allocated cannot exceed paid).
- **17C** Reversal entries, payment screens. Full checks, PR.

Needs first: combined or separate payments across enrollments (default: ledgers stay separate, one payment may be split).

## Phase 18: Receipts and finance reports (2 parts)

- **18A** Receipts table, number per tenant, PDF on demand, permission-checked download with audit.
- **18B** Reports: daily and monthly collections, outstanding, payment method. Full checks, PR.

Needs first: receipt look and number format, Hindi font for PDF.

## Phase 19: Parent portal MVP (3 parts)

- **19A** Login decision (ADR) and guardian account link. Default: password with a setup link sent by staff. Phone OTP later.
- **19B** Child switcher, read-only profile, authorised enrollments, fee status. Access checked on the server every request.
- **19C** Receipt download, mobile and Hindi-friendly layout. Full checks, PR.

## Phase 20: Attendance MVP (3 parts)

- **20A** Migration and screens to create a session and mark attendance as a draft.
- **20B** Submit, then corrections with a mandatory reason.
- **20C** Owner view of submitted attendance. Full checks, PR.

Needs first: who approves corrections (default: owner).

## Phase 21: Parent attendance and notices (3 parts)

- **21A** Parent attendance history per authorised enrollment.
- **21B** Notices and audiences with staff screens (draft, publish, expire).
- **21C** Guardian notification preferences, stored only. Full checks, PR.

## Phase 22: Examinations and marks (3 parts)

- **22A** Migration and screens: grade scale, examinations, exam subjects.
- **22B** Marks entry by assigned teacher, percentage and grade calculation, absent is not zero.
- **22C** States (draft, submitted, in review, published), separate approver, correction history. Full checks, PR.

Needs first: grading scale and pass rules.

## Phase 23: Homework and resources (3 parts, the brief itself asks for a split)

- **23A** Private storage adapter, tenant-prefixed keys, short-lived signed links after a permission check. No tables for homework yet.
- **23B** Tables for homework, resources and audiences. Upload validation (type, size, safe name). Staff screens.
- **23C** Guardians see permitted items in the parent portal. Full checks, PR.

Needs first: storage provider choice (default: Cloudflare R2 free tier, check current terms). Student portal is out of scope.

## Phase 24: Timetable and syllabus (3 parts)

- **24A** Classrooms, timetable slots and sessions, with screens.
- **24B** Conflict detection (teacher, classroom, group) before publishing.
- **24C** Syllabus units and lesson progress. Full checks, PR.

## Phase 25: WhatsApp receipt delivery (4 parts)

- **25A** Provider adapter, mock provider, tables for jobs, deliveries, templates.
- **25B** Job runner for cron: safe claim, retry with backoff, maximum attempts.
- **25C** Hook receipt creation to a job. Consent check before every send. A failed message never touches the payment.
- **25D** Webhook with signature check, delivery states, manual resend, usage count. Full checks, PR.

Needs first: WhatsApp business account and consent records. Test with the mock only.

## Phase 26: Notification centre (3 parts)

- **26A** Preferences order (institute then guardian), opt-out, quiet hours.
- **26B** Message templates, event types, email channel.
- **26C** Delivery history screen, fee reminders built but disabled. Full checks, PR.

Needs first: email provider and reminder wording.

## Phase 27: Tasks and approvals (3 parts)

- **27A** Tasks: tables, create, assign, status, completion note.
- **27B** Temporary permissions with expiry and revoke, checked on every request.
- **27C** Approval engine with one use: changing a fee structure. Full checks, PR.

## Phase 28: Owner dashboard (2 parts)

- **28A** Branch and program filter, student and attendance metrics, each with date range and live or historical label.
- **28B** Finance metrics, pending approvals, drill-down links. Full checks, PR.

## Phase 29: AI CarryON settings and providers (3 parts)

- **29A** Workspace, channel settings, branding profile tables and screens.
- **29B** Text provider interface, mock provider, Grok adapter, budget check, usage log.
- **29C** CI rule: CarryON must not import ERP modules or tables. Full checks, PR.

## Phase 30: YouTube OAuth (3 parts)

- **30A** ADR (scopes, testing mode) and the connect flow with state check.
- **30B** Encrypted token storage, refresh, revoke on disconnect.
- **30C** Channel status and disconnect screens. Full checks, PR.

Needs first: Google Cloud project and channel owner access.

## Phase 31: Video metadata assistant (3 parts)

- **31A** Content project tables and form.
- **31B** Generate title, description, tags through the provider, schema validation, branding appended.
- **31C** Edit and approve screens, version history. Full checks, PR.

## Phase 32: Media upload and status (4 parts)

- **32A** Upload table and creation of the resumable session (backend).
- **32B** Browser sends bytes directly to YouTube, progress, resume.
- **32C** Completion check, processing status, idempotent retry (no duplicate video).
- **32D** Fallback: attach an existing video id from YouTube Studio. Full checks, PR.

## Phase 33: Thumbnail workflow (3 parts)

- **33A** Design brief generation through the text provider.
- **33B** Manual or template upload to private storage, versions, `ThumbnailProvider` interface.
- **33C** Approval, quality checklist, upload status. Full checks, PR.

## Phase 34: Live broadcast scheduling (3 parts)

- **34A** Live class form and table.
- **34B** Create or schedule the broadcast through the API and check the stream link.
- **34C** State screen and the written manual test with real OBS and YouTube Studio. Full checks, PR.

Needs first: channel enabled for live streaming.

## Phase 35: Live chat draft assistant (3 parts)

- **35A** Worker decision (ADR: small worker or coarse cron), tables, bounded polling with de-duplication, backoff and stop switch.
- **35B** Message classification (ignore, draft, escalate). Sensitive topics always escalate.
- **35C** Draft inbox: approve, edit, discard. Modes limited to ignore, draft, human approval. Limits and budget check. Full checks, PR.

## Phase 36: Transcripts, notes and quizzes (4 parts)

- **36A** Transcript source and transcription adapter, safe retry while the recording is not ready.
- **36B** Timestamps, chapters and study notes with source references.
- **36C** Quiz drafts.
- **36D** Teacher review and approval, publish to the ERP library only by explicit link. Full checks, PR.

Needs first: how to get audio or captions, and cost for Hindi and Hinglish.

## Phase 37: Shorts candidate workflow (4 parts)

- **37A** Suggest candidate segments from approved transcripts.
- **37B** Worker ADR and job claim mechanism.
- **37C** FFmpeg render to 9:16 with captions and branding.
- **37D** Preview, approval, upload through the Phase 32 path. Full checks, PR.

Needs first: where the source video file comes from and where the worker runs.

## Phase 38: Weekly AutoPilot (3 parts)

- **38A** Settings and tables, kept separate from the institute's own CarryON settings.
- **38B** Weekly scheduler, one run per workspace per week, stages, recorded failures.
- **38C** Owner approval before upload, disable and cancel behaviour, audit of enable and disable. Full checks, PR.

---

## Totals

29 phases (10 to 38) become 88 parts. Parts marked "Needs first" are the ones most likely to stop you, so ask Sir about those early.
