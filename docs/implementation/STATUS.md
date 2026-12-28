# Implementation status

2026-12-28: Salary, part 3 (salary slip) done in code, waits for the owner's review, no migration (ADR-0109): a PDF slip in
English and Hindi for each paid salary; staff with a sign-in find only their own under "My salary slips". Tests:
`salary-slip.test.ts` (unit and database).

2026-12-28: Salary, part 2 (monthly run and advances) done in code, waits for the owner's review, migration `0111_salary_run`
(ADR-0109): `/admin/salary/pay` works a month out from attendance and approved leave, by the owner's rule for an unpaid day;
each payment is posted to Expenses once; advances are taken back in instalments; people without `salary.read` do not see
salaries in Expenses, the cashbook or reports; leave types are marked paid or unpaid. Tests: `salary-run.test.ts`,
`salary-calculate.test.ts`. Not done: the salary slip (part 3).

2026-12-28: Salary, part 1 (setup) done in code, waits for the owner's review, migration `0110_salary_setup` (ADR-0109):
`salary.read` and `salary.manage` for the owner and the accountant; `/admin/salary` lists all staff with or without a salary; a
page per person with the monthly amount, pay day, allowances, deductions and the whole history. Tests: `salary-setup.test.ts`,
`salary.test.tsx`. Not done: the monthly run, advances and slips (parts 2 and 3).

2026-12-28: Staff types and emergency contact done in code, waits for the owner's review, migration `0109_staff_types`
(ADR-0108): a staff type on each record (fixed list, own words for "Other"), a type column and filter on the Staff list, and an
emergency contact seen only by the person and by `staff.read` holders in the home branch. The staff form keeps a dropdown's
choice after a refused save. Tests: `staff-types.test.ts` (unit and integration), `staff-form.test.tsx`. Not done: salary
(ADR-0109).

2026-12-28: Phase 109 (verify many guardians) done in code, waits for the owner's review, no migration: `/admin/guardians/verify`
lists unverified guardians with class and day added, with filters and search; ticked ones are verified together, each with its
own activity-log entry (ADR-0105). Tests: `phase109.test.ts`, `verify-guardians.test.tsx`.

2026-12-28: Phase 112 (parent logins and message permission in bulk) done in code, waits for the owner's review, no migration: a
second view on `/admin/guardians/verify` makes logins for many verified guardians, sends the invitations only on "Send
invites", and records that parents already agreed to messages (ADR-0107). Tests: `phase112.test.ts`, `guardian-access.test.tsx`.

2026-12-28: Phase 104 (student import) done in code: ADR-0104, migration `0106_student_import` (student's gender, guardian's
email). `/admin/students/import`: a list to download, a check that shows every wrong row and saves nothing, then students,
guardians, links, enrollments, fee accounts and classes or batches in one transaction, at most 2,000 rows. Tests:
`student-import.test.ts`, `phase104.test.ts`. Not done: trying it with a real school's list.

2026-12-28: Phase 106 (exams "Waiting for you") done in code, no migration: waiting mark sheets are listed under their
examination ("Unit Test 2 — 12 sheets waiting"), opened to see the sheets, with filters by class or batch and by status.
Tests: `review-queue.test.tsx`, `phase22.test.ts`.

2026-12-28: Phase 111 (private number search) done: a student search with a digit in it stays out of the page address, in the top bar
and on the Students page (ADR-0009 addendum). No migration. Test: `private-search.test.tsx`.

2026-12-28: Phase 113 (a maintenance block never stops teaching) done in code, waits for the owner's review, no migration:
while the institute is blocked, people who teach keep the permissions in `TEACHING_PERMISSIONS`; whoever
decides leave, assigns substitutes or marks staff attendance keeps those pages (principal, coordinator); the owner and the rest
of the office see the recharge page as before (ADR-0062, amendment 3). Tests: `maintenance-teaching.test.tsx`.

2026-12-28: Phase 105 (small fixes) done in code, no migration: counts read right for one ("1 lesson"; `{count|lesson|lessons}`
in `messages.ts`, filled by `src/lib/text.ts`); class lists go 1, 2, … 10; coverage lists every class a reader is responsible
for, with or without a timetable, and an owner who teaches can record without one; the "later phase" pages are gone; clearer
age-band message; the student's login form asks for the student's email. The two coverage pages of Phase 59 were never in git
(`coverage` in `.gitignore`), and now are. Tests: `text.test.ts`, `navigation.test.ts`, `phase59.test.ts`.

2026-12-28: Phase 103 (install steps in Hindi) done in code, no migration: the "Install app" steps are in Hindi when the
phone or the institute is set to Hindi, with a button for the other language; the logo on the iPhone icon is as big as on
Android (ADR-0103). Tests: `pwa.test.tsx`, `pwa-routes.test.ts`. Not done: trying it on real phones.

