# Phase briefs

One self-contained brief per phase (Phase 00 to 38). Each brief says where the repository stands when the phase starts, what to build, what not to build, how to test it and how to hand over, so work can resume at any phase.

## How to resume at Phase N
1. Open `docs/implementation/STATUS.md` and confirm the previous phase is complete.
2. Open `phase-NN-*.md` below, and the checkpoint you are on in `docs/implementation/EXECUTION_CHECKPOINTS.md` (do one checkpoint per session and follow its "Ending a session" steps).
3. Give your AI assistant this instruction:

```text
You are implementing one phase of Institute OS. Read README.md, docs/architecture/,
docs/implementation/STATUS.md and the phase brief. Inspect the repository. Do not
implement later phases. Before editing, give a short plan, files to change, schema and
API impact and risks. Implement only this phase's acceptance criteria, with tests.
Report changed files, commands actually run and results, known limits and a commit
message. Never claim tests passed unless you ran them.
```

## Rules
- The phase order and scope come from README §38.3 and are not changed here.
- All 39 briefs exist (Phase 00 to 38).
- If a brief and the README disagree, the README wins. Record the conflict in `docs/architecture/` and fix the brief.
- Note: README §47.2 names `docs/implementation/phase-XX.md`. This repository keeps briefs in `docs/phases/`, and keeps `STATUS.md` in `docs/implementation/`.

## Roadmap

### Foundation and public experience

| Phase | Name | Brief |
|---|---|---|
| 00 | Product discovery and pilot validation | [phase-00-discovery.md](phase-00-discovery.md) |
| 01 | GitHub repository and local development | [phase-01-project-foundation.md](phase-01-project-foundation.md) |
| 02 | Design system and application shell | [phase-02-public-shell.md](phase-02-public-shell.md) |
| 03 | Database connection and migration workflow | [phase-03-database-migrations.md](phase-03-database-migrations.md) |
| 04 | Tenant and institute foundation | [phase-04-tenant-foundation.md](phase-04-tenant-foundation.md) |
| 05 | Authentication | [phase-05-authentication.md](phase-05-authentication.md) |
| 06 | Membership, roles and permission checks | [phase-06-memberships-permissions.md](phase-06-memberships-permissions.md) |
| 07 | Branches and programs configuration | [phase-07-branches-programs.md](phase-07-branches-programs.md) |
| 08 | Public institute website | [phase-08-public-website.md](phase-08-public-website.md) |
| 09 | Admission enquiry | [phase-09-admission-enquiry.md](phase-09-admission-enquiry.md) |

### Student, guardian and academic foundation

| Phase | Name | Brief |
|---|---|---|
| 10 | Student identity and guardian links | [phase-10-student-guardian-identity.md](phase-10-student-guardian-identity.md) |
| 11 | Admissions and enrollment workflow | [phase-11-admissions-enrollment.md](phase-11-admissions-enrollment.md) |
| 12 | School academic structure | [phase-12-school-academic-structure.md](phase-12-school-academic-structure.md) |
| 13 | Coaching courses and batches | [phase-13-coaching-courses-batches.md](phase-13-coaching-courses-batches.md) |
| 14 | Staff and teacher profiles | [phase-14-staff-teacher-profiles.md](phase-14-staff-teacher-profiles.md) |

### Finance and parent value

| Phase | Name | Brief |
|---|---|---|
| 15 | Fee structures and fee accounts | [phase-15-fee-structures-accounts.md](phase-15-fee-structures-accounts.md) |
| 16 | Invoices and outstanding balance | [phase-16-invoices-balances.md](phase-16-invoices-balances.md) |
| 17 | Payment recording and allocation | [phase-17-payment-recording-allocation.md](phase-17-payment-recording-allocation.md) |
| 18 | Receipts and finance reports | [phase-18-receipts-finance-reports.md](phase-18-receipts-finance-reports.md) |
| 19 | Parent portal: safe read-only MVP | [phase-19-parent-portal-mvp.md](phase-19-parent-portal-mvp.md) |
| 20 | Attendance MVP | [phase-20-attendance-mvp.md](phase-20-attendance-mvp.md) |
| 21 | Parent attendance view and notices | [phase-21-parent-attendance-notices.md](phase-21-parent-attendance-notices.md) |

### Academic workflows and communication

| Phase | Name | Brief |
|---|---|---|
| 22 | Examinations and marks | [phase-22-examinations-marks.md](phase-22-examinations-marks.md) |
| 23 | Homework and learning resources | [phase-23-homework-resources.md](phase-23-homework-resources.md) |
| 24 | Timetable and syllabus progress | [phase-24-timetable-syllabus.md](phase-24-timetable-syllabus.md) |
| 25 | WhatsApp receipt delivery | [phase-25-whatsapp-receipt-delivery.md](phase-25-whatsapp-receipt-delivery.md) |
| 26 | Notification centre and preferences | [phase-26-notification-centre.md](phase-26-notification-centre.md) |
| 27 | Task delegation and approvals | [phase-27-tasks-approvals.md](phase-27-tasks-approvals.md) |
| 28 | Owner dashboard and reports | [phase-28-owner-dashboard.md](phase-28-owner-dashboard.md) |

### AI CarryON (after ERP pilot stability)

Phase 92 ([ADR-0101](../decisions/0101-promo-shorts-only.md)) narrowed CarryON to promo Shorts and retired what phases 31 and
33 to 38 built.

| Phase | Name | Brief |
|---|---|---|
| 29 | AI CarryON settings and provider adapters | [phase-29-carryon-settings-providers.md](phase-29-carryon-settings-providers.md) |
| 30 | YouTube OAuth and channel connection | [phase-30-youtube-oauth.md](phase-30-youtube-oauth.md) |
| 31 | Video metadata assistant | [phase-31-video-metadata-assistant.md](phase-31-video-metadata-assistant.md) |
| 32 | Manual media upload and publishing status | [phase-32-media-upload-status.md](phase-32-media-upload-status.md) |
| 33 | Thumbnail workflow | [phase-33-thumbnail-workflow.md](phase-33-thumbnail-workflow.md) |
| 34 | Live broadcast scheduling support | [phase-34-live-broadcast-scheduling.md](phase-34-live-broadcast-scheduling.md) |
| 35 | Live chat draft assistant | [phase-35-live-chat-draft-assistant.md](phase-35-live-chat-draft-assistant.md) |
| 36 | Transcripts, notes and quiz generation | [phase-36-transcripts-notes-quizzes.md](phase-36-transcripts-notes-quizzes.md) |
| 37 | Shorts candidate workflow | [phase-37-shorts-candidate-workflow.md](phase-37-shorts-candidate-workflow.md) |
| 38 | Weekly AutoPilot (opt-in, approval-first) | [phase-38-weekly-autopilot.md](phase-38-weekly-autopilot.md) |

## Features in the README with no phase yet
These are required by the specification but not placed in Phases 00-38. Decide where they go before the phase that needs them. They are not added to the roadmap here.
- AI Institute Assistant (README §20) and a dedicated student portal (§14.3).
- Refunds, concessions, expenses, reconciliation and an online payment gateway (§10).
- Leave, substitutes, payroll and staff attendance (§12). Complaints (§15). Report cards and promotion (§13).
- A dedicated audit-log phase, object-storage setup (needed by documents and receipts in Phases 11 and 18) and tenant onboarding (§4.4).
