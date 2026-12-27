# Institute OS — Roadmap (not built yet)

Everything below is **not built yet**. Tick a box only when the code is merged **and** its tests pass.
Checked against `AmitAgent/institute-os` on 19 Dec 2026, after Phase 57 (ADR-0062, migration 0067). Phase, migration
and ADR numbers are suggestions: take the next free ones. Phases 58 to 66 are the education layer described in
`docs/vision/education-impact.md`; Phases 67 to 73 are the learning continuity work described in
`docs/vision/student-learning-continuity.md`.

This file replaces `FUTURE-FEATURES.md` and includes the requirements of
`EXAM_RESULT_PUBLISHING_AND_PARENT_NOTIFICATIONS.md` (result publishing, parent notifications and Appendix A,
owner-first features).

---

## Already built (for reference, do not rebuild)

One student identity with separate school and coaching enrollments and fee accounts · sections and batches ·
admissions with duplicate check, documents and admission numbers · public website with admission enquiries ·
teachers see only their assigned groups · attendance (present, absent, late, leave) with corrections and reasons ·
fee structures, invoices, partial and advance payments, reversals, receipt PDFs, collection reports, fee reminders ·
WhatsApp and email receipt queue with retries, delivery history, preferences, opt-outs and quiet hours (mock driver) ·
exams: papers, marks entry, submit → review → approve → publish, mark corrections with history · actual
submitter, approver and publisher stored on each mark sheet · timetable with rooms and clash detection · tasks (open,
in progress, completed, closed), approvals for fee structure changes, temporary permission grants with expiry ·
notices, homework, syllabus progress · parent portal child page: attendance, fees, receipts (PDF), homework, notices ·
AI CarryON: promo Shorts for the institute (Phase 92, ADR-0101). Live class scheduling, live chat, transcripts, notes,
quizzes, lecture clips and the weekly AutoPilot were built in Phases 31 to 38 and retired by Phase 92.

---

## Rules every phase follows

- [ ] Services in `src/modules/<module>/`, schema in `src/lib/db/schema/<area>.ts`, thin server actions only.
- [ ] Every write: permission check in the service, one transaction, `writeAuditLog` with the **actual** member.
- [ ] Database enforces the rules (CHECK constraints, guard triggers); each migration has a `drizzle/down/` file;
      bump the count in `tests/integration/migrations.test.ts`.
- [ ] One ADR per phase in `docs/decisions/` and a section in `docs/development/<area>.md`.
- [ ] Every new admin page gets a screen key in `src/modules/assistant/screens.ts`, and every new feature its help
      articles in `src/modules/assistant/help/` (Hindi and English), so the assistant can open and explain it.
- [ ] Unit tests for rules, integration tests for services, including tenant isolation and wrong-role refusal.
- [ ] Parents see only children with a verified link; no real data in seeds; no personal data in logs.
- [ ] Provider sending (WhatsApp, email) always through the outbox and background jobs, never inside a web request.
- [ ] Before merge, all of these pass: `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test`,
      `npm run test:db`, `npm run check:boundary`, `npx drizzle-kit check`.

---

## Phase 39 — One-click WhatsApp to parents of absent students

Builds on: the `absence` event in `NOTIFICATION_EVENTS`, the guardian `attendance` preference, the Absence switch in
Admin › Messages, and the receipt queue pattern in `src/modules/notifications/queue.ts`.

- [x] Button on a **submitted** register: “Send WhatsApp to parents of absent students (N)” with a count and a
      message preview before confirming.
- [x] Per-student “Message parent” button beside each absent row (single resend).
- [x] Institute setting `absence_mode`: `off` (default) / `button` / `auto` (queue on submit).
- [x] Only **absent** triggers a message; late, leave and present never do.
- [x] Approved template (variables only, no free text): “{student} आज {date} को {group} की कक्षा में अनुपस्थित रहे।
      — {institute}”.
- [x] Idempotency key `absence:<sessionId>:<enrollmentId>:<guardianId>`, so a double click never sends twice.
- [x] Optional correction message when absent is corrected to present (second template).
- [x] Per-student status on the register: Queued / Sent / Delivered / Failed / Opted out / No WhatsApp number.
- [x] `attendance_sessions.absence_alerts_sent_at` and `_sent_by` (the actual member).
- [x] New permission `attendance.notify` (teacher: own groups only; owner and principal: all).
- [x] Tests: absent only · opted-out and unverified skipped · one job per guardian on retries · teacher limited to
      own groups · tenant isolation · `auto` and `off` modes.

## Phase 40 — Exam result publishing, parent results and result notifications

Builds on: mark sheet workflow (`submitMarkSheet`, `approveMarkSheet`, `publishMarkSheet`, `correctMark`),
`submitted_by_user_id` / `approved_by_user_id` / `published_by_user_id`, and the parent-portal module.

**Parent portal**

- [x] `/parent/results`: published results only, per child and exam (subject, marks, max, grade, pass/fail; rank
      only if the institute turns ranks on). Guardians with several children can switch between them.
- [x] Turn the placeholder `/parent/fees` tab into a summary of all children, linking to each child page.
- [x] Never show draft, submitted, in-review or withdrawn marks; missing marks are never shown as zero.
- [x] Notification links go to sign-in and then the authorised result page; no permanent public links.
- [x] Server-side check on every request; changing a student, result or tenant id never exposes another child.

**Publication and correction**

- [x] Publication versions: `result_publications` (exam, scope snapshot, `published_by` = actual member,
      `published_at`, version, status).
- [x] States `corrected` and `withdrawn` (by policy), with reason and actor; earlier versions are kept, never
      overwritten; the portal shows which version is current.
- [x] Optional “corrected result available” notification.
- [x] Separate permissions as in the spec, mapped to the repo naming: `exams.distribute`, `exams.resend`,
      `exams.configure_notifications` (existing: `exams.enter`, `exams.approve`, `exams.publish`), each limited to the
      member's branch, program, class, section or batch.

**Distribution (separate from publishing)**

- [x] One-click bulk distribution: choose branch/program → class/section **or** course/batch → exam.
- [x] Preview before sending: eligible students; students with missing or unpublished marks; guardians with an
      eligible channel; guardians opted out or without a valid contact; excluded students with reasons.
- [x] One private notification per guardian–child–publication; never a shared class message with marks.
- [x] Message without marks, grades or rank: “{student} का {exam} परिणाम अब उपलब्ध है। विस्तृत परिणाम देखने के लिए
      Parent Portal में लॉगिन करें।” (English version too), in the guardian's language.
- [x] Automatic distribution on publish: setting `auto_notify_guardians_on_result_publish`, off by default, per
      institute, program or exam type; the Publish button states whether notifications will be queued.
- [x] Automatic jobs are created in an outbox **after** the publish transaction commits; a provider failure never
      unpublishes a result.
- [x] `result_distribution_batches` (mode `manual_bulk` / `automatic_on_publish`, scope, `initiated_by`, counts,
      status `not_started | preview_ready | queued | partially_sent | completed | failed | cancelled`).
- [x] `result_notification_deliveries` per recipient: masked destination, template, provider message id,
      idempotency key, attempts, last error, and status `pending`, `queued`, `processing`, `sent_to_provider`,
      `delivered`, `read`, `failed`, `retry_scheduled`, `cancelled` or `skipped`. Reuse `notification_jobs` where it
      fits rather than duplicating it.
- [x] Individual resend from a student's delivery record (never republishes or changes the result).
- [x] Retry failed, with bounded backoff for transient errors; no retry for invalid numbers or opt-outs.
- [x] Pause or cancel the unsent jobs of a batch.
- [x] “Delivered” and “read” only when the provider reports them; accepted ≠ delivered.
- [x] Panel on the exam page: Result: Published · Eligible guardians · Queued · Sent · Delivered · Failed ·
      Skipped (reasons) · actions Preview / Send / Delivery report / Retry failed.
- [x] History shows the actual actors: marks entered by, submitted by, approved by, published by, sent to parents
      by. Permission grants are shown separately (“Permission granted by: Owner”), never as the actor.
- [x] Coaching batch and test distribution works without school class or section fields.

**Tests (from the spec)**

- [x] Guardian A cannot open Student B's result; a guardian with two children sees both and nothing else.
- [x] A student in school and coaching sees the right context for each enrollment.
- [x] A class distribution never includes another section or branch; a batch distribution only that batch.
- [x] Draft or unapproved results cannot be distributed.
- [x] Repeated publish, repeated clicks and duplicate job runs give one delivery per guardian and version.
- [x] Provider timeout + retry does not duplicate; an invalid number fails without affecting portal access.
- [x] One failed recipient does not stop the others; partial completion is shown.
- [x] Opted-out guardians are not messaged; a corrected result is distinguishable from the earlier one.
- [x] Tenant A cannot see Tenant B's batches or deliveries; every action is audited with the actual member.

## Phase 41 — Report cards and exam analysis

- [x] Report card PDF per student per exam or per term: header and logo, student, class/batch, subjects × exams,
      total, percentage, grade, term attendance %, teacher remark, signature line; published marks only.
- [x] Bulk generate for a class or batch; preview; download as zip; stored privately via the files module,
      served by short-lived authorised links.
- [x] Parents download their own child's report card from Results.
- [x] `report_card_templates` (which exams make a term, remark on/off) and `report_cards` (student, term, file, hash).
- [x] Hindi names render correctly (reuse the receipt PDF fonts).
- [x] Analysis page: per subject average, highest, lowest, pass %; class, section and batch comparison; student trend
      across chapter, weekly and mock tests; published marks only.

## Phase 42 — Fees: receipt balance, refunds, scholarships, expenses