2026-12-28: Phase 110 (monthly bills) done in code, waits for the owner's review, migrations 0107 and 0108: `/admin/fees/bills` previews and
makes a whole month's bills in one transaction and lists students with no fee set; the owner can switch on automatic bills and
choose the day (job route); reminders go every week, 2 weeks or month, the first N days after the due date; active students
with no fee account are shown and repaired, and the automatic run repairs them first (ADR-0106). Tests:
`phase110.test.ts`, `monthly-bills.test.tsx`.

2026-12-28: Phase 107 (temporary permissions start at once) done in code, no migration: a grant's start time comes from the
database's clock, the one it is checked against (ADR-0034). With an app server clock slightly ahead a new grant did not work
at first; that also made `phase27.test.ts` fail now and then.

2026-12-28: Phase 101 (demo tooling) done in code, no migration: `scripts/demo` is in git; the seeds use Promo Shorts instead of
the removed CarryON parts; `live.sh start` first refreshes the demo's copy, its build and `institute_os_demo`, and refuses any
other database. Guide: `docs/development/demo.md`. Tests: `demo-refresh.test.ts`.

2026-12-28: Phase 108 (Students list) done in code, no migration: the list shows class or batch, admission number and a guardian
with phone, and search also matches the admission number and, for staff who may see guardians, a guardian's phone (ADR-0009
addendum). On a phone the name and class share one line. Tests: `placements.test.ts`, `student-list.test.ts`, `ui.test.tsx`.

2026-12-28: Phase 100 (developer pages closed on servers) done in code, no migration: `/dev/*` answers 404 unless `APP_ENV` is
`local` or `test`, and always in a production build (`src/lib/dev-pages.ts`; the middleware and each page check). Tests:
`middleware.test.ts`.

2026-12-28: Phase 102 (install the app) done in code, waits for the owner's review, no migration: a web app manifest and icons per
institute, a service worker that keeps only program files, and "Install app" in the account menu. ADR-0103. Tests:
`pwa.test.tsx`, `pwa-routes.test.ts`. Not tried on a real phone yet.

2026-12-27: Phase 99 (no assistant without AI) done in code, no migration: "Ask Assistant" and its menu item are hidden until
the institute has a working AI account and a monthly budget; the owner sees a "Connect AI" note on the Assistant page,
linked from Features (ADR-0060, point 16). Tests: `phase99.test.ts`, `connect-ai.test.tsx`.

2026-12-27: Phase 98 (student exam dates and own attendance) done in code, no migration: students see the upcoming exams of
their own classes and batches on their home and Results pages; their own attendance percent only when the owner switches on
`students.own_attendance` under Features, off by default (ADR-0055, points 5 and 6). Tests: `student-upcoming-exams.test.ts`,
`phase98.test.ts`.

2026-12-27: Phase 97 (website hero without a campus photo) done in code, no migration: the Coaching and Modern templates show
the logo on a plain panel in the institute's main colour, or no picture when there is no logo (ADR-0094, point 9).
Tests: `website-templates.test.tsx`.

2026-12-27: Phase 96 (UI redesign, batch 3 of 3) done in code, no migration: every other staff page, the public website in
all three templates, account pages and super admin use the theme tokens and shared components (ADR-0102). `theme-tokens.test.ts`
now guards all of `src/app` and `src/components`.

2026-12-27: Phase 95 (Login on the public website) done in code, no migration: a Login button in the header, at the top of
the first page and in the footer, in all three templates; signed-in members see "Open my portal" (ADR-0094, point 8).
Tests: `website-login.test.tsx`, `portal-home.test.ts`.

2026-12-27: Phase 94 (UI redesign, batch 2 of 3) done in code, migration `0105_pay_overdue`: every parent and student page and the
components they share with staff pages use the design tokens and shared components, in both themes. Receipts print ".00"
again (`formatPaiseOnPaper`); screens, messages and the assistant do not. Parents can pay everything
overdue in one program with one payment (ADR-0057, point 8). The student home shows the period now and next, and homework
due. Tests: `theme-tokens.test.ts` now also guards the portals, `finance-money.test.ts`, `receipt-pdf.test.ts`,
`student-now-next.test.ts`, `phase49.test.ts`. Not done: every other page (batch 3); trying it on a real phone.

2026-12-27: Phase 93 (UI redesign), batch 1 of 3 done in code: ADR-0102, migration `0104_ui_themes`, plan
`docs/plans/ui-redesign.md`. Design tokens and shared components, two themes (Modern by default, Classic), a grouped menu,
and per-institute theme, sign-in photo and welcome line from the super admin with a live preview and a colour check.
Receipts, report cards and ID cards print the logo and a band in the main colour. Moved: shell, sign-in, Dashboard, Command
Centre, Students, Fee account, Payment, Attendance. Tests: `theme-tokens.test.ts`, `portal-shell.test.tsx`,
`phase93.test.ts`. Not done: the parent and student pages (batch 2) and every other page (batch 3), which have the new
shell and fonts but their old contents; trying it on a real phone.

