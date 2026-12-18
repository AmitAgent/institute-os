# Institute OS — Roadmap (not built yet)

Everything below is **not built yet**. Tick a box only when the code is merged **and** its tests pass.
Checked against `AmitAgent/institute-os` on 17 Dec 2026, after Phase 38 and the live chat auto-reply patch
(ADR-0046, migration 0053). Phase, migration and ADR numbers are suggestions: take the next free ones.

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
AI CarryON: YouTube metadata, live class scheduling, live chat assistant with auto reply, transcripts, notes,
quizzes, Shorts, weekly AutoPilot.

---

## Rules every phase follows

- [ ] Services in `src/modules/<module>/`, schema in `src/lib/db/schema/<area>.ts`, thin server actions only.
- [ ] Every write: permission check in the service, one transaction, `writeAuditLog` with the **actual** member.
- [ ] Database enforces the rules (CHECK constraints, guard triggers); each migration has a `drizzle/down/` file;
      bump the count in `tests/integration/migrations.test.ts`.
- [ ] One ADR per phase in `docs/decisions/` and a section in `docs/development/<area>.md`.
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

## Setup — real WhatsApp sending (before Phases 39 and 40 go live)

- [ ] Meta WhatsApp Business account and a verified institute number.
- [ ] Approved templates: `payment_receipt` (with PDF), `absence_alert`, `result_available`, `result_corrected`,
      `class_cover`, `notice` (optional).
- [ ] WhatsApp driver variables set on the server; one test message to a staff number.
- [ ] Guardian consent captured at admission; check provider charges and messaging windows.

## Later stage (only after the core works reliably)

- [ ] Early-warning indicators for attendance or marks, with visible evidence and human review.
- [ ] Digital certificates and student ID cards.
- [x] Parent–teacher meeting scheduling → Phase 51.
- [ ] Inventory and maintenance tracking.
- [ ] Visitor entry and authorised student pickup records.
- [ ] Assistant report summaries (daily and monthly) built on Phase 45 reports.

Not planned: facial recognition, RFID hardware, native mobile apps, autonomous high-impact AI decisions, automated
teacher performance scores, microservices.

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

Run the WhatsApp setup in parallel as soon as the institute agrees.

## Demo script lines to keep as “planned” until built

- [x] Scene 4: absent notifications to parents → Phase 39.
- [ ] Scene 5: payment gateway, remaining balance on the receipt, concessions → Phases 42, 43, 49.
- [ ] Scenes 2, 6, 8: parent results, report cards, student portal → Phases 40, 41, 47 (parent fees and receipts are
      real and can be shown).
- [ ] Scene 7: leave requests and substitutes → Phase 44.
- [ ] Scene 9: AI Institute Assistant → Phase 48. Live chat assistance, transcription, notes and Shorts already work:
      move them out of “future”.