- [x] Receipt PDF shows “Balance after this payment”, stored at payment time (`receipts.balance_after_paise`); old
      receipts print without it; reprints never change.
- [x] Refunds as audited entries (separate from reversal of a wrong entry), with reason and approval.
- [x] Adjustments (write-off, correction) as audited entries; nothing financial is ever deleted.
- [x] Expenses and a cashbook: categories, amount, method, paid by, bill attachment; daily cashbook by method;
      payment-method reconciliation report.
- [x] Reports: concessions, refunds and expenses per month; exports permission-checked and audited (the
      concessions column comes with Phase 43).

## Phase 43 — Concessions and scholarships with approval

- [x] Concession types per institute: sibling, merit, staff child, hardship, scholarship, one-time waiver, as a
      percentage or fixed amount, per fee head, for a period or until ended.
- [x] Proposed by `fees.propose`, decided via the approvals engine (new action `fee_concession`); owner can require
      approval above a limit.
- [x] Invoices generated after approval include a negative “Concession” line; past invoices never change; never
      below zero.
- [x] Tables `fee_concession_types`, `fee_concessions` (status `proposed | approved | rejected | ended`, proposer,
      decider); invoice line kind `concession`.
- [x] Tests: unapproved never applies; audit for propose, approve and end.

## Phase 44 — Staff attendance, leave and substitutes

- [x] Staff attendance (daily present / absent / half day / leave), marked by the staff member or a coordinator.
- [x] Leave requests: dates, half day, type, reason; approve or reject by policy; optional yearly leave balance.
- [x] On approval, list affected timetable slots and attendance groups; assign a substitute per slot.
- [x] Substitute gets dated, group-limited rights only (`TEACHER_ASSIGNMENT_KINDS` value `substitute` with start and
      end), ending automatically.
- [x] Notify affected teachers (and parents or students, by preference) when a published schedule changes.
      Teachers: a task for the substitute. Students and parents: “Class changes this week” in the portals; guardians
      who allow notices get a `class_cover` message when the office presses “Tell parents” (Phase 50, ADR-0058).
- [x] Permissions `leave.request`, `leave.decide`, `staff_attendance.mark`.
- [x] Tests: substitute limited to covered groups and dates; rejected leave grants nothing; overlaps refused.

## Phase 45 — Owner Command Centre and reports

- [x] One home screen for Sir with live, labelled figures, each linking to its records:
  - [x] Today's attendance and **classes/batches whose attendance is not yet submitted**
  - [x] Teacher attendance, absences and pending leave requests
  - [x] Today's collections and outstanding totals (exists: move into the command centre)
  - [x] New admission enquiries and **follow-ups due**
  - [x] Open parent complaints
  - [x] Results awaiting review, approval or publication, and notification delivery failures
  - [x] Overdue tasks and pending approvals (exists: move into the command centre)
  - [x] Timetable changes and substitute requirements
- [x] Missing-submission tracking: attendance not submitted, marks not entered, by teacher.
- [x] Charts: attendance % by day, collections by day and month, outstanding by branch/program, student strength,
      new enrollments per month, admissions funnel (enquiry → application → approved → enrolled). Plain server-side
      SVG with a table fallback.
- [x] Daily and monthly owner reports with date, branch, program, class/section and batch filters: attendance,
      teacher attendance and leave, collection by method, outstanding and overdue accounts, admissions pipeline,
      result status, complaints, tasks and approvals.
- [x] Explicit export permission; sensitive exports audited.
- [x] Figures always come from recorded data; never estimated.

## Phase 46 — Enquiry follow-ups, complaints and communication centre

- [x] Enquiry follow-ups: assign an owner and due date, record calls and outcomes, escalate overdue ones to Sir.
- [x] Parent complaints and requests: category, priority, status, assigned staff, response history, resolution.
- [x] Parents raise complaints, queries and meeting requests from the portal; one family never sees another's.
- [x] Overdue or unresolved items escalate to the owner. (Listed in the Command Centre, Phase 45; no message is sent.)
- [x] Communication history per family for authorised staff.
- [x] Public website announcements: notice audience `public`, shown on `/` and `/announcements`, managed by
      `public_site.manage`, never with student names. (A separate `public_announcements` table: see ADR-0053.)

## Phase 47 — Student portal