2026-12-27: Phase 92 (Promo Shorts only) done in code: ADR-0101, migration `0102_promo_shorts`. CarryON now makes only
promotional Shorts: owner's switch (off by default), daily or weekly drafts in Hindi, English or Hinglish, photos,
admission openings, public fee lines, and toppers only while a verified guardian agrees. The worker renders a 15 to 30
second video; the owner edits and approves; then MP4 download or YouTube upload. Live classes and chat, long videos,
thumbnails, transcripts, notes, lecture clips and AutoPilot are gone; their tables are read-only and can be saved from
`/admin/carryon/archive`. Tests: `phase92.test.ts`, `phase92-migration.test.ts`, `promo-rules.test.ts`,
`promo-worker.test.ts`; the whole path was also tried in a browser with the real worker and a pretend AI and YouTube. Fixed
on the way: the sign-in check refused every call to `/api/worker`, so no render worker could connect. Not done: a rented worker server, a real YouTube upload, the real AI provider.

2026-12-25: Phase 91 (teacher and student assistants) built: ADR-0100, migration `0103_role_assistants`. Every admin and
student portal screen is a read tool run as the asker: teachers for the classes they teach, students for their own
records, no parent assistant. Owner's switch for each (off), questions per person per day, shared monthly budget, consent
note `docs/operations/role-assistant-consent.md`. Tests: `role-assistant.test.ts`, `role-assistant-panel.test.tsx`,
`phase91.test.ts`. Not done: trying it with the real AI provider, and in a browser and on a phone.

2026-12-25: Institutes on their own domains, and password reset email (ADR-0099, no migration): HTTPS for each institute's
`primary_domain` only (`/api/tls/allowed`), sign-in and reset links per domain, email through Resend. Tests:
`institute-domains.test.ts`, `tls-allowed-route.test.ts`, `mailer.test.ts`. Not done: a real Resend account, real
certificates and real DNS.

2026-12-25: Picture practice for Nursery to UKG (ADR-0098, no migration): `Picture:` lines in questions and options, one-tap
picture answers, pictures on the printed worksheet, and ready samples to start a draft from. Tests:
`picture-practice.test.ts`, `phase62.test.ts`. Not done: trying it with children on a real phone.

2026-12-25: Phases 85 to 90 (partnership finance) done: ADR-0097, migration `0101_partnership_ledger`. Helpers retired;
partners, double-entry ledger, one-time fee in parts, recharge sync, reports from the ledger, approvals by the other
partner. Tests: `partnership-finance.test.ts`, `provider-report.test.ts`. Not done: partners and cron on a real server.

2026-12-25: Sharing class-test marks with parents without approval built behind the switch `exams.class_test_share`,
off by default (ADR-0089, migration 0100). The subject teacher previews and shares a submitted unit, chapter or weekly
test for one student or the whole group, and may correct a mark they shared until the sheet is approved. The owner and
principal see and withdraw shares under Exams → Shared class tests. Term and final examinations, approval and report
cards are unchanged. The correction form now refuses a typed mark when Absent is ticked. Tests:
`class-test-shares.test.ts`. The desktop browser check passed on 25 December 2026, before that last fix to the
correction form, which was not checked in a browser. Not done: showing shares in the student portal.

2026-12-25: Phase 83 (add institute and reports) done: ADR-0096, migration `0099_add_institute_and_reports`. A form asks
for an institute and `npm run institute:jobs` (cron) makes it; website requests from institutes with answers; monthly
income and cost. Tests: `phase83.test.ts`, `provider-report.test.ts`. Not done: the cron on a real server.

2026-12-25: Phase 84 (institute details, helpers, business rules) done: ADR-0095, migration `0098_provider_business`.
Provider-only records in the control database: contact and one-time fee, helpers with history, support requests with time
and travel, and helper payments worked out by rule. Tests: `phase84.test.ts`, `helper-dues.test.ts`.

2026-12-25: Phase 82 (website templates) done: ADR-0094, migration `0097_website_templates`. School, coaching and modern
templates with a preview, and up to 8 photos without camera data, at `/super/institutes/<slug>/website`. Tests:
`phase82.test.ts`, `website-templates.test.tsx`, `photo.test.ts`.

2026-12-25: Phase 81 (branding from the super admin) done: ADR-0093, migration `0096_institute_logos`. Name, tagline, two
colours and logo with a live preview at `/super/institutes/<slug>/branding`; the logo is kept in the institute's
database and served on its own host, so no redeploy. Tests: `phase81.test.ts`, `logo.test.ts`.

