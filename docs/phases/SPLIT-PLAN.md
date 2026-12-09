# Split plan: every phase in two parts (78 parts)

Goal: finish one **part** in one Claude session (also on the free plan).
There are 39 phases (00 to 38). Each phase is cut into exactly two parts, **A** and **B**, so the plan has 78 parts.
**Update 2026-12-09:** parts that proved too large are cut further in `docs/implementation/EXECUTION_CHECKPOINTS.md` (78 checkpoints, same phase numbers and part letters, with numeric suffixes such as `17A.2`). That file is the execution plan and the session procedure; this file keeps the original two-part naming. Scope questions: the phase brief wins.

This file only cuts the existing phase briefs into smaller parts. It does not change their scope.
If this file and a phase brief disagree, the phase brief and the README win.

## Rules

1. One phase = one branch (`phase/NN-name`). One part = one commit. Push after every part.
2. Part **A** is the base: tables, services and their tests (and the first screens where the phase needs them). Part **B** finishes the phase: remaining screens or workflow, full checks, docs, pull request.
3. Open the pull request only after part **B**.
4. Every part runs lint, type-check, unit tests and build. The full checks (README §38.4) are done in part B.
5. At the end of every part, update `docs/implementation/STATUS.md` with "Next part: NNA" or "NNB".
6. A part that needs a real decision from Sir or a paid service is marked **Needs first**. Do not start it before that is answered. If it is not answered, use the safe default written here and record it.
7. If a part finishes fast, you may do the next part in the same session. If it runs long, stop, commit what passes, and write what is left in STATUS.md.
8. Some parts are heavier because they join two smaller steps. They have a **Halfway stop**: a safe place to commit and continue in the next session.

## Prompt to paste at the start of each session

```text
Clone AmitAgent/institute-os. Read README.md, docs/architecture/, docs/implementation/STATUS.md,
docs/phases/phase-NN-*.md and docs/phases/SPLIT-PLAN.md.
Do ONLY part NNA (or NNB) from the split plan. Do not do other parts or later phases.
Do not ask questions: use the safe defaults and list them at the end.
Give a short plan first, then implement with tests, run lint, type-check, tests and build,
update STATUS.md with the next part, and give a commit message. Never claim a test passed unless you ran it.
```

---

## Where the repository is now