- [x] Student login (invited by the institute; young students may use the guardian's login and choose the child).
- [x] Timetable for the student's sections and batches.
- [x] Homework and resources; notes and quizzes from live classes.
- [x] Published results and report cards.
- [x] Read-only; no fees; no other students' data; tests for enrollment scoping.

## Phase 48 — AI Institute Assistant

- [x] Ask in Hindi or English: “आज कितने बच्चे absent हैं?”, “किसकी फीस बाकी है?”, “इस महीने कितनी फीस आई?”.
- [x] The model only picks from fixed read tools that call existing services with the asking member's own access:
      `attendanceSummary`, `absentStudents`, `pendingFees`, `collections`, `examResults`, `pendingApprovals`,
      `overdueTasks`. No SQL, no raw database access.
- [x] Actions (send an absence alert, create a task) are proposed as a card and run only after confirmation.
- [x] Answers show numbers with a link to the source screen.
- [x] Budget and usage log like CarryON (`assistant_usage`: tokens, cost, tool names, no content); permission
      `assistant.use` (owner and principal by default). Kept separate from CarryON.
- [x] Tests: prompt-injection set refused; a teacher asking about another batch is refused; tool arguments validated.

## Phase 49 — Online payment gateway

- [x] Parents pay from the portal (UPI, card) via Razorpay or Cashfree.
- [x] Amount from the invoice on the server; signed webhook verified; idempotent on the gateway payment id.
- [x] Confirmed payments go through `recordPayment` (method `online`) and queue the receipt and WhatsApp message.
- [x] Refunds through the audited refund path; settlement reconciliation report.
- [x] `payment_intents` (invoice, amount, order id, status, expiry); keys only from the environment; test mode first.

## Phase 51 — Parent–teacher meeting scheduling

- [x] Meeting days per branch: date, minutes per meeting, a note for families; draft → open → closed, or cancelled.
- [x] Teachers' sittings with hours and room; "open to all families" for a principal or counsellor.
- [x] Parents book a free time with their child's own teachers in the portal until the day before, and cancel.
- [x] No double booking: one meeting per slot and per child and teacher, none at the same time (also under races).
- [x] Staff book for a family that phoned; teachers see only their own meetings and record met / did not come with a
      staff-only note.
- [x] Permissions `ptm.attend`, `ptm.manage`; ADR-0059.
- [x] Tests: only the child's teachers; one family never sees another's booking; booking window; frozen history.

## Phase 52 — Sir's personal assistant (ask, open, explain, do — from every page)

Today the Assistant knows 7 questions on one page. Goal: Sir runs the institute by asking, in Hindi, English or
Hinglish, from any screen: “इस महीने की फीस रिपोर्ट दो”, “कल सुबह 10 बजे की live class schedule करनी है”, “ये
feature कैसे काम करता है?”, “अभी कौन सी setting करनी चाहिए?”. The Assistant answers with real numbers, opens the
right page, explains the feature, suggests settings, and prepares any action for him to confirm. The Phase 48 safety
design stays: **the model only chooses from fixed tools; the server answers; the model never sees institute data;
nothing changes without Sir confirming on the normal form.** Write ADR-0060 (builds on ADR-0056).

### Ask Assistant on every page

- [x] An “Ask Assistant” button on every admin screen (header and a floating button on phones) for `assistant.use`
      holders. It opens a side panel; the answer, links and proposal cards work the same as on the Assistant page.
- [x] The panel knows which screen Sir is on as a fixed screen key (for example `live-class-schedule`,
      `fee-account`, `attendance-register`), never the data on it. “ये page कैसे काम करता है?” and “यहाँ क्या करूँ?”
      answer for that screen. When the screen shows one record (a student, a batch, an exam), the server may use it
      as the “current” student, batch or exam; the model only sends `"student":"current"`.
- [x] Every screen in the app has a screen key in one registry (`src/modules/assistant/screens.ts`): key, Hindi and
      English name, path, permission. A test fails if a page has no key.

### Open any page (“redirect me”)

- [x] `openScreen` tool: the model picks a screen key from the registry plus optional filters (period, branch,
      program, batch, student); the server checks the permission and returns the link with filters filled in. A “ले
      चलो / Go” button opens it; an owner setting can open it straight away. Screens Sir may not open are refused.
- [x] Works for every area, for example: live class pre-schedule, YouTube channel, AutoPilot, fee structures,
      record payment, attendance register, mark entry, result publishing, notices, Messages settings, staff leave,
      timetable, admissions enquiries, Command Centre, reports, Assistant budget.

### Explain features and suggest settings

- [x] `explainFeature` tool: the model picks a topic key (or the current screen); the server returns a fixed help
      article in Hindi or English: what it does, steps, who can do it, related settings, with links. Help articles
      live in the repo (`src/modules/assistant/help/<key>.hi.md` and `.en.md`) and are written by people, not by the
      model, so they are never made up. Every new phase adds its help articles (add this to the phase rules).
- [x] `suggestSettings` tool (“अभी क्या setting करनी चाहिए?”): the server checks the real setup and time of day and
      returns a checklist with links, for example: WhatsApp templates not linked or not approved, fee reminders not
      approved, absence messages off, quiet hours, Assistant budget at 0, no live class scheduled this week, registers
      not taken by 11:00, marks waiting for approval, results ready to publish, YouTube not connected, backups not run.
- [x] `whatCanYouDo` tool: lists what the Assistant can do on the current screen and overall, with example questions.

### Reports on request

- [x] `runReport` tool: the model picks a report key and period (and optional branch, program, batch); the server
      opens the existing report with those filters and offers its CSV or PDF export. Covers the Phase 45 owner report,
      collections, outstanding, defaulters, expenses and cashbook, attendance, admissions funnel, results analysis,
      staff attendance and leave, online payments, message delivery.
- [x] Short answers are shown in the panel as well (totals and the top 10 rows); the full report is one tap away.

### Do things (prepared by the Assistant, confirmed by Sir)

- [x] `prepareAction` tool: the model picks an action key and bounded arguments; the server opens the existing form
      for that action with the fields filled in, and Sir checks and confirms there. The form's own service checks
      permission, branch and state again. Actions: schedule a live class (title, batch, date, time; “कल सुबह 10 बजे
      Physics की live class”), create a task, enquiry follow-up, notice draft, reply to a parent request, absence
      message to parents, fee reminder for one family, record a payment, give leave or a substitute, add a student to
      a batch, add a timetable slot, create an exam or paper, publish results.
- [x] Money, results and messages to parents always need the confirm screen, even if a “go straight there” setting
      is on. Nothing is deleted from the Assistant.
- [x] When an argument is missing (“live class schedule करो” without a time), the form opens with what is known and
      the Assistant says what is still needed; it never guesses dates, amounts or people.

### How it works

- [x] Up to 3 tool calls per question (“आज absent कौन है और उनकी फीस कितनी बाकी है?”): the model returns a JSON
      list of at most 3 choices; the server runs them in order and shows one combined answer. Still strict schemas,
      bounded arguments, no ids or SQL from the model.
- [x] Find people and groups by what Sir says: student by name, admission number or guardian phone; guardian by name
      or phone; staff by name; batch, course, class and section by name (the Phase 48 matcher extended). Hindi and
      English spellings both match (“राहुल” and “Rahul”). Several matches → a pick list, never a guess.
- [x] Follow-up questions in the same conversation (“उसके पापा का नंबर?”, “और पिछले महीने?”): the server keeps the
      last student, guardian, batch, exam and period for 30 minutes on the server only; the model can only send
      `"student":"previous"` and similar, never the stored values.
- [x] Answers as cards and tables, up to 20 rows with “show all” linking to the full screen or its CSV export, and
      always the screen the numbers come from. Hindi when the question is in Devanagari, as today.
- [x] “I don't know” is honest: a question no tool covers is answered with the list of things Sir can ask, plus a
      “request this question” button that records the question text for the developer (owner choice, off by default).

### Answer questions with real data (each tool calls the existing service with the asker's own access)

- [x] Students and families: `studentProfile` (class or batch, enrollments, guardians, fee balance, attendance % this
      month, last result, open requests), `guardianContact` (names and phones, verified status), `studentStrength`
      (by branch, program, batch, class), `newAdmissions` (period), `batchRoster`, `batchSeats` (capacity, seats
      free).
- [x] Admissions: `enquiryList` (status, period, source; “admission enquiry list”), `dueFollowups` (today, overdue,
      by owner), `applicationsPending`, `admissionsFunnel` (enquiries → applications → admitted, period).
- [x] Fees and money: `studentFees` (invoices, paid, balance, last payments, receipts), `feeDefaulters` (top N by
      amount or days overdue, per batch or branch), `collectionsByMethod`, `outstandingByBranchProgram`,
      `concessionsActive`, `refundsPending`, `expenses` (period, category), `cashbookToday`, `moneyInOut` (month),
      `onlinePayments` (period, settlement).
- [x] Attendance: `studentAttendance` (student, period, %), `lowAttendance` (below a % over the last N days),
      `missingRegisters` (today), `groupAttendanceTrend` (batch or section, last 4 weeks).
- [x] Exams and results: `studentResult` (student, exam), `studentTrend`, `toppers` (exam, batch), `marksPending`
      (sheets not submitted or not approved), `resultsUnpublished`, `reportCardsPending`.
- [x] Staff: `staffToday` (present, absent, on leave), `staffContact`, `leaveBalance`, `coverToday` (substitutes),
      `teacherOf` (who teaches a batch or subject).
- [x] Timetable and teaching: `timetableToday` (whole institute, a batch or a teacher), `syllabusProgress` (batch,
      subject).
- [x] Parents and communication: `openRequests` (complaints, queries, meetings; overdue first), `familyHistory`
      (one family), `noticesRecent`, `messageFailures` (WhatsApp and email that failed or were skipped, with reason).
- [x] Owner summary: `todaySummary` and `monthSummary` built on Phase 45 `dashboardToday` and `ownerReport`
      (“आज का पूरा हाल बताओ”): admissions, fees in and due, attendance, staff, results, open requests, overdue tasks.

### Privacy, permissions and cost

- [x] Every tool checks the same permission as its screen (`fees.read`, `attendance.review`, `students.read`, …) and
      the asker's branches. Contact details (phones, addresses) need a new `assistant.contacts` permission, owner by
      default. A teacher with `assistant.use` still gets only their own groups.
- [x] The model still receives only instructions, today's date, the question, the current screen key and the names
      of follow-up slots; never names, phones, amounts or results. Tap-to-call shows a number only with
      `assistant.contacts`. Usage log as today: tokens, cost and tool names, no content.
- [x] Optional, owner switch, off by default: a short spoken-style summary written by the model from **numbers only**
      (counts and totals, no names, phones or student data), shown under the server's own answer and marked “AI
      summary”. If unsure, leave this off.
- [x] Questions and answers are not stored. Optional owner switch: keep the last 20 questions (text only, the owner
      can clear them) for quick re-asking.
- [x] Budget: multi-tool questions use one model call; the worst case still has to fit the monthly limit.

### Sir's phone

- [x] The panel and the Assistant page work well on a phone: large text box, quick-question chips that change with
      the screen (“आज absent”, “फीस बाकी”, “आज का हाल”, “live class schedule करो”, “ये कैसे काम करता है?”), tables
      that scroll sideways, tap-to-call on phone numbers.
- [x] Voice question using the browser's own speech-to-text (Hindi and English), only if the browser supports it;
      the audio never goes to the institute's server or the model.

### Tests

- [x] One test per tool: right numbers, permission refused for a member without access, branch scoping, Hindi and
      English answers.
- [x] Screens and help: every page has a screen key and a Hindi and English help article; `openScreen` refuses screens
      without permission; `prepareAction` never saves anything by itself (only the confirmed form does).
- [x] Multi-tool and follow-up: at most 3 tools; “previous” without a stored value asks again; stored context expires
      after 30 minutes and never crosses users or institutes.
- [x] Prompt-injection set grows: asking for SQL, other institutes, other users' data, raw phone lists or to
      “ignore the rules” all end in `none` or a refusal.
- [x] The request sent to the provider is checked in tests to contain no names, phones, amounts or ids from the
      database.

## Phase 53 — Backups and restore drill (before any real student data goes live)

Data safety comes before new features (ADR-0061). If the app fails we restart it; if the database leaks or is lost,
families and institutes are hurt. Runbook: `docs/operations/backup-and-restore.md`.

- [x] `scripts/backup-db.sh`: nightly `pg_dump` of every database, encrypted with `age` to a public key while it is
      written (no plain dump on disk), SHA-256 file, 30 daily and 12 monthly copies, off-site upload with `rclone`,
      non-zero exit on any failure so cron can alert.
- [x] `scripts/restore-drill.sh`: on the owner's machine, download the newest backups, check the SHA-256, decrypt,
      restore into a throwaway database, print row counts and the newest audit entry, drop it.
- [x] `scripts/backup-preflight.sh`: checks tools and versions, public key only on the server, read-only role,
      private local folder, off-site upload and failure mail (ADR-0083). `npm run ops:check` alerts `backup_missing`
      or `backup_stale` (older than 26 hours) when `BACKUP_LOCAL_DIR` is set.
- [ ] Generate the backup key pair on the owner's laptop; private key in a password manager and on paper.
- [ ] Off-site bucket in a separate account with two-factor login; `rclone` remote `backup`; immutable uploads.
- [x] Read-only `backup_reader` role: made by `npm run db:roles` (Phase 54), including tables of later migrations.
- [ ] On the server: `db:roles` and `backup-preflight.sh` run; cron at 02:30 with a failure alert to the owner
      (go-live checklist S3–S5).
- [ ] First restore drill passes; record its date in the runbook; repeat monthly.
- [ ] Point-in-time recovery (WAL archiving or a managed database with PITR) before the third paying institute.

## Phase 54 — Database hardening

- [ ] Database reachable only from the app (localhost or private network); firewall blocks 5432; admin over SSH.
      Steps written in `docs/operations/database-security.md`; applied on the server: go-live checklist S7.
- [x] `sslmode=verify-full` whenever app and database are on different machines (staging and production refuse a
      remote database URL without it); HTTPS on every institute domain (`AUTH_BASE_URL` must be https).
- [x] Separate roles: `app_rw` (rows only, no DDL, no audit edits), `migrator` (owner, deploys only), `backup_reader`
      (read-only), made by `npm run db:roles`. `npm run db:migrate` uses `MIGRATION_DATABASE_URL` (required on
      servers); `ops:check` alerts `db_role_too_powerful` if the app connects with more. Applied on the server: S3.
- [x] Secrets only in the host's environment; rotation steps for `AUTH_SECRET`, `CARRYON_TOKEN_KEY`, database and
      provider keys written in `docs/operations/database-security.md`.
- [ ] Two-factor login on hosting, database provider, backup storage, domain registrar, GitHub and owner email
      (go-live checklist S8).
- [x] Bulk exports audit-logged with who, when and how many rows: fee and expense CSVs (rows added in Phase 54),
      the owner report CSV and the report-card zip already did. There is no student or guardian CSV export.

## Phase 55 — One database per institute

- [x] Control database: institutes, domains, database name, status. Per-institute PostgreSQL database and role that
      can connect only to its own database. Behind the switch `DATABASE_MODE=per_institute` (ADR-0086); `single`
      stays the default.
- [x] Request routing: host → institute (ADR-0003) → that institute's connection pool (bounded, idle pools closed);
      services keep calling `getDb()`. `tenant_id` columns stay as defence in depth.
- [x] `npm run db:migrate` runs every institute database in turn and stops on the first failure; status per database.
- [x] Background jobs and cron loop over institute databases (`acrossAllInstitutes`).
- [x] `npm run institute:create` (database, role, migrations, owner, domain) and `institute:export` (full dump for an
      institute that leaves).
- [x] Backups and restore drill per institute database (scripts already accept many URLs;
      `npm run institute:databases -- --backup-urls` prints them).
- [x] Tests: a request for institute A can never open institute B's database; a missing or suspended institute gets
      no connection.

## Phase 56 — Second locks and alerts

- [x] PostgreSQL Row-Level Security on every tenant table, keyed on `app.tenant_id` set per connection checkout from
      the request's host (ADR-0085); the app role cannot bypass it. Tests prove a query without the setting returns
      nothing; `npm run test:db:app-role` runs the shared-fixture integration tests as `app_rw` in CI.
- [x] Two-factor login for owner and admin accounts in the app (ADR-0084: authenticator app and backup codes at
      `/account/security`; switch `identity.two_factor_required` makes it compulsory for owner and principal;
      provider reset `npm run access -- reset-two-factor`).
- [x] Alerts to the owner for unusual activity: bulk export, many failed sign-ins, sign-in from a new device at night,
      two-factor switched off (`/admin/security-alerts`, cron, acknowledge only).
- [x] Retention and deletion: `institute:leave` (grace ≥ 30 days), `institute:export` (every row and file, with a
      manifest), `institute:erase` (superuser, after grace and export; counts-only ledger). Legal advice on the DPDP
      Act is still for the provider to take before the first departure.

## Phase 57 — Institute OS maintenance charge (₹1,111 a month)

ADR-0062. The owner sees the fixed monthly charge to Institute OS; only the provider records payments.

- [x] `maintenance_charges` table (migration 0067): one row per institute per month, due / paid / waived, CHECKs
      for a paid month's date and reference and a waived month's note, no deletes.
- [x] Owner-only `maintenance.view`; `/admin/maintenance` page: ₹1,111 a month due by the 10th, this month's status
      (overdue after the 10th), what it covers, what is paid separately, how to pay, earlier months.
- [x] `npm run maintenance` for the provider: `--list`, `--paid --reference [--paid-on]`, `--waive --note`, `--due`;
      audit-logged as a script.
- [x] Screen key and Hindi/English help so the assistant can open and explain it; unit and integration tests.
- Superseded by Phase 57.1 (prepaid recharge).

## Phase 57.1 — Maintenance recharge (prepaid, like a phone recharge)

ADR-0062 (amendment). Replaces Phase 57's monthly bill: there is no "overdue", only "valid till".

- [x] `maintenance_recharges` table (migration 0072, drops `maintenance_charges`): 1–12 months, paid (months ×
      ₹1,111, date and reference) or free (with a reason); start and end dates checked by the database; a trigger
      keeps every row and only allows cancelling an active one.
- [x] Recharges stack: a new one starts the day after the current one ends, or today once it has ended.
- [x] States: active → ending soon (last 7 days, owner banner) → grace (7 days, banner for all staff) → blocked.
- [x] Blocked: `requirePermission` / `requireApiPermission` refuse every admin permission and send the owner to
      `/admin/maintenance`; parent and student portals and the maintenance page stay open; no data is touched.
- [x] Page: valid till and days left, 1/3/6/12-month amounts with UPI pay links, history with cancelled rows.
- [x] `npm run maintenance`: `--list`, `--recharge N --reference [--paid-on]`, `--free N --note`,
      `--cancel-last --note`; audit-logged as a script.
- [ ] On the server: set `MAINTENANCE_UPI_ID` and `MAINTENANCE_PAYEE_NAME`; record each institute's first recharge
      (free if agreed) right after setup.
- [x] Later: WhatsApp reminder to the owner 7 days and 1 day before the end; online payment of the recharge (ADR-0084:
      `npm run maintenance -- --owner-whatsapp`, `MAINTENANCE_PAYMENT_DRIVER`, webhook `/api/webhooks/maintenance-payments`).

## Education layer — Phases 58 to 66

Source: `docs/vision/education-impact.md` (Education Impact & Institute Enablement Vision; its phases A to F map to
the phases below). Order matters: each phase has an exit condition, and the next one starts only when it is met.
Reuse what exists (students, enrollments, sections, batches, subjects, `syllabus_units`, `lesson_progress`,
`timetable_slots`, `learning_items`, `resource_assignments`, the student portal, CarryON learning drafts, the
Assistant budget pattern). Do not create a second student, class, subject or teacher identity, and do not rewrite
working parts to fit the vision's conceptual model. ADR numbers 0063 onwards and migrations 0068 onwards are
suggestions: take the next free ones.

### Rules every education phase (59 to 66) also follows

- [ ] **Official record and AI suggestion stay apart.** AI output is stored with `source` (`teacher`, `ai_draft`) and
      `review_status`; nothing AI-made reaches a student, a parent or an official table until a named teacher has
      reviewed it. AI never writes marks, attendance, `lesson_progress` or fees.
- [ ] **Evidence, not mind-reading.** The system records what a student did (attempts, checks, teacher observations)
      and never infers emotion, intelligence, personality, learning disability, family background or "ability
      labels". Insights name concepts and show their evidence; they never label a child.
- [ ] **No ranking of children in front of children.** No public leaderboards, no ranks, no comparisons between
      students in the student or parent views. Encouragement text comes from a fixed, reviewed bank.
- [ ] **The model never sees student names, phones, marks or ids.** It receives concept text, approved resource
      excerpts and bounded settings, as in ADR-0056 and ADR-0060. The request sent to the provider is checked in tests.
- [ ] **Authorised resources only.** A textbook or paper is processed only when its `authorised_use` is recorded;
      whole books are never copied; pages are referenced, not republished.
- [ ] **Age-appropriate by construction.** Every activity has an age band and language; a student sees only activities
      for their band and assigned group.
- [ ] **Feature flags.** Each phase ships behind a per-institute flag (`education.<area>`), off by default, so a pilot
      can start small and be switched off without losing records.
- [ ] **Low bandwidth and offline alternative.** Every student-facing step saves as it goes, is safe to retry
      (idempotency key), and has a printable alternative.
- [ ] **Cost under control.** AI use is counted per institute with a monthly hard stop (same pattern as
      `assistant_budgets` and the AutoPilot caps); a stop never breaks the non-AI workflow.
- [ ] **Release gate** (vision §20) is ticked in the phase's ADR before merge: intended user completes the workflow,
      allowed and forbidden roles tested, tenant isolation tested, mobile and low-bandwidth checked, accessibility
      considered, monitoring and support steps written, AI content reviewed, the institute understands the cost.
      Education features also check age suitability, objective alignment, accuracy, constructive feedback and
      evidence of usefulness.

## Phase 58 — Go-live gate (vision Phase A: trustworthy foundation)

Nothing in Phases 59 to 66 starts on real student data until this gate is signed. Mostly closes open boxes above;
adds what is missing.

- [ ] Phases 53 to 56 open boxes done or consciously deferred in writing: restore drill repeated, database roles,
      per-institute database, row-level security, two-factor for owner and admin.
- [x] Monitoring and alerts in code (ADR-0063): `/api/health` (anonymous ok; detailed with the cron bearer),
      heartbeats from the job runner and render worker, `npm run ops:check` (queue depth, late and failed jobs,
      abandoned renders; exit 1 on alert), scrubbed `onRequestError` log lines, owner's health panel.
- [ ] Set up on the server: uptime check, `ops:check` cron mail, log alert (`docs/operations/monitoring.md`).
- [x] `docs/operations/incident-response.md`: who is called, how an incident is recorded, how families are told,
      first-hour steps for a data leak, a lost database and a provider outage.
- [x] `docs/operations/data-ownership.md` and `institute-onboarding.md`: the institute owns its data, what the
      provider can see, what happens when an institute leaves (export, then erasure after the agreed period).
- [x] Feature flag table `institute_feature_flags` (institute, key, enabled, changed by the actual member, changed at)
      with an owner-only screen; every education phase below reads it. (migration 0068, `/admin/features`)
- [ ] Manual checks on a real phone and a desktop for Phases 16 to 57, recorded in `docs/manual-tests/`; the open
      “Gate G1” items in `docs/implementation/STATUS.md` closed or listed as accepted risks.
- [ ] Baseline measurements taken **before** rollout (see “Before switching anything on”), stored for Phase 65.
      Template: `docs/operations/baseline-measurements.md`; checklist: `docs/manual-tests/go-live-checklist.md`;
      deferrals proposed in ADR-0063; sign lines in `STATUS.md`.
- [ ] Exit: owner and provider sign the gate in `STATUS.md`: safe, stable, controlled use with real institute data.

## Phase 59 — Teacher daily lesson record (vision Phase B)

Builds on: `timetable_slots`, `syllabus_units`, `lesson_progress`, `canTeachGroup`, substitute assignments
(Phase 44), Command Centre (Phase 45).

- [x] Tables `lesson_records` (teacher, group = section **or** batch, subject, `taught_on`, optional
      `timetable_slot_id`, optional `syllabus_unit_id`, `original_note` exactly as typed, language, status
      `draft | confirmed | corrected`) and `lesson_concepts` (record, concept title, short description, sort order,
      `source` teacher / ai_draft, `review_status`). Corrections keep earlier versions.
- [x] Entry in about 30 seconds on a phone: today's slots listed, class and subject pre-filled, one text box in
      Hindi, English or Hinglish. Browser speech-to-text only when supported; audio never reaches the server.
- [x] Optional “Structure my note” (AI): proposes topics and concepts from the teacher's note; the teacher confirms,
      edits or removes each one. The original note is always kept next to the structured version.
- [x] Confirming a lesson may offer to move the syllabus unit to in progress or completed **through the existing
      `lesson_progress` service**, after an explicit tick; never silently.
- [x] Coverage view per section or batch and subject: units taught, planned, not yet touched, dates, against
      `syllabus_units`. Lesson history with search and corrections.
- [x] A teacher records only for their own groups; a substitute only for covered slots and dates.
- [x] Command Centre tile “lessons not recorded today” by teacher (counts only; no performance score).
- [x] Permissions `lessons.record` (own groups), `lessons.review`, `lessons.read`; screen keys and Hindi/English help;
      Assistant tools `lessonsToday` and `coverageSummary` with the asker's own access.
- [x] ADR-0064 and `docs/development/lessons.md` (ADR-0063 went to the go-live gate). Migration 0069.
- [x] Tests: wrong group refused · substitute dates · tenant isolation · AI concepts never saved without review ·
      correction keeps history · `lesson_progress` changes only on the explicit tick.
- [ ] Exit: teachers can record lessons quickly and trust the resulting record (measured entry time, Phase 65).

## Phase 60 — Concepts, objectives, prerequisites and resource references (vision Phase C, part 1)

- [x] `learning_objectives` (concept, measurable statement, expected evidence type, status) and
      `concept_prerequisites` (concept, prerequisite concept, relation); a prerequisite cycle is refused by the
      service and a database check.
- [x] `resource_references` (institute, kind textbook / worksheet / video / teacher_note, title, board, edition,
      page range, link to `learning_items` or a stored file, `authorised_use`: institute_owned / publisher_licence /
      open_licence / teacher_authored, note). A reference to a book never stores the book's text.
- [x] A teacher attaches an optional reference to a lesson concept; lessons work fully without any textbook.
- [x] Documents may be processed (for example to draft activities) only when `authorised_use` is set and the owner
      has allowed it; otherwise the action is refused with the reason.
- [x] Objectives and prerequisites reviewed by a teacher before use; coverage page shows concepts without an
      objective.
- [x] Tests: cycle refused · unauthorised resource refused for AI use · references scoped to the institute ·
      published references frozen like `learning_items`.
- [x] ADR-0065, migration 0072, screens `/admin/concepts` and `/admin/concepts/references`, help topic `concepts`.

## Phase 61 — Teacher-reviewed learning activities (vision Phase C, part 2)

Builds on: Phase 36 (AI drafts only from approved sources, unsourced claims dropped), `learning_items`,
`resource_assignments`, receipt PDF fonts.

- [x] `activity_templates` (reusable per type) and `learning_activities` (concept or objective, type explanation /
      worked_example / guided_practice / question_set / visual / offline_worksheet, age band, language, content
      validated against a per-type schema, status `draft | teacher_approved | published | archived`, source,
      reviewed by).
- [x] Age bands set per institute (for example primary, middle, secondary, senior secondary); question types allowed
      per band are a configuration table, not code.
- [x] AI drafts an activity from approved lesson concepts, objectives and authorised references only; statements that
      cannot be traced to those inputs are dropped, as in Phase 36.
- [x] Every question carries an expected answer or rubric and constructive feedback text, reviewed by the teacher;
      feedback names the mistake and the next step, never “wrong” alone.
- [x] Printable worksheet PDF and a text-only low-bandwidth rendering for every activity (Hindi fonts included).
- [x] Publishing to sections or batches reuses the `resource_assignments` pattern; published content is frozen by
      database trigger; archive only.
- [x] Teacher preview as a student of the chosen age band before publishing.
- [x] Tests: unapproved never visible to students · wrong band refused · draft traceable to its inputs · model
      request contains no student data · frozen after publish.
- [ ] Exit: one complete learning experience works reliably for one defined concept (a recorded manual run).
      Template: `docs/manual-tests/phase-61-learning-experience.md`.
- [x] ADR-0066, migration 0071, screens `/admin/activities` and `/admin/activities/bands`, help topic `activities`.

## Phase 62 — Student practice and constructive feedback (vision Phase C, part 3)

Builds on: student portal (Phase 47), guardian login for young students (ADR-0055), notification precedence
(ADR-0033).

- [x] `student_attempts` (enrollment, activity, response, started, submitted, idempotency key, source student /
      guardian_helped / teacher_entered) and `attempt_feedback` (attempt, feedback text taken from the reviewed bank
      or teacher-written, never free AI text to a child).
- [x] “Practise” in the student portal for the student's own groups: one question at a time, answer saved on every
      step, safe to resume and retry on a weak connection, hints one at a time, no countdown by default.
- [x] Encouragement for effort and improvement from a fixed bank; no points race, no ranks, no streak shaming.
- [x] Offline path: print the worksheet, the teacher enters answers in bulk (`teacher_entered`), and the same
      evidence is recorded.
- [x] Young students use the guardian's login and choose the child; the attempt records who was logged in.
- [x] Retention rule for attempts set per institute (months, erased by the cron job). Deletion with the student's record policy waits for Phase 56.
- [x] Tests: student A never sees student B's attempts · enrollment scoping (school vs coaching) · retry gives one
      attempt · feedback only from reviewed text · tenant isolation.
- [x] ADR-0067, migration 0073, screens `/student/practice`, `/parent/children/<id>/practice`, `/admin/practice`, help topic `practice`.
- [ ] Exit: one child completes a practice on a real phone, resumes after a dropped connection, and a teacher types in a
      printed worksheet (a recorded manual run). Template: `docs/manual-tests/phase-62-practice.md`.

## Phase 63 — Understanding evidence and teacher insights (vision Phase D)

Replaces the “early-warning indicators” item in the later stage, with the same rule: visible evidence and human
review.

- [x] `assessment_evidence` (student, concept, type practice / explanation_check / application_check /
      delayed_retention / teacher_observation / published_test_mark, result, source reference, recorded at),
      `teacher_observations` (teacher-authored, dated, concept optional), `misconception_summaries` (concept, group,
      pattern, supporting evidence count, review status).
- [x] Explanation and application checks: short responses reviewed by the teacher; AI may suggest a rating but only
      the teacher's confirmation is saved as evidence.
- [x] Delayed retention checks scheduled a configurable number of days after a concept is taught, by a background job.
- [x] Teacher page per group and concept: evidence counts, common mistakes, “may need help with this concept” list
      showing **why** (the attempts behind it). Below a minimum amount of evidence the page says “not enough
      evidence yet” instead of a conclusion.
- [x] `learning_recommendations` (suggested next step, evidence ids, reviewed by) with status proposed, accepted,
      edited or dismissed; nothing reaches a student or parent before acceptance.
- [x] Published test marks and attendance appear only as context, never as a score for the child's “ability”. No
      automated teacher performance scores. (Marks are subject-level, so they are shown as context and not stored as
      concept evidence; see ADR-0068.)
- [x] Assistant tools `conceptInsights` and `studentConcepts`, permission-checked and branch-scoped.
- [x] Tests: minimum-evidence rule · no student names in the model request · dismissed recommendations stay dismissed
      · a teacher sees only own groups · parents and students never see raw insights.
- [x] ADR-0068, migration 0074, screens `/admin/insights`, `/admin/insights/<concept>`, `/admin/insights/students/<id>`,
      `/admin/insights/settings`, help topic `insights`, switch `education.insights`.
- [ ] Exit: teachers receive actionable insights supported by student work (teacher feedback, Phase 65).
      Template: `docs/manual-tests/phase-63-insights.md`.

## Phase 64 — Interventions and parent partnership (vision Phases D and §11)

Builds on: Phase 51 (meetings), Phase 46 (family communication history), the notification outbox.

- [x] `intervention_records` (student or group, concept, action reteach / small_group / extra_practice /
      parent_conversation / other, planned on, done on, outcome note, follow-up on, linked recommendation, actual
      member) and a follow-up check that links back to new evidence.
- [x] Overdue follow-ups appear in the Command Centre and as tasks (Phase 27 engine).
- [x] Parent–teacher meeting page shows the teacher's evidence-based talking points for that child (staff view only).
- [x] Optional weekly parent note “what was taught and how to help at home”, built from confirmed lessons and
      teacher-approved text; fixed templates, guardian language, no marks, no ranks, no comparisons; owner switch, off
      by default; sent only through the outbox, honouring opt-outs and quiet hours.
- [x] Parent portal: a read-only “this week's learning” card for the guardian's verified children.
- [x] Tests: opted-out guardians skipped · one note per guardian and week · another family's child never shown ·
      intervention history kept after correction.
- [x] ADR-0069, migration 0075, screens `/admin/interventions` (list, new, detail, tips, meeting talking points),
      parent card on `/parent/children/<id>`, help topic `interventions`, switches `education.interventions` and
      `education.parent_notes`, message event `learning_note`.
- [ ] Exit: a real week with teachers and families (template `docs/manual-tests/phase-64-interventions.md`); WhatsApp
      template for `learning_note` approved by the provider.

## Phase 65 — Impact validation pilot (vision Phase E)

- [x] `impact_evaluations` (design, cohort scope fixed before the start, measures, window, status) and
      `impact_measurements` (evaluation, measure key, baseline or follow-up, value, source). Cohorts and measures
      cannot be changed after the first follow-up entry without a recorded reason.
- [x] Measures from recorded data only: concept checks and delayed retention (learning); minutes to record a lesson,
      parent follow-ups and report time (teacher and office); results of Phase 58's baseline (institute).
- [x] Teacher and student feedback forms; answers shown only in groups above a minimum size.
- [x] Reliability and workload review: uptime, failed jobs, support requests, AI cost per student per month.
- [x] Honest impact report page and PDF (owner only, audited): what improved, what did not, what is uncertain, known
      limits of the comparison. The report cannot be saved with an empty “what did not improve” section.
- [x] Improvement plan checklist created from the report, with owners and dates.
- [x] Tests: report uses only recorded numbers · small groups suppressed · export audited · tenant isolation.
- [x] ADR-0070, migration 0076, screens `/admin/impact` (list, new, evaluation, report with PDF), teacher form
      `/admin/impact/feedback/<id>`, student form `/student/feedback/<id>`, help topic `impact`, switch
      `education.impact`.
- [ ] Exit: the institute and the project team can explain what improved, what did not and what remains uncertain.
      Template: `docs/manual-tests/phase-65-impact.md`; needs a real term after the baseline.

## Phase 66 — Repeatability and growth (vision Phase F)

- [x] `npm run institute:create` (Phase 55) also sets the education flags, boards, classes, subjects and languages
      from configuration tables (for example CBSE, ICSE, state board), never from code.
- [x] Onboarding checklist screen for a new institute: import students, set up staff, timetable, syllabus, parent
      channels, backups verified; each step links to its screen.
- [x] Cost monitoring screen: AI usage and cost per institute and month against the owner's cap, WhatsApp and gateway
      charges shown as “paid separately” next to the maintenance charge page (ADR-0062).
- [x] Training and support: `docs/training/` with a 10-minute teacher guide, an owner guide, a parent guide, in Hindi
      and English; in-app help articles for every education screen; a support request path recorded with the
      institute.
- [x] Reusable, permission-aware resources: a teacher may mark their own material as shareable; shared items carry
      their `authorised_use`; no student, parent or staff data is ever part of anything shared.
- [x] Second institute pilot checklist; a pilot ends with the Phase 65 report.
- [x] Tests: a shared resource never exposes tenant data · a new institute is created and onboarded by command and
      configuration only.
- [x] ADR-0071, migration 0077; Phase 55 (one database per institute) is still open, so `institute:create` provisions
      in the shared database. Screens `/admin/onboarding`, `/admin/costs`, `/admin/support`, `/admin/concepts/library`;
      provider commands `npm run institute:presets`, `institute:create`, `support`, `costs`; switch
      `education.sharing`.
- [ ] Exit: another institute adopts the product without a custom rewrite or constant founder intervention.
      Checklist: `docs/operations/second-institute-pilot.md`.

## Learning continuity — Phases 67 to 73

Source: `docs/vision/student-learning-continuity.md` (Student Learning Continuity & Growth Experience; its phases 0
to 6 map to the phases below). It extends the education layer (Phases 58 to 66) and the attendance register, and is
additive: no rewrite of attendance or of the absence messages. Phase 67 can start at any time. Phases 68 to 73 start
after Phases 59, 62 and 63 exist, because they reuse `lesson_records`, `student_attempts`, `assessment_evidence`,
`teacher_observations` and `learning_recommendations` instead of creating second copies. Where a table named here is
created earlier, extend it. ADR numbers 0072 onwards and migrations from the next free number are suggestions.

### Rules every continuity phase (67 to 73) also follows

All the education rules above apply, plus:

- [ ] **Attendance stays fast.** Marking present or absent must not get meaningfully slower: card data comes from one
      batched read per register, loads after the register is usable, and a failure of the card never blocks marking.
- [ ] **Absence messages unchanged.** The Phase 39 absence flow (`absence_mode`, idempotency keys, delivery states) is
      covered by regression tests before anything near it changes, and by the same tests after.
- [ ] **Distinct statuses, never merged:** not assigned · pending · submitted · reviewed · excused · not attempted ·
      not recorded · demonstrated difficulty. Missing digital activity is shown as “not recorded”, never as “did not
      learn”.
- [ ] **Every record shows its source:** student-submitted, teacher observation, automatically checked, teacher
      entered from paper, or AI suggestion. Teachers can correct or add context to any record; corrections keep the
      earlier version.
- [ ] **Growth, not comparison.** A student is compared only with their own earlier evidence. No class averages, ranks
      or “weak / slow / gifted” labels anywhere in the card, history, profile, student view or parent view.
- [ ] **No pressure mechanics.** No streaks, lost rewards, public leaderboards, speed-only rewards, notification
      pressure, or compulsory screen time; an offline route exists wherever practical.
- [ ] **Interests are voluntary context only.** Optional, editable, deletable by the student or guardian, never
      required to unlock anything, never inferred from clicks, usage, voice, images or behaviour.
- [ ] **Teacher notes stay internal.** Students and parents never see internal teacher notes or another child's data.
- [ ] **Exit conditions are measured with real teachers**, not only by a merged pull request (vision §14).

## Phase 67 — Protect attendance and absence messages (continuity Phase 0)

- [x] Audit and write down current behaviour: register flow (`src/modules/attendance`, the session page), roll-number
      order or the institute's order, corrections, absence alerts (`absence-alerts.ts`), parent attendance views.
      Output: `docs/development/attendance-contract.md` with the integration points the card will use.
- [x] Regression tests that fail if behaviour changes: marking and submitting a register · corrections with reasons ·
      absent only triggers a message · `off` / `button` / `auto` modes · idempotent resend · opted-out and
      unverified guardians skipped · teacher limited to own groups · tenant isolation.
- [ ] Baseline measurement stored for Phase 73: median time to take attendance per group size, on a phone and on a
      desktop, from real use or a timed manual run. Tooling done (`npm run attendance:timing`,
      `docs/operations/attendance-baseline.md`); the numbers are taken at the institute.
- [ ] Git checkpoint tag and a confirmed backup restore (Phase 53) before Phase 68 starts. Tag
      `checkpoint/before-phase-68` made; the restore drill is confirmed on Getting started at the institute.
- [x] ADR-0072; guard `tests/unit/attendance-contract.test.ts`, `tests/integration/phase67.test.ts`.
- [ ] Exit: attendance and absence messages are documented and protected by tests; rollback is understood.

## Phase 68 — Attendance student card (continuity Phase 1)

- [x] Concise card per student inside the existing register, in the existing order: name, roll number, class and
      section, today's status, and only **reliable existing** facts at first: last lesson taught to this group
      (Phase 59), homework status, short teacher observation if one exists.
- [x] One batched read for the whole register; card content loads after the list is interactive; large classes
      (60+), slow networks and phones tested (on devices: `docs/manual-tests/phase-68-card.md`). Server-side check that every student shown belongs to a group the
      member may take.
- [x] Card shows statuses as separate labels (see rules); no suggestion appears unless it cites its evidence; no
      score, rank or label.
- [x] “Open full view” link to the student's learning history (Phase 69). Keyboard and screen-reader use tested.
- [x] Setting `attendance_card` per institute (`off` default, `compact`, `detailed`), via the Phase 58 flag table:
      switches `attendance.card` and `attendance.card_detailed` (ADR-0073).
- [x] Tests: card failure leaves marking working · another group's student never returned · absence message flow
      unchanged (Phase 67 suite) · timing within the Phase 67 baseline (measured at the institute).
- [ ] Exit: teachers complete attendance without a meaningful increase in time (measured against the baseline), and
      existing behaviour still works.

## Phase 69 — Student activity history (continuity Phase 2)

Today homework is assigned through `learning_items` but there is no student submission record: audit first, then add
only what is missing.

- [x] `student_activity_records` (enrollment, kind class_activity / homework / practice / reading / project,
      reference to the lesson, activity or `learning_items` row, status from the list in the rules, source, status
      changed by the actual member or student, excused reason) reusing `student_attempts` (Phase 62) for practice
      rather than duplicating it.
- [x] Homework flow completed: student or guardian marks submitted (note, optional file via the private files
      module), or the teacher records paper work; teacher marks reviewed or excused with a short comment. The file
      with a hand-in is not built yet (ADR-0074).
- [x] Chronological history page per student with dates and statuses, filtered by subject and period, showing what
      changed “since the previous relevant class” for that teacher and subject.
- [x] Teachers add or correct observations (`teacher_observations`, Phase 63) with context such as “worked on paper”;
      corrections keep history.
- [x] Permission `students.learning_history` limited to the member's groups; owner and principal see all branches
      they hold.
- [x] Parent and student views show their own child's or own history only, without internal notes.
- [x] Tests: statuses never merged · missing record shown as “not recorded” · excused is not a failure · enrollment
      scoping for school and coaching · tenant isolation · audit of sensitive reads.
- [x] ADR-0074; switch `students.history` (off by default); help `learning-history`.
- [ ] Exit: teachers can reliably understand what is recorded since the previous relevant class or review point.

## Phase 70 — Evidence-based Student Growth Profile (continuity Phase 3)

- [x] Stage rubrics as configuration, edited with teachers: for example nursery to UKG, classes 1 to 2, 3 to 5, 6 to
      8, 9 to 10 (`growth_rubrics`, `growth_dimensions`); dimensions only where evidence supports them
      (understanding, application, reasoning, expression, curiosity, persistence, collaboration, growth over time).
- [x] `growth_snapshots` (student, period, summary text, dimension notes, evidence references, status draft /
      teacher_confirmed, corrected by): a time-bounded profile, rebuilt on request, never a single score.
- [x] Early years: observations, conversations and work samples only; no numeric score and no rank for nursery to
      UKG (enforced by the rubric configuration and tested).
- [x] Every indicator links to the work or observation behind it; a teacher can correct or add context; the
      corrected view is the one shown.
- [x] Descriptive milestones (“can now identify an arrow”, “explained the idea without help”) preferred to numbers;
      sincere and specific, never automatic praise for every action.
- [x] Profile compares a student only with their own earlier snapshots; no class view, no rank, no permanent label.
- [x] Student and parent views are separate, plain-language, and show only teacher-confirmed content.
- [x] Tests: unconfirmed content never visible to families · early-years rubric has no numeric field · missing
      evidence shows “not enough evidence yet” · profile never uses another student's data · audit of changes.
- [x] ADR-0075; switch `students.growth` (needs `students.history`); `npm run growth:rubrics`; help `growth`.
- [ ] Exit: teachers can explain what each indicator means and what evidence supports it.

## Phase 71 — Adaptive support suggestions (continuity Phase 4)

Builds on: activity templates (Phase 61), concepts and prerequisites (Phase 60), recommendations (Phase 63).

- [x] `support_paths` per concept: an ordered, teacher-authored or teacher-reviewed sequence (check the prerequisite,
      concrete or visual example, worked example, similar question with less support, later an unfamiliar
      application), each step pointing to an approved activity.
- [x] Suggestion cites its evidence and reasoning and is shown to the teacher with Accept / Edit / Reject; the
      outcome is stored (`accepted | edited | rejected`) and, later, whether the next evidence improved.
- [x] Before suggesting a path the system lists what else could explain a wrong answer (language, wording, access,
      task design) and the teacher can mark it as the reason.
- [x] Adapt the activity to the concept or prerequisite, never to the child's identity; a student is never kept at an
      easier level automatically; a suitable challenge is offered when evidence shows readiness.
- [x] Non-AI fallback: with AI off or over budget, the teacher still sees the path steps and template library.
- [x] No automatic high-stakes decision: marks, promotion, placement and discipline are out of reach of this code
      (tests assert there is no write path to them).
- [x] Tests: unreviewed suggestion never reaches a student · outcome recorded · AI budget hard stop leaves the
      fallback working · model request has no student data.
- [x] ADR-0076; switch `education.support`; help `support-paths`.
- [ ] Exit: suggestions are relevant, reviewable and age-appropriate, and make no automatic high-stakes decision.

## Phase 72 — Student experience and motivation (continuity Phase 5)

- [x] Choice: the student sees two or three suitable activities for a concept (different forms: story, puzzle,
      hands-on, explain-it-yourself) and picks one; the teacher can restrict choices.
- [x] Optional creative activities (draw, build, make, explain to a friend) with an offline route and a way for the
      teacher to record the result.
- [x] Voluntary interests: a student or guardian may add or delete interests; used only to vary examples, rotated so
      no theme repeats; nothing is withheld without them; never inferred.
- [x] Age-appropriate reflection prompts (“what was easy, what was tricky”), voluntary, visible to the student and
      the teacher who reviews, never graded.
- [x] Feedback wording from the reviewed bank: specific praise, a next step, no shame; retry always allowed.
- [x] Notification rules for students and parents: none that pressure; frequency caps; quiet hours; no streak or
      “you missed” messages.
- [x] A “pressure review” checklist run before each release: nothing that creates pressure, confusion, boredom or
      shame stays; findings written in the ADR.
- [ ] Co-design sessions with students and teachers recorded in `docs/manual-tests/`; tests with different devices
      and access needs (low vision, slow phone, shared phone).
- [x] Tests: interests optional and deletable · a student cannot see teacher notes or others' records · no streak or
      ranking field exists in the schema · offline alternative present for every published activity.
- [x] ADR-0077; switch `education.experience`; help `student-experience`. Co-design sessions are planned in
      `docs/manual-tests/phase-72-co-design.md`, not yet run.
- [ ] Exit: students use it comfortably, understand the feedback, and come back because the learning is worthwhile,
      not from fear of a penalty (observed and reported, not assumed).

## Phase 73 — Parent continuity and impact evaluation (continuity Phase 6)

Builds on: weekly parent note (Phase 64), notification centre (Phase 26), impact evaluation (Phase 65).

- [x] Parent update types chosen by the institute (for example fortnightly “progress and how to help”, a milestone
      note) with a per-guardian frequency cap, consent and language; opt-out per type; nothing sent without
      teacher-confirmed content.
- [x] Wording never presents a tentative AI interpretation as fact; no scores against other children; practical
      support suggestions only.
- [x] Absence messages unchanged: the Phase 67 suite runs in the release checklist for this phase.
- [x] `parent_communication_records` (guardian, type, content version, queued by, delivery status) built on the
      existing outbox and `notification_jobs`, not a second queue.
- [x] Review screen: consent, access, delivery results and message frequency per institute and month.
- [x] Evaluation (extends Phase 65): attendance time against the Phase 67 baseline; whether the card was useful;
      student experience asked in age-appropriate ways without pressure to answer positively; learning with a baseline,
      an immediate check and a delayed check; parent usefulness; reliability, support load and running cost. Early
      years use observation, not numeric mastery. Limits stated in the report.
- [ ] Do not expand to more institutes until the report is written and its improvement plan is done.
- [x] Tests: frequency cap · opted-out guardians skipped · one family never sees another's content · report uses
      recorded numbers only.
- [x] ADR-0078, migration 0082; switch `education.parent_updates` (needs `students.history`); permissions
      `parent_updates.write` and `parent_updates.manage`; screens `/admin/parent-updates` (list, new, detail, settings,
      review) and `/parent/updates`; help `parent-updates`.
- [ ] Exit: parent communication is useful and respectful, and the pilot has credible evidence of value.

## Operations and care — Phases 74 to 77

Source: the "Later stage" list below, moved here as numbered phases on 2026-12-23. Each is additive, behind its own
owner switch (off by default), and follows the education rules where children are concerned: evidence shown with every
indicator, a person decides, nothing labels a child, and families see only their own child.

## Phase 74 — Early-warning indicators for attendance and marks

- [x] Institute thresholds (`early_warning_settings`): attendance window and percentage, consecutive absences, a drop
      in the student's own exam percentage, minimum sessions. Defaults are cautious; the owner can change them.
- [x] `early_warning_flags` raised by fixed rules from submitted registers and published marks only, each with its
      evidence (dates and statuses, exams and percentages). "Leave" is excused and never counts as absence. A student
      is compared only with their own earlier exams; no class averages or ranks.
- [x] Human review: a teacher of the student's group (or a reviewer for the branch) records "action taken" or "no
      action needed" with a note, or dismisses it. Nothing automatic follows: no message, no mark, no label.
- [x] One open flag per student and kind; a reviewed flag is raised again only on new evidence after the review.
- [x] Never shown to students or parents; staff list and review screens audited.
- [x] Scan from the cron job and a "Scan now" button.
- [x] Tests: rules (unit) · leave is not absence · draft registers and unpublished marks ignored · scope (another
      class's teacher, accountant, other institute) · no portal path · no duplicate open flag.
- [ ] Exit: reviewers find the flags fair and useful on real data, and false alarms are tuned out.
- [x] ADR-0079, migration 0083; switch `students.early_warning`; permissions `early_warning.review` and
      `early_warning.manage`; screens `/admin/early-warning` (list, flag, thresholds); help `early-warning`.

## Phase 75 — Digital certificates and student ID cards

- [x] Certificates (bonafide, participation, achievement without rank, course completion): serial number per
      institute, a short verification code, issued by a person with `certificates.manage`, PDF download; revoked with
      a reason, never deleted or edited.
- [x] Public verification page by code: shows only the institute, the kind, the date, initials of the student and
      whether it is valid. No other personal data.
- [x] Student ID cards: card number, valid until, printable PDF (name, admission number, class or batch, institute
      contact; no guardian phone); reissuing replaces the previous card.
- [x] Parent portal: a linked guardian downloads their own child's certificates and current card.
- [x] Tests: serials unique and gapless per institute · revoked shows as revoked · verification leaks nothing else ·
      another family cannot download · forbidden roles.
- [ ] Exit: the office issues certificates and cards without a word processor, and a third party can verify one.
- [x] ADR-0080, migration 0084; switch `students.certificates`; permission `certificates.manage`; screens
      `/admin/students/<id>/certificates`, `/verify`, `/parent/children/<id>/documents`; help `certificates`.

## Phase 76 — Inventory and repair tracking

- [x] Items per branch (consumables and equipment) with a reorder level; stock changes only through insert-only
      movements (received, issued, adjusted with a reason); stock never goes below zero (database rule).
- [x] Low-stock list; issue to a person or room recorded with who and when.
- [x] Repair requests: any staff member reports (location, optional item, description, urgency); a manager assigns,
      progresses and closes with a note and an optional cost; history kept.
- [x] Tests: no negative stock · movements never change · branch scope · only managers change repair status.
- [ ] Exit: the office stops keeping a separate stock register.
- [x] ADR-0081, migration 0085; switch `operations.inventory`; permissions `inventory.read`, `inventory.manage`,
      `repairs.report`, `repairs.manage`; screens `/admin/inventory`, `/admin/repairs`; help `inventory`, `repairs`.

## Phase 77 — Visitor entry and authorised student pickup

- [x] Visitor log per branch: name, phone, purpose, whom they meet, time in and out, visitor pass number. Personal details
      are erased after the institute's retention period (default 180 days) by the cron job; counts stay.
- [x] Authorised pickup people per student, added by the office or by a verified guardian in the portal, revocable,
      optionally valid until a date.
- [x] Release at the gate: a person with `pickups.release` records who collected the child; only an active
      authorised person or a verified guardian with an active link is accepted. A refused attempt is recorded too.
- [x] Guardians see their child's pickup history and manage their authorised people; never other children's.
- [x] Tests: release refused for an unknown or revoked person · revoked people stay in history · visitor details
      erased after retention · tenant and branch isolation · another family cannot see or change anything.
- [ ] Exit: every child leaves with a recorded, authorised person, and the gate staff find it quick enough on a phone.
- [x] ADR-0082, migration 0086; switch `operations.gate`; permissions `visitors.record`, `visitors.manage`,
      `pickups.release`, `pickups.manage`; screens `/admin/visitors`, `/admin/pickups`, `/parent/children/<id>/pickups`;
      help `gate`; cron erases visitor details.

## Setup — real WhatsApp sending (before Phases 39 and 40 go live)

- [ ] Meta WhatsApp Business account and a verified institute number.
- [ ] Approved templates: `payment_receipt` (with PDF), `absence_alert`, `result_available`, `result_corrected`,
      `class_cover`, `notice` (optional).
- [ ] WhatsApp driver variables set on the server; one test message to a staff number.
- [ ] Guardian consent captured at admission; check provider charges and messaging windows.

## Later stage (only after the core works reliably)

- [x] Early-warning indicators for attendance or marks, with visible evidence and human review → Phase 74.
- [x] Digital certificates and student ID cards → Phase 75.
- [x] Parent–teacher meeting scheduling → Phase 51.
- [x] Inventory and maintenance tracking → Phase 76.
- [x] Visitor entry and authorised student pickup records → Phase 77.

Not planned: facial recognition, RFID hardware, native mobile apps, autonomous high-impact AI decisions, automated
teacher performance scores, student rankings shown to children, labels about a child's emotions, ability or
personality, AI that replaces the teacher's judgement, streaks or lost rewards, public leaderboards, compulsory
screen time, covert monitoring or emotion recognition, microservices.

## Before switching anything on at the institute

- [ ] Confirm with Sir who handles admissions, fees and receipts, attendance, marks and review, result publishing and
      parent contact, and which decisions always stay with him.
- [ ] Confirm the parent channels and consent process in use today.
- [ ] Start with the minimum permissions; grant more scope only as needed.
- [ ] Measure time spent on reports, receipts, follow-ups and parent calls before and after rollout; promise no
      savings that haven't been measured.

## Suggested order

1. Phase 39 · absent alerts
2. Phase 40 · results, publishing and parent notifications
3. Phase 45 · Owner Command Centre and reports
4. Phase 41 · report cards and analysis
5. Phase 42 · receipt balance, refunds, expenses
6. Phase 43 · concessions and scholarships
7. Phase 44 · staff attendance, leave, substitutes
8. Phase 46 · follow-ups, complaints, announcements
9. Phase 47 · student portal
10. Phase 48 · AI Institute Assistant
11. Phase 49 · payment gateway
12. Phase 51 · parent–teacher meetings
13. Phase 52 · Sir's personal assistant

14. Phase 58 · go-live gate (before any real student data and before Phase 59)
15. Phase 59 · teacher daily lesson record
16. Phase 60 · concepts, objectives, resource references
17. Phase 61 · teacher-reviewed learning activities
18. Phase 62 · student practice and feedback
19. Phase 63 · understanding evidence and teacher insights
20. Phase 64 · interventions and parent partnership
21. Phase 65 · impact validation pilot
22. Phase 66 · repeatability and growth

23. Phase 67 · protect attendance and absence messages (can start earlier)
24. Phase 68 · attendance student card
25. Phase 69 · student activity history
26. Phase 70 · Student Growth Profile
27. Phase 71 · adaptive support suggestions
28. Phase 72 · student experience and motivation
29. Phase 73 · parent continuity and impact evaluation
30. Phase 74 · early-warning indicators
31. Phase 75 · certificates and ID cards
32. Phase 76 · inventory and repairs
33. Phase 77 · visitor entry and authorised pickup

Phases 68 to 73 start after Phases 59, 62 and 63. Phases 53 to 56 (data safety) come before any real student data; Phase 58 closes them. Run the WhatsApp setup in
parallel as soon as the institute agrees.

## Several institutes on one system — Phases 78 to 84 (planned, not built)

Goal: one codebase; each institute sees its own website; the provider manages them all from one place.
For every phase: read the related ADR first, add tests, update STATUS.md. New migrations only; never edit old ones.

## Phase 78 — Close the database gaps (before real student data)

Code done (ADR-0090). The open boxes need the real server: go-live checklist S10 to S15.

- [x] New deployments set `DATABASE_MODE=per_institute` (ADR-0086), before the first real institute is created:
      `institute:create` refuses a shared database on staging and production.
- [x] Staging and production run as `app_rw`; `ops:check` alerts if the role is too powerful, in every database.
- [x] Back up uploaded files (private storage), not only PostgreSQL, with a restore check.
- [ ] Nightly cron, off-site copy and failure alert set up and proven on the server. (Cron file and scripts are ready.)
- [ ] Point-in-time recovery, so less than 24 hours can be lost. (Configuration, alert and runbook ready and drilled in
      a container; not set up on a server.)
- [x] Restore drill with two institutes that both hold sample data; restore one, the other stays unchanged
      (`phase78.test.ts`; repeat on the server, S14).

## Phase 79 — Separate paid accounts per institute

Done (ADR-0091). Not yet tried with real accounts.

- [x] Today WhatsApp, AI and fee payment gateway keys are one set per deployment. Make them per institute.
- [x] Store secrets encrypted; never show or log them. Route webhooks to the right institute.
- [x] No fallback to the provider's or another institute's account; missing settings mean "off".

## Phase 80 — Super admin: institutes and payments

Done (ADR-0092). Not yet set up on a real server.

- [x] Separate host, provider-only sign-in, two-step login required, every action audit-logged.
- [x] Institute list: name, domain, status, student count, paid-till date. No student personal data.
- [x] Record, view and cancel recharges (same rules as `npm run maintenance`); institute owners cannot.
- [x] Price change from 1,111 to 2,000 rupees a month: amend ADR-0062, new migration for both amount
      checks, keep old records valid, update help text and tests.

## Phase 81 — Branding from the super admin

Done (ADR-0093).

- [x] Change name, tagline, two colours and logo with a preview. Logo upload must not need a redeploy.
- [x] Same branding on the public site, sign-in, staff, parent and student screens.

## Phase 82 — Website templates per institute

Done (ADR-0094).

- [x] Three public website templates (school, coaching, modern) chosen per institute, with photos.
- [x] Same data and public/private rules (ADR-0007) in every template; works at 360 px width.

## Phase 83 — Add institute and reports

Done (ADR-0096). Not yet set up on a real server.

- [x] Create an institute from a form (same steps as `institute:create`, safe to retry).
- [x] Monthly cost and income per institute; requests from institutes (layout, colour, logo) with status.

## Phase 84 — Institute details, helpers and business rules (build with Phase 80)

Done (ADR-0095). Closing dates confirmed on 2026-12-25 (reminder at 30 days, notice at 60, closed at 90).

Provider-only data, kept in the control database. Never visible to institutes, students or parents.

- [x] Institute page: institute ID, slug, name, domain, address, contact person and phone, joined date, status,
      paid-till date, one-time fee, monthly charge, free-until date, notes.
- [x] Helper record: helper ID, name, phone, preferred language, active or left. Each institute links to one current
      helper; keep the history of changes.
- [x] From an institute, one tap to call or WhatsApp its helper. From a helper, see their institutes.
- [x] Support requests: institute, helper, problem, technical or not, status, time spent.
- [x] Helper payments: joining and monthly amounts set per helper (starting plan: joining 30% of the one-time fee,
      half after the institute pays and half after staff training; 400 rupees a month; family helper 500 a month).
      A payment is due only after the institute's money is received, and monthly only while support continues.
- [x] Review helper rates after 3 months using hours and travel. Helpers get no super admin login in this phase.

Business rules to keep:

- [x] One-time fee of 3,000 to 5,000 rupees includes setup and the first month. Record that month as a free
      recharge at setup, so blocking works later. Monthly payment starts from the second month.
- [x] Non-payment keeps the current rule (ADR-0062): 7-day reminder, 7-day grace, admin blocked, parent and
      student portals open, no data deleted.
- [x] Own and demo institutes: no setup fee and a free period with an end date.
- [x] Write down when an institute that never pays again is closed, after data export and notice (ADR-0084).

## Phase 91 — Teacher and student assistants

Built (ADR-0100). Off until the owner switches them on. Not yet tried with the real AI provider.

- [x] Every admin, teacher and student portal screen has a read tool with that screen's permission; tests fail without.
- [x] Up to 3 tools a question, run as the asker; the model answers from those results and general knowledge.
- [x] Teachers: own classes and batches. Students: own records, hints for homework. No parent assistant.
- [x] Attack tests: fees, salaries, other classes, other students, "ignore rules".
- [x] Owner's switches, daily limit per person, consent note.
- [ ] Quality of answers and homework hints checked with the real AI provider, in Hindi and English.

## Demo script lines to keep as “planned” until built

- [x] Scene 4: absent notifications to parents → Phase 39.
- [x] Scene 5: payment gateway, remaining balance on the receipt, concessions → Phases 42, 43, 49 (built).
- [x] Scenes 2, 6, 8: parent results, report cards, student portal → Phases 40, 41, 47 (built; parent fees and
      receipts are real and can be shown).
- [x] Scene 7: leave requests and substitutes → Phase 44 (built).
- [x] Scene 9: AI Institute Assistant → Phase 48 (built). Live chat assistance, transcription and lecture notes were
      retired by Phase 92 (ADR-0101): do not show them. Promo Shorts can be shown.