2026-12-25: Phase 80 (super admin: institutes and payments) done: ADR-0092, migration `0095_super_admin`. Own host
(`SUPER_ADMIN_HOST`), own accounts (`npm run provider:user`), required two-step sign-in, append-only audit log; list of
institutes; record, view and cancel recharges. The recharge price is ₹2,000 a month (ADR-0062, amendment 2); old
records keep ₹1,111. Tests: `phase80.test.ts`, page and action guards in `permission-enforcement.test.ts`.

2026-12-25: Phase 79 (separate paid accounts per institute) done: ADR-0091, migration `0094_service_accounts`. WhatsApp,
AI and fee payment keys are per institute, encrypted with `INSTITUTE_SECRETS_KEY`, entered with
`npm run service-accounts`; webhooks go by host and are checked with that institute's secret; no account means off. The
old server-wide `WHATSAPP_*`, `XAI_API_KEY` and `RAZORPAY_*` keys are ignored. Tests: `phase79.test.ts`. Not tried with
real accounts.

2026-12-25: Phase 78 (database gaps) done in code: ADR-0090, no migration. `institute:create` refuses a shared database
on servers; provider scripts work in `per_institute` mode; `backup-files.sh`, `files-restore-check.sh`,
`institute:restore`; pgBackRest configuration, cron file and runbook; new `ops:check` alerts. Fixed: `backup_reader`
could not dump any database migrated after `db:roles`. Tests: `phase78.test.ts` (two institutes, one restored). The
file scripts and a restore to a chosen moment were tried by hand in a container. Not done: everything on the real
server (go-live S10 to S15).

2026-12-24: "Promote section" built (ADR-0088, no migration): from a section's page, ticked students get a place in the
next class for a later year and their old placement ends, with a preview, counts, audit and one transaction per run.
Fees now bill a month with the class of its own academic year (`billingPlacement`). Tests: `promotion.test.ts`,
`billing-placement.test.ts`, and additions to `invoices.test.ts` and `phase41.test.ts`. The desktop browser check
passed on 25 December 2026. Not done: bulk completion of the highest class, and holding a student back.

2026-12-24: Class-wise visual practice, step 1 (read aloud) built: a button on each practice question for students and
parents reads the prompt, the options, and a hint or feedback already on the screen, with the browser's own voice in
Hindi or Indian English. Emojis and the expected answer are never spoken. Hindi activities now show True/False as
सही/गलत; saved values are unchanged. No migration, no new package. Tests: `read-aloud.test.tsx`. The desktop
browser check passed on 25 December 2026, in English and Hindi. Not done: the check by hand on Android and iPhone.

2026-12-24: Phase 55 (one database per institute) built behind the switch `DATABASE_MODE=per_institute`; `single`
stays the default (ADR-0086, migration 0092 `institute_databases` in the control database). `getDb()` routes each
query to the request's institute database; cron, health, webhooks and the render worker loop over institutes
(`acrossAllInstitutes`); `db:migrate` runs every institute database and stops on the first failure;
`institute:create` makes the database and its own role; `institute:databases -- --backup-urls` for backups. Tests:
`phase55.test.ts`. Not done: moving an existing shared deployment (one-time export and import per institute).

2026-12-24: Phase 56 completed in code. Two-factor sign-in, unusual-activity alerts and an institute's departure,
export and erasure (ADR-0084, migrations 0087–0089). Row-level security on every tenant table (ADR-0085, migration
0091), with the request's institute set on each pooled connection; `npm run test:db:app-role` runs the shared-fixture
integration tests as `app_rw` in CI. Integration test databases are now copied from one template migrated once per
run. Phase 57.1 later items: online recharge payment into the provider's gateway and the WhatsApp reminder 7 days and
1 day before the end (ADR-0084, migration 0090). Tests: `phase56*.test.ts`, `phase57-online.test.ts`. Not done (by
the provider): legal advice on the DPDP Act before the first departure, the WhatsApp template and the recharge
webhook in Razorpay, and production on `app_rw` so the row-level lock holds.

2026-12-24: Phases 53 and 54 (data safety) completed in code: ADR-0083. `npm run db:roles` makes `app_rw`, `migrator`
and `backup_reader`; migrations use `MIGRATION_DATABASE_URL` (required on servers); remote databases need
`sslmode=verify-full`; `ops:check` alerts on an over-powerful app role and on missing or stale backups;
`scripts/backup-preflight.sh`; fee exports record row counts; runbook `docs/operations/database-security.md`. Tests:
`phase54.test.ts`, `env.test.ts`. Not done (on the real server, by the owner): key pair, bucket, roles, cron, first
drill, firewall, two-factor (go-live checklist S1–S9).