Phases 01 to 12 are merged. Phase 13: 13A is merged (PR #18); 13B is split into 13B.1, 13B.2 and 13B.3 and not started. Phase 00 (discovery with Sir) is not started.
Parts for Phases 01 to 12 are written below only so the numbering is complete. Their work is already done. Do not redo them.
Remaining work: Phase 00, 13B and Phases 14 to 38 = 27 phases. The current plan for them is in `docs/implementation/EXECUTION_CHECKPOINTS.md`.

---

## Foundation and public experience (done, except Phase 00)

- **Phase 00** Product discovery. **00A** Write the question list for Sir, mark unknowns as `TBD`, draft the pilot configuration, user journeys and glossary. **00B** Record Sir's answers, validated pilot configuration and the open-question register. **Needs first:** a meeting with Sir for 00B.
- **Phase 01** Repository and local development. **01A** Next.js app, scripts, formatting, linting, `.env.example`. **01B** `.gitignore`, contribution rules, CI. _(done)_
- **Phase 02** Design system and shell. **02A** Layout, typography, accessible components. **02B** Four empty shells and role-appropriate navigation. _(done)_
- **Phase 03** Database and migrations. **03A** PostgreSQL connection and ORM setup. **03B** First migration, safe seed, clean-database test. _(done)_
- **Phase 04** Tenant foundation. **04A** Tenant, settings and branding tables. **04B** Seed pilot tenant, load configuration in the UI. _(done)_
- **Phase 05** Authentication. **05A** Sign-in, sign-out, sessions. **05B** Password reset, owner setup script, protected routes. _(done)_
- **Phase 06** Memberships and permissions. **06A** Memberships, roles, permission tables and helper. **06B** Protect server actions, audit log, cross-tenant tests. _(done)_
- **Phase 07** Branches and programs. **07A** Tables, services and APIs. **07B** Screens, pilot seed, second-tenant test. _(done)_
- **Phase 08** Public website. **08A** Configurable content model. **08B** Public pages, mobile check. _(done)_
- **Phase 09** Admission enquiry. **09A** Enquiry table, validation, rate limits. **09B** Staff enquiry list. _(done)_

## Student, guardian and academic foundation

- **Phase 10** Student identity and guardian links. **10A** Tables, student and guardian services and screens. **10B** Links (always "unverified" first), verify and revoke, `hasVerifiedAccess()`. _(done)_
- **Phase 11** Admissions and enrollment. **11A** Migration, admission-number generator, enquiry to application, duplicate check (manual review only). **11B** Branch and program choice, owner approval, enrollment activation, history. _(implemented, awaiting review)_
- **Phase 12** School academic structure.
  - **12A** Migration and seed: academic years, classes, sections, subjects (Classes 1 to 10 as editable data), plus the services.
  - **12B** Admin screens for years, classes, sections, subjects. Place a school enrollment into a year, class and section. Full checks, PR.
  - **Needs first:** real class and section list (default: Classes 1 to 10, sections A to C). Year starts in April.
- **Phase 13** Coaching courses and batches.
  - **13A** Migration and screens for courses and batches, with structured schedule data.
  - **13B** Assign an enrollment to one or more batches, with history. Full checks, PR.
  - **Needs first:** real courses, timings, capacity (default: placeholders marked as demo data).
- **Phase 14** Staff and teacher profiles.
  - **14A** Staff table, profile screens, list. Optional link to a user account.
  - **14B** Staff assignments and teacher assignments. Replace the Phase 12 placeholders. Full checks, PR.

## Finance and parent value

- **Phase 15** Fee structures and fee accounts.
  - **15A** Fee heads and fee structures (paise, any frequency) with screens.
  - **15B** One fee account per enrollment, created at activation. Full checks, PR.
  - **Needs first:** real fee categories and amounts from Sir (default: demo amounts only, clearly marked).
- **Phase 16** Invoices and balances.
  - **16A** Tables, generate an invoice for an account and period, no duplicates, balance calculation.
  - **16B** Cancel by reversal entry, invoice list and detail screens. Full checks, PR.
  - **Needs first:** rounding rule (default: whole paise, no rounding of fractions) and India time zone.
- **Phase 17** Payment recording and allocation.
  - **17A** Payments table, manual recording (cash, UPI, bank), idempotency key, allocation across invoices, advance remainder, database check (allocated cannot exceed paid). **Halfway stop:** after recording, before allocation.
  - **17B** Reversal entries and payment screens. Full checks, PR.
  - **Needs first:** combined or separate payments across enrollments (default: ledgers stay separate, one payment may be split).
- **Phase 18** Receipts and finance reports.
  - **18A** Receipts table, number per tenant, PDF on demand, permission-checked download with audit.
  - **18B** Reports: daily and monthly collections, outstanding, payment method. Full checks, PR.
  - **Needs first:** receipt look and number format, Hindi font for PDF.
- **Phase 19** Parent portal MVP.
  - **19A** Login decision (ADR) and guardian account link. Default: password with a setup link sent by staff. Child switcher, read-only profile, authorised enrollments, fee status. Access checked on the server every request. **Halfway stop:** after the login and account link.
  - **19B** Receipt download, mobile and Hindi-friendly layout. Full checks, PR.
- **Phase 20** Attendance MVP.
  - **20A** Migration and screens to create a session and mark attendance as a draft. Submit.
  - **20B** Corrections with a mandatory reason, owner view of submitted attendance. Full checks, PR.
  - **Needs first:** who approves corrections (default: owner).
- **Phase 21** Parent attendance and notices.
  - **21A** Parent attendance history per authorised enrollment. Notices and audiences with staff screens (draft, publish, expire).
  - **21B** Notices shown in the parent portal. Guardian notification preferences, stored only. Full checks, PR.

## Academic workflows and communication

- **Phase 22** Examinations and marks.
  - **22A** Migration and screens: grade scale, examinations, exam subjects. Marks entry by assigned teacher, percentage and grade calculation, absent is not zero. **Halfway stop:** after exams and subjects, before marks entry.
  - **22B** States (draft, submitted, in review, published), separate approver, correction history. Full checks, PR.
  - **Needs first:** grading scale and pass rules.
- **Phase 23** Homework and resources.
  - **23A** Private storage adapter, tenant-prefixed keys, short-lived signed links after a permission check. Tables for homework, resources and audiences. Upload validation (type, size, safe name). **Halfway stop:** after the storage adapter.
  - **23B** Staff screens. Guardians see permitted items in the parent portal. Full checks, PR.
  - **Needs first:** storage provider choice (default: Cloudflare R2 free tier, check current terms). Student portal is out of scope.
- **Phase 24** Timetable and syllabus.
  - **24A** Classrooms, timetable slots and sessions, with screens. Conflict detection (teacher, classroom, group) before publishing.
  - **24B** Syllabus units and lesson progress. Full checks, PR.
- **Phase 25** WhatsApp receipt delivery.
  - **25A** Provider adapter, mock provider, tables for jobs, deliveries, templates. Job runner for cron: safe claim, retry with backoff, maximum attempts. **Halfway stop:** after the adapter and tables.
  - **25B** Hook receipt creation to a job. Consent check before every send. A failed message never touches the payment. Webhook with signature check, delivery states, manual resend, usage count. Full checks, PR. **Halfway stop:** after the receipt hook.
  - **Needs first:** WhatsApp business account and consent records. Test with the mock only.
- **Phase 26** Notification centre.
  - **26A** Preferences order (institute then guardian), opt-out, quiet hours. Message templates and event types.
  - **26B** Email channel, delivery history screen, fee reminders built but disabled. Full checks, PR.
  - **Needs first:** email provider and reminder wording.
- **Phase 27** Tasks and approvals.
  - **27A** Tasks: tables, create, assign, status, completion note. Temporary permissions with expiry and revoke, checked on every request.
  - **27B** Approval engine with one use: changing a fee structure. Full checks, PR.
- **Phase 28** Owner dashboard.
  - **28A** Branch and program filter, student and attendance metrics, each with date range and live or historical label.
  - **28B** Finance metrics, pending approvals, drill-down links. Full checks, PR.

## AI CarryON (after the ERP pilot is stable)

- **Phase 29** CarryON settings and providers.
  - **29A** Workspace, channel settings, branding profile tables and screens.
  - **29B** Text provider interface, mock provider, Grok adapter, budget check, usage log. CI rule: CarryON must not import ERP modules or tables. Full checks, PR.
- **Phase 30** YouTube OAuth.
  - **30A** ADR (scopes, testing mode), the connect flow with state check, encrypted token storage.
  - **30B** Token refresh, revoke on disconnect, channel status and disconnect screens. Full checks, PR.
  - **Needs first:** Google Cloud project and channel owner access.
- **Phase 31** Video metadata assistant.
  - **31A** Content project tables and form. Generate title, description, tags through the provider, schema validation, branding appended.
  - **31B** Edit and approve screens, version history. Full checks, PR.
- **Phase 32** Media upload and status.
  - **32A** Upload table and creation of the resumable session (backend). Browser sends bytes directly to YouTube, progress, resume. **Halfway stop:** after the backend session.
  - **32B** Completion check, processing status, idempotent retry (no duplicate video). Fallback: attach an existing video id from YouTube Studio. Full checks, PR.
- **Phase 33** Thumbnail workflow.
  - **33A** Design brief generation through the text provider. Manual or template upload to private storage, versions, `ThumbnailProvider` interface.
  - **33B** Approval, quality checklist, upload status. Full checks, PR.
- **Phase 34** Live broadcast scheduling.
  - **34A** Live class form and table. Create or schedule the broadcast through the API and check the stream link.
  - **34B** State screen and the written manual test with real OBS and YouTube Studio. Full checks, PR.
  - **Needs first:** channel enabled for live streaming.
- **Phase 35** Live chat draft assistant.
  - **35A** Worker decision (ADR: small worker or coarse cron), tables, bounded polling with de-duplication, backoff and stop switch. Message classification (ignore, draft, escalate). Sensitive topics always escalate. **Halfway stop:** after polling, before classification.
  - **35B** Draft inbox: approve, edit, discard. Modes limited to ignore, draft, human approval. Limits and budget check. Full checks, PR.
- **Phase 36** Transcripts, notes and quizzes.
  - **36A** Transcript source and transcription adapter, safe retry while the recording is not ready. Timestamps, chapters and study notes with source references. **Halfway stop:** after the transcript.
  - **36B** Quiz drafts. Teacher review and approval, publish to the ERP library only by explicit link. Full checks, PR.
  - **Needs first:** how to get audio or captions, and cost for Hindi and Hinglish.
- **Phase 37** Shorts candidate workflow.
  - **37A** Suggest candidate segments from approved transcripts. Worker ADR and job claim mechanism.
  - **37B** FFmpeg render to 9:16 with captions and branding. Preview, approval, upload through the Phase 32 path. Full checks, PR. **Halfway stop:** after the render.
  - **Needs first:** where the source video file comes from and where the worker runs.
- **Phase 38** Weekly AutoPilot.
  - **38A** Settings and tables, kept separate from the institute's own CarryON settings. Weekly scheduler, one run per workspace per week, stages, recorded failures.
  - **38B** Owner approval before upload, disable and cancel behaviour, audit of enable and disable. Auto-publishing stays off by default. Full checks, PR.

---

## Totals

39 phases (00 to 38) x 2 parts = **78 parts** in this original plan. Of these, 25 are done (Phases 01 to 12 and 13A) and 53 remained when the audit was made. Those 53 are re-cut into 78 checkpoints in `docs/implementation/EXECUTION_CHECKPOINTS.md`.
Parts marked "Needs first" are the ones most likely to stop you, so ask Sir about those early.