2026-12-23: Phase 77 (visitors and pickup) built: ADR-0082, migration 0086 (visitor log erased after retention by
the cron job, authorised pickup people revoked never deleted, insert-only pickup records checked by a trigger), switch
`operations.gate`, four permissions, visitor, gate and parent pickup pages. The clean-rebuild migrations test now
lists the tables of Phases 73 to 77 (it had not been updated since Phase 72). Tests: `phase77.test.ts`,
`gate.test.ts`. Not done: a week of use at the gate on a phone (the exit).

2026-12-23: Phase 76 (inventory and repairs) built: ADR-0081, migration 0085 (items, insert-only movements applied by
the database with no negative stock, repair requests with insert-only history), switch `operations.inventory`,
permissions `inventory.read`, `inventory.manage`, `repairs.report`, `repairs.manage`, inventory and repair pages.
Tests: `phase76.test.ts`. Not done: a month of real use (the exit).

2026-12-23: Phase 75 (certificates and ID cards) built: ADR-0080, migration 0084 (gapless serials, frozen documents,
one active card per student), switch `students.certificates`, permission `certificates.manage`, the student's
documents page with PDFs, the public `/verify` page and the parent download page. Tests: `phase75.test.ts`. Not done:
paper check of the printed layouts at the institute.

2026-12-23: Phase 74 (early-warning indicators) built: ADR-0079, migration 0083 (thresholds, flags with evidence that
never change and are reviewed once), switch `students.early_warning`, permissions `early_warning.review` and
`early_warning.manage`, the cron scan and "Scan now", list, flag and threshold pages. Tests: `phase74.test.ts`,
`early-warning-rules.test.ts`. Not done: tuning the thresholds with the institute on real data (the exit).

2026-12-23: Phase 73 (parent continuity and impact evaluation) built: ADR-0078, migration 0082 (update settings,
opt-outs per type, teacher-confirmed updates frozen by the database, insert-only communication records on the outbox),
event `parent_update`, switch `education.parent_updates`, permissions `parent_updates.write` and `parent_updates.manage`,
staff pages, the monthly review, the parent portal page with opt-outs, and eight continuity measures in the impact pilot
(two computed). Tests: `phase73.test.ts`, `parent-update-rules.test.ts`; Phase 67 and 39 suites pass. Not done: the
WhatsApp template, a real month and the pilot report (the exit).

2026-12-23: Phase 72 (student experience) built: ADR-0077, migration 0081 (choice sets, creative tasks, interests,
reflections, and a required offline route on every activity), switch `education.experience`, the choice and
creative-task page under a concept's insights, interests for students and guardians, reflections after practice.
Tests: `phase72.test.ts`, `student-experience.test.ts`. Not done: the co-design sessions and device checks
(`docs/manual-tests/phase-72-co-design.md`), and the exit.

2026-12-23: Phase 71 (adaptive support suggestions) built: ADR-0076, migration 0080 (support paths, steps and
suggestions with database rules), switch `education.support`, support path pages, the suggestion review page and
"Chosen for you by your teacher" in the student practice page. Tests: `phase71.test.ts`, `support-rules.test.ts`.
Not done: the exit (relevance and age-appropriateness judged by teachers in use).

2026-12-23: Phase 70 (growth profile) built: ADR-0075, migration 0079 (rubrics, dimensions, snapshots with
insert-only versions and entries; same-student evidence and no early-years levels enforced by the database), default
rubrics in `config/growth-rubrics`, `npm run growth:rubrics`, permissions `growth.record` and `growth.manage`, switch
`students.growth`, staff pages (rubrics, a student's profiles, writing and confirming) and student and parent views of
confirmed profiles. Tests: `phase70.test.ts`. Not done: rubric wording reviewed with teachers (the exit).

2026-12-23: Phase 69 (student activity history) built: ADR-0074, migration 0078 (`student_activity_records` with
database-kept versions; observation context and corrections), switch `students.history`, permission
`students.learning_history`, the teacher's "who has done it" sheet on a homework item, the staff history page, and the
student and parent history pages with hand-in. Tests: `phase69.test.ts`. Not done: a file with a hand-in.

2026-12-23: Phase 68 (attendance student card) built: ADR-0073, switches `attendance.card` and
`attendance.card_detailed` (off by default), a cards route read after the register is on screen, the class's last
lesson and homework and the latest teacher note. Tests: `phase68.test.ts`, `attendance-card.test.ts`, the Phase 67
suite. Not done: timing on phones against the baseline.

2026-12-23: Phase 67 (protect attendance and absence messages) built: ADR-0072, the contract
`docs/development/attendance-contract.md`, a guard test over the Phase 20, 21 and 39 suites plus `phase67.test.ts`,
`npm run attendance:timing` and the baseline sheet, tag `checkpoint/before-phase-68`. Not done: the baseline numbers
and the restore drill at the institute.

2026-12-23: Phase 66 (repeatability and growth) built: ADR-0071, migration 0077, board presets in
`config/institute-presets/` loaded into a table, `npm run institute:create`, Getting started, Running costs, Help and
support with `npm run support`, the shared library (`education.sharing`, off by default) with the personal-data check,
training guides in English and Hindi, the second-institute pilot checklist. Tests: unit and `phase66.test.ts` pass
locally. Not done: a second institute pilot (`docs/operations/second-institute-pilot.md`); Phase 55's per-institute
databases.

2026-12-23: Phase 65 (impact validation pilot) built: ADR-0070, migration 0076, `education.impact` switch (owner only),
`/admin/impact` screens with the report PDF, anonymous teacher and student forms with groups under 5 hidden, the
improvement plan. Tests: unit and `phase65.test.ts` pass locally. Not done: a real pilot term after the Phase 58
baseline (`docs/manual-tests/phase-65-impact.md`).

2026-12-23: Phase 64 (interventions and parent partnership) built: ADR-0069, migration 0075, `education.interventions`
and `education.parent_notes` switches, `/admin/interventions` screens, meeting talking points, Command Centre tile,
overdue follow-up tasks and the weekend learning note from the cron job, parent portal card. Tests: unit and
`phase64.test.ts` pass locally. Not done: provider template for `learning_note`, a real week with teachers
(`docs/manual-tests/phase-64-interventions.md`), the Phase 58 go-live gate.

2026-12-23: Phase 63 (understanding evidence and teacher insights) built: ADR-0068, migration 0074, `education.insights`
switch, `/admin/insights` screens, retention checks scheduled by the cron job, assistant tools `conceptInsights` and
`studentConcepts`. Tests: unit and `phase63.test.ts` pass locally. Not done: teacher feedback on a real class
(`docs/manual-tests/phase-63-insights.md`) and the Phase 58 go-live gate.

2026-12-20: Phase 62 (student practice and constructive feedback) built: ADR-0067, migration 0073, `education.practice`
switch, student, parent and admin screens, retention purge in the cron job. Tests: unit and `phase62.test.ts` pass
locally. Not done: manual run on a real phone (`docs/manual-tests/phase-62-practice.md`), the Phase 58 go-live gate, and
Phase 56 deletion with the student's record. Next buildable: Phase 63 (understanding evidence) or Phase 67.

Update this file at the end of every working session.

```text
Current phase: 38 - Weekly AutoPilot: DONE against mocked YouTube and AI. Phases 31-38 built 2026-12-16 at the user's
  request ("complete till phase 35", then "complete fully"), one branch and one PR (#63) against main. This ends the
  README roadmap.
Current branch: phase/31-35-carryon-publishing (from main after Phase 30, #61).
Roadmap: docs/implementation/EXECUTION_CHECKPOINTS.md has the checkpoint plan and the session start and end procedure.
Phase 31 (ADR-0038): content projects, AI metadata with versions, edits, review, approval; branding block appended.
Phase 32 (ADR-0039): direct resumable upload browser -> YouTube, pause and resume, attach existing, processing status.
Phase 33 (ADR-0040): AI thumbnail briefs, uploaded PNG/JPEG checks, checklist approval, send. No image provider yet.
Phase 34 (ADR-0041): live classes from approved metadata: broadcast, bind to the OBS stream setting, state, cancel.
Phase 35 (ADR-0042): live chat polling, fixed-rule escalation, AI drafts, human approval only, 7-day deletion.
Phase 36 (ADR-0043): transcripts from YouTube captions (retried while processing) or an uploaded VTT/SRT, approved by
  a person; AI chapters, notes and quiz built only from approved transcript lines (unsourced claims dropped);
  approved drafts go to the Learning library as an unpublished PDF resource.
Phase 37 (ADR-0044): Shorts candidates from the approved transcript (AI or by hand), recording to private storage by
  signed PUT, render jobs claimed by a separate worker (worker/, WORKER_TOKEN, lease) that crops to 1080x1920 with
  ffmpeg and burns in captions when libass exists; app checks the clip; preview, approval, then upload (source
  rendered) with approved Short metadata.
Phase 38 (ADR-0045): AutoPilot off by default; settings with week and month AI caps (hard stops before sending),
  pause dates, private/unlisted only, human approval only; one run per workspace and ISO week; stages topic -> script
  -> project -> metadata -> thumbnail brief -> ready for approval, each recorded; retries, skip week; disable cancels
  pending runs and leaves approved/uploaded work alone; Phase 32 refuses AutoPilot projects until the week is approved.
Commands/tests run and results: see PR #63 (format, lint, typecheck, unit, build, full integration suite).
Known bugs or incomplete work: GATE G1 NOT RUN. MANUAL CHECK ON A REAL PHONE AND DESKTOP NOT DONE (Phases 16-38). NO
  GOOGLE CLOUD PROJECT, NO xAI KEY (everything mock only). Direct upload CORS to Google unconfirmed (ADR-0039); R2
  bucket CORS for the recording PUT not set (ADR-0044); OBS test not run; no worker host chosen and no libass build
  tried; no image, voice or video provider; AutoPilot sends no notification yet.
Database migration status: 0000 to 0052 (0050 transcripts and learning drafts, 0051 Shorts, 0052 AutoPilot). Down
  files in drizzle/down.
Security/tenant-isolation checks: every new row keyed (tenant_id, ...) with composite foreign keys; services take the
  institute from the access context; CarryON boundary allow list updated (carryon-learning, -shorts, -autopilot,
  identity-access/access); worker routes need WORKER_TOKEN and a per-claim lease; storage keys are tenant-prefixed and
  chosen by the app; nothing reaches YouTube without a person's approval.
Next smallest task: review and merge PR #63; then Gate G1, a real Google project, a worker host and the manual tests.
Do not do yet: real AI or YouTube credentials before Gate G1. Auto-publishing (needs a new ADR).
```

## Go-live gate (Phase 58, ADR-0063)

Nothing in Phases 59 to 66 is switched on for real students until both lines below are signed. The education
features are built behind switches that are off by default (Features page).

- [ ] Phases 53 to 56: open items done, or accepted in writing in ADR-0063 (“Open items consciously deferred”).
- [ ] Monitoring set up on the server: uptime check, `ops:check` cron mail, log alert (`docs/operations/monitoring.md`).
- [ ] Manual checks done on a real phone and a desktop (`docs/manual-tests/go-live-checklist.md`); Gate G1 items
      closed or listed below as accepted risks.
- [ ] Baseline measurements taken (`docs/operations/baseline-measurements.md`).
- [ ] Incident response contacts filled in the institute's printed copy (`docs/operations/incident-response.md`).
- [ ] Data ownership agreed (`docs/operations/data-ownership.md`).

Accepted risks: (none yet)

Signed — owner: ______________________ date: __________

Signed — provider: ___________________ date: __________

## Phase log

| Phase | Status                   | Commit                                  | Date       | Notes                                                                                                                         |
| ----- | ------------------------ | --------------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 00    | Not started              |                                         |            |                                                                                                                               |
| 01    | Complete                 | PR #2, #3                               | 2026-12-03 | Single project layout (ADR-0001), npm, Node 22. CI green, merged to main                                                      |
| 02    | Complete (merged)        | PR #4                                   | 2026-12-03 | Dev role switch is temporary until Phase 06. Manual UI checks outstanding                                                     |
| 03    | Complete                 | PR #5                                   | 2026-12-03 | Drizzle chosen over Prisma (ADR-0002). Baseline migration only                                                                |
| 04    | Complete (merged)        | PR #7                                   | 2026-12-03 | Host-based tenancy (ADR-0003), pilot tenant seeded, branded shell                                                             |
| 05    | Complete (merged)        | PR #8                                   | 2026-12-03 | Better Auth + Drizzle (ADR-0004), no self sign-up, global users                                                               |
| 06    | Complete (merged)        | PR #9                                   | 2026-12-03 | Memberships, roles, permissions, audit log (ADR-0005). Dev role switch removed                                                |
| 07    | Complete (merged)        | PR #10                                  | 2026-12-04 | Branches, programs, branch scope (ADR-0006). Pilot arrangement is seed data only                                              |
| 08    | Complete (merged)        | PR #11                                  | 2026-12-04 | Configurable public website, everything closed by default (ADR-0007)                                                          |
| 09    | Complete (merged)        | PR #12                                  | 2026-12-05 | Public enquiry and staff list, rate limits without Redis (ADR-0008)                                                           |
| 10    | Complete (merged)        | PR #14                                  | 2026-12-05 | Students, guardians, verified links (ADR-0009). Access = verified and not revoked                                             |
| 11    | Complete (merged)        | PR #15                                  | 2026-12-06 | Applications, duplicate review, admission numbers, enrollments (ADR-0010)                                                     |
| 12    | Complete (merged)        | PR #17                                  | 2026-12-06 | Structure and seed (ADR-0011); screens, placement, copy sections (ADR-0012)                                                   |
| 13    | Complete (merged)        | PR #18 to #27                           | 2026-12-10 | Coaching courses, batches (ADR-0013); batch assignments, seats, screens (ADR-0014)                                            |
| 14    | Complete (merged)        | PR #28, #30, #31                        | 2026-12-10 | Staff records (ADR-0015); assignments, canTeachGroup (ADR-0016); assignment screens                                           |
| 15    | Complete (merged)        | PR #34                                  | 2026-12-10 | Money, fee heads and structures, fee accounts (ADR-0017). Demo amounts until 00B                                              |
| 16    | Complete (PR open)       | PR #37, #38                             | 2026-12-11 | Invoices, balance (ADR-0018); cancellation by reversal, revisions, screens (0019)                                             |
| 17    | Complete (PR open)       | next PR                                 | 2026-12-11 | Payments, allocations, reversals, screens (ADR-0020). Split across accounts default                                           |
| 18    | Complete (merged)        | PR #43, #45                             | 2026-12-11 | Receipts, PDF, finance reports (ADR-0021 to 0023)                                                                             |
| 19    | Complete (PR open)       | PR #44 to #48                           | 2026-12-11 | Guardian sign-in, child access layer, parent receipts (ADR-0024 to 0026)                                                      |
| 20    | Complete (PR open)       | PR #49                                  | 2026-12-11 | Attendance sessions, marks, corrections, owner view (ADR-0027). Gate G1 not run                                               |
| 21    | Complete (PR open)       | PR #50                                  | 2026-12-11 | Notices, audiences, parent attendance, notification preferences (ADR-0028)                                                    |
| 22    | Complete (merged)        | PR #53                                  | 2026-12-12 | Grade scales, exams, marks, states, separate approver, corrections (ADR-0029)                                                 |
| 23    | Complete (merged)        | PR #53                                  | 2026-12-12 | Private storage, homework and resources, parent view and downloads (ADR-0030)                                                 |
| 24    | Complete (merged)        | PR #53                                  | 2026-12-12 | Timetable with clash checks, syllabus units, lesson progress (ADR-0031)                                                       |
| 25    | Complete (PR open)       | PR #54                                  | 2026-12-12 | Jobs, WhatsApp receipts, consent gate, webhook, resend, usage (ADR-0032). Mock only                                           |
| 26    | Complete (PR open)       | PR #55                                  | 2026-12-12 | Resolver, settings, opt-outs, email channel, reminders (off), history (ADR-0033)                                              |
| 27    | Complete (PR open)       | PR #56                                  | 2026-12-12 | Tasks, temporary grants, approval engine with fee changes (ADR-0034)                                                          |
| 28    | Complete (PR open)       | PR #57                                  | 2026-12-12 | Owner dashboard: students, attendance, fees = 18B reports, waiting work (ADR-0035)                                            |
| 29    | Complete (PR open)       | PR #60                                  | 2026-12-12 | CarryON workspace, settings, boundary in CI, providers, budget guard (ADR-0036)                                               |
| 30    | Complete (merged)        | PR #61                                  | 2026-12-12 | YouTube OAuth with PKCE, encrypted tokens, refresh, revoke on disconnect (0037)                                               |
| 31    | Complete (PR open)       | PR #63                                  | 2026-12-16 | Content projects, AI metadata, versions, review and approval (ADR-0038)                                                       |
| 32    | Complete (PR open)       | PR #63                                  | 2026-12-16 | Direct resumable upload, processing status (ADR-0039). CORS manual test outstanding                                           |
| 33    | Complete (PR open)       | PR #63                                  | 2026-12-16 | Thumbnail briefs, checks, checklist approval, send (ADR-0040)                                                                 |
| 34    | Complete (PR open)       | PR #63                                  | 2026-12-16 | Live scheduling, stream binding, state (ADR-0041). OBS manual test outstanding                                                |
| 35    | Complete (PR open)       | PR #63                                  | 2026-12-16 | Live chat classification, drafts, approval inbox, stop switch (ADR-0042)                                                      |
| 36    | Complete (PR open)       | PR #63                                  | 2026-12-16 | Transcripts, chapters, notes, quizzes, library link (ADR-0043)                                                                |
| 37    | Complete (PR open)       | PR #63                                  | 2026-12-16 | Shorts candidates, render worker, preview, approval (ADR-0044). Worker host needed                                            |
| 38    | Complete (PR open)       | PR #63                                  | 2026-12-16 | Weekly AutoPilot, off by default, caps, approval-first (ADR-0045)                                                             |
| 58    | Code done, gate unsigned | branch phase/58-61-education-foundation | 2026-12-19 | Feature switches, health check, heartbeats, ops:check, runbooks (ADR-0063). Signatures, server setup, phone tests outstanding |
| 59    | Code done (PR open)      | branch phase/58-61-education-foundation | 2026-12-19 | Daily lesson record, reviewed AI concepts, corrections, explicit syllabus tick (ADR-0064). Entry time measured in Phase 65    |
| 60    | Code done (PR open)      | branch phase/58-61-education-foundation | 2026-12-19 | Objectives, prerequisites (no loops), references, AI processing gate (ADR-0065)                                               |
| 61    | Code done (PR open)      | branch phase/58-61-education-foundation | 2026-12-19 | Age bands, teacher-reviewed activities, worksheet PDF, student view (ADR-0066). Exit manual run outstanding                   |
