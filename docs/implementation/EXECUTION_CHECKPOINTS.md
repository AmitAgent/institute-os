# Execution checkpoints: the plan for all remaining work

**Purpose:** cut every remaining phase into checkpoints that one Claude usage window can finish, test and commit.
**Phase numbers do not change.** Original parts keep their letters (`14A`, `14B`). Where a part is too big it gets a numeric
suffix (`14B.1`, `14B.2`). Nothing here changes scope: the phase briefs in `docs/phases/` and the README stay the source of truth for
_what_ is built. This file says _in what pieces and in what order_. If this file and a brief disagree about scope, the brief wins.

Audit date: 2026-12-09, against `main` at `c03b85c` (after PR #18). Audited from the repository, not only from the documents.

## How checkpoints were sized

Calibration from the repository: Phase 13A (2 tables, subject links, services, screens, dummy seed, ADR) took **three commits**
(`3728d9a`, `c777b10`, `cd67ae9`). The original "part A" and "part B" labels therefore often hide two or three sessions of work.

A checkpoint is **one commit that leaves the branch green**. Rules used to cut phases:

1. Do not put a migration with triggers or composite keys in the same checkpoint as screens. Data model first, screens after.
2. Money, permission and concurrency code gets its own checkpoint, with its concurrency or matrix tests (they cost the most tokens).
3. One new external dependency (storage, PDF, email, WhatsApp, YouTube, worker) per checkpoint, behind an interface with a mock.
4. A checkpoint needing a real-world answer or account is marked **Needs first**; it has a safe default or is skipped until answered.
5. Do not split further when a piece cannot be tested alone. Screens-only or docs-only checkpoints are fine when they are the close-out.
6. Complexity: **S** (about one hour of focused work), **M** (a normal session), **L** (a full session; may carry over).
   "Halfway stop" means a safe commit point inside the checkpoint if the window ends early.

No remaining phase is SMALL: even the lightest needs tables or queries, services, screens, tests and docs.

## Status at a glance

| Phase | Name                             | Size       | Checkpoints                | Status                                              |
| ----- | -------------------------------- | ---------- | -------------------------- | --------------------------------------------------- |
| 00    | Product discovery                | MEDIUM     | 00A, 00B                   | NOT STARTED (00B needs a meeting)                   |
| 13    | Coaching courses and batches     | LARGE      | 13A, 13B.1, 13B.2, 13B.3   | **DONE**                                            |
| 14    | Staff and teacher profiles       | LARGE      | 14A, 14B.1, 14B.2          | **DONE**                                            |
| 15    | Fee structures and accounts      | LARGE      | 15A.1, 15A.2, 15B          | **DONE**                                            |
| 16    | Invoices and balances            | MEDIUM     | 16A, 16B                   | **DONE** (PR open)                                  |
| 17    | Payment recording and allocation | VERY LARGE | 17A.1, 17A.2, 17B.1, 17B.2 | **DONE** (PR open)                                  |
| 18    | Receipts and finance reports     | LARGE      | 18A.1, 18A.2, 18B          | **DONE** (PR open)                                  |
| 19    | Parent portal MVP                | LARGE      | 19A.1, 19A.2, 19B          | **DONE** (PR open)                                  |
| 20    | Attendance MVP                   | LARGE      | 20A.1, 20A.2, 20B          | DONE (Gate G1 not run)                              |
| 21    | Parent attendance and notices    | LARGE      | 21A.1, 21A.2, 21B          | DONE                                                |
| 22    | Examinations and marks           | VERY LARGE | 22A.1, 22A.2, 22B.1, 22B.2 | DONE                                                |
| 23    | Homework and resources           | VERY LARGE | 23A.1, 23A.2, 23B.1, 23B.2 | DONE                                                |
| 24    | Timetable and syllabus           | LARGE      | 24A.1, 24A.2, 24B          | DONE                                                |
| 25    | WhatsApp receipt delivery        | VERY LARGE | 25A.1, 25A.2, 25B.1, 25B.2 | DONE                                                |
| 26    | Notification centre              | MEDIUM     | 26A, 26B                   | DONE                                                |
| 27    | Tasks and approvals              | LARGE      | 27A.1, 27A.2, 27B          | DONE                                                |
| 28    | Owner dashboard                  | MEDIUM     | 28A, 28B                   | DONE                                                |
| 29    | CarryON settings and providers   | MEDIUM     | 29A, 29B                   | DONE (before G1, user's request)                    |
| 30    | YouTube OAuth                    | MEDIUM     | 30A, 30B                   | DONE (Google mocked)                                |
| 31    | Video metadata assistant         | MEDIUM     | 31A, 31B                   | DONE                                                |
| 32    | Media upload and status          | VERY LARGE | 32A.1, 32A.2, 32B.1, 32B.2 | DONE (YouTube mocked; CORS manual test outstanding) |
| 33    | Thumbnail workflow               | MEDIUM     | 33A, 33B                   | DONE                                                |
| 34    | Live broadcast scheduling        | MEDIUM     | 34A, 34B                   | DONE (YouTube mocked; OBS manual test outstanding)  |
| 35    | Live chat draft assistant        | LARGE      | 35A.1, 35A.2, 35B          | DONE (YouTube and AI mocked)                        |
| 36    | Transcripts, notes and quizzes   | LARGE      | 36A.1, 36A.2, 36B          | DONE (providers mocked)                             |
| 37    | Shorts candidate workflow        | VERY LARGE | 37A.1, 37A.2, 37B.1, 37B.2 | DONE (providers mocked)                             |
| 38    | Weekly AutoPilot                 | LARGE      | 38A.1, 38A.2, 38B          | DONE (providers mocked)                             |

Phases 01 to 12 are done and are not touched here. Details of 13B.1 to 13B.3 are in `docs/phases/phase-13-coaching-courses-batches.md`.

## Execution order and milestones

Run checkpoints in the order they appear below (the README phase order). It already respects every dependency. Marked exceptions:
**00A** can be done any time; **00B** should happen before 15A.1 so fee amounts are real; **23A.1** (storage) and **25A.1** (job runner)
need no earlier phase and may be pulled forward when a window is idle, never at the cost of the pilot path.

| Milestone                                      | Checkpoints                     | Count |
| ---------------------------------------------- | ------------------------------- | ----- |
| M0 Finish Phase 13 and discovery               | 00A, 00B, 13B.1, 13B.2, 13B.3   | 5     |
| M1 Staff, fees, invoices, payments, receipts   | Phases 14 to 18                 | 15    |
| M2 Parent portal and attendance                | Phases 19, 20, then **Gate G1** | 6     |
| M3 Academic operations and messaging           | Phases 21 to 28                 | 25    |
| M4 AI CarryON (only after the pilot is stable) | Phases 29 to 38                 | 27    |

M0 to M2 equal the README §38.5 first pilot boundary (26 checkpoints). Do not start M4 before the pilot runs on real data.

**Gate G1 (not a phase, no renumbering): pilot release gate.** One window after 20B: manual mobile and desktop pass over every
shipped screen (several earlier phases still list manual checks as outstanding), a staging deployment test on Hostinger, a database
backup and restore drill, a secrets and real-data scan of the repository, and removal of dummy seed rows from any real database.
Real student data must not be entered before G1 passes.

## Session procedure

### Start of a session

1. `git pull`; confirm the working tree is clean and you are on the checkpoint's branch (see below).
2. Read `docs/implementation/STATUS.md`, then this checkpoint's entry here, then its phase brief.
3. Give the short plan the README asks for (files, schema impact, risks). Do only this checkpoint.

### Branches and commits

- One branch per phase part: `phase/NN-short-name` (13B: `phase/13b-batch-assignments`). One commit per checkpoint,
  message `feat: <summary> (NNx.n)`. Documentation-only checkpoints use `docs:`.
- Push after every checkpoint. Open the pull request after the last checkpoint of the phase, or earlier if a checkpoint is
  merge-safe on its own (no screens, all checks green).
- Never merge a red branch. A half-finished halfway stop goes on the branch as `wip: ... (NNx.n)` and is never merged.

### Ending a session (never lose progress)

Start this when about a quarter of the window is left, or when the checkpoint is done. Do not start new scope.

1. **Stop adding features.** Finish or revert the change in hand.
2. Run `npm run format:check`, `lint`, `typecheck`, `npm test`, `npm run build`, and `npm run test:db` when a database is available.
   Record the real results. Never write "passed" for a command that was not run.
3. If something is red and cannot be fixed quickly: revert to the last green state, or commit as `wip:` on the branch and name the
   failing test in STATUS.md. Never claim the checkpoint is done.
4. Update `docs/implementation/STATUS.md` (fields as in that file) with: what was finished, commands run and results, known gaps,
   the exact next smallest task and which checkpoint comes next.
5. Update this file's **Status** line for the checkpoint: `DONE` only if every "Done when" item was verified; otherwise
   `IN PROGRESS (stopped at: ...)`. Update the status table above.
6. Commit, then push. If the session has no push access, produce `git format-patch` files and say so in the last message so you can
   apply them with `git am`. A session that cannot push has not saved its work until you do.
7. Write the resume prompt in the last message: "Resume at checkpoint NNx.n. Read STATUS.md and EXECUTION_CHECKPOINTS.md."

Windows differ in size. If a checkpoint finishes early, stop at the commit rather than starting the next one half-way, unless
the next one is marked S.

### Prompt to paste at the start of each session

```text
Clone AmitAgent/institute-os. Read README.md, docs/architecture/, docs/implementation/STATUS.md,
docs/implementation/EXECUTION_CHECKPOINTS.md and the phase brief for checkpoint <ID>.
Do ONLY checkpoint <ID>. Do not start other checkpoints or later phases. Do not ask questions:
use the safe defaults and list them at the end. Give a short plan first, implement with tests,
run format:check, lint, typecheck, tests and build (and test:db if a database is available),
then follow "Ending a session" in EXECUTION_CHECKPOINTS.md. Never claim a test passed unless you ran it.
```

---

## Checkpoints

Every entry lists database (DB), backend (BE), frontend (FE), tests, done-when, dependencies, complexity, whether it fits one free
window, and status. All statuses are NOT STARTED unless shown. "Done when" always also means: format, lint, type-check, unit tests,
database tests and build were run and recorded, tenant isolation and permission checks have tests, and docs and STATUS are updated.

### Phase 00: Product discovery (MEDIUM, docs only, split by the meeting with Sir)

### 00A: Question list and draft pilot configuration

`Complexity: S` · `Fits one window: yes` · `Status: NOT STARTED` · `Depends on: none`

- **DB / BE / FE:** none. Files: `docs/discovery/open-questions.md`, `pilot-configuration.md` (draft), `user-journeys.md`, glossary additions.
- **Tests:** `format:check` only.
- **Done when:** every unknown is `TBD`; no invented operational fact; the register lists item, owner, status and which checkpoint it blocks.

### 00B: Record Sir's answers

`Complexity: S` · `Fits one window: yes` · `Status: NOT STARTED` · `Depends on: 00A` · **Needs first:** meeting with Sir

- **DB / BE / FE:** none. Updates the discovery files with confirmed facts.
- **Done when:** answers are recorded with date and source; register statuses updated; checkpoints that were blocked (15A.1, 16A, 18A.2, 22A.1) are marked unblocked or still blocked.
- **No real student, guardian or payment data and no private phone numbers in the public repository.**

### Phase 13: Coaching courses and batches (LARGE)

13A is COMPLETED (merged, PR #18); 13B.1 and 13B.2 are merged; 13B.3 is done on `phase/13b3-assignment-screens`. Full scope and acceptance criteria for the rest: `docs/phases/phase-13-coaching-courses-batches.md`.

### 13B.1: Enrollment-to-batch assignment foundation

`Complexity: L` · `Fits one window: tight (halfway stop after migration and database tests)` · `Status: DONE` · `Depends on: 13A`

- **DB:** `enrollment_batch_assignments` (migration 0013, history rows, triggers, composite keys; two small unique keys on courses and batches).
- **BE:** assign, end, move, list services in `academics-coaching/assignments.ts`; audit; no deletes.
- **FE:** none.
- **Tests:** database refusals on raw SQL, scope and tenant matrix, parallel duplicate assignment, extended boundary and migration tests.
- **Done when:** see the brief. No seat check, no actions, no screens.

### 13B.2: Seat limits and overbooking protection

`Complexity: M` · `Fits one window: yes (halfway stop after service-level enforcement)` · `Status: DONE` · `Depends on: 13B.1`

- **DB:** optional trigger backstop that locks the batch row and counts.
- **BE:** full-batch refusal under the batch lock; seat counts; capacity-lowering rule; seat rule for withdrawn and reopened enrollments.
- **FE:** none.
- **Tests:** N parallel assignments to one free seat, move into a full batch, opposite moves (no deadlock), capacity-lowering race, archive race.
- **Done when:** see the brief; seat rule recorded in an ADR.

### 13B.3: Assignment screens, regression and Phase 13 close-out

`Complexity: M` · `Fits one window: yes (halfway stop after actions and student-page block)` · `Status: DONE` · `Depends on: 13B.1, 13B.2`

- **DB:** none. **BE:** server actions in `students/batch-assignment-actions.ts`. **FE:** Batches block on coaching enrollments, roster and seats on the batch page, strings.
- **Tests:** action boundaries, message mapping, regression for 12B, 13A, 13B.1, 13B.2, page smoke check.
- **Done when:** see the brief; pull request for Phase 13; Phase 13 marked complete only now.

### Phase 14: Staff and teacher profiles (LARGE)

### 14A: Staff records and profiles

`Complexity: M` · `Fits one window: yes (halfway stop after services)` · `Status: DONE` · `Depends on: 06, 07`

- **DB:** `staff` (identity only: name, employment status, subject expertise, optional unique link to a user account with a tenant key).
- **BE:** `src/modules/staff`: create, edit, archive, list, get; link only to an existing membership; permissions `staff.read` and `staff.manage` (already exist); branch scope; audit.
- **FE:** staff list, profile and form under `/admin/staff` (navigation entry), no payroll or sensitive HR fields.
- **Tests:** tenant and branch isolation, one account per staff member, validators, boundary tests.
- **Done when:** staff can be created, edited, archived and linked; a teacher sees only their own profile unless granted `staff.read`.

### 14B.1: Assignment model and teacher-scope helper

`Complexity: L` · `Fits one window: tight (halfway stop after migration and database tests)` · `Status: DONE` · `Depends on: 14A, 12, 13A`

- **DB:** `staff_assignments` (branch, program, active date range) and `teacher_assignments` (class-section-year plus subject, or batch plus subject, exactly one; date ranges; composite keys proving same pair and branch).
- **BE:** assign, end, list; a policy helper such as `canTeachGroup(context, group, date)` that attendance, marks and progress will call. Ending sets an end date; nothing is deleted.
- **FE:** none.
- **Tests:** database refusals (both targets set, cross-pair, cross-tenant), helper matrix (expired, other teacher, other branch).
- **Done when:** the helper's allow and deny matrix is tested. Note: inspection found no code placeholders to replace from Phase 12, only comments, so nothing is removed.

### 14B.2: Assignment screens and Phase 14 close-out

`Complexity: M` · `Fits one window: yes` · `Status: DONE` · `Depends on: 14B.1, 13B.3`

- **DB:** none. **BE:** actions. **FE:** assignments on the staff profile; class teacher on the section page; teachers on the batch page.
- **Tests:** action boundaries, page smoke check, regression for 12 and 13.
- **Done when:** README §38.4 checks run; pull request; ADR only if the scope model needed a decision.

### Phase 15: Fee structures and fee accounts (LARGE)

### 15A.1: Money helpers and fee configuration (backend)

`Complexity: M` · `Fits one window: yes` · `Status: DONE (demo amounts; real ones after 00B)` · `Depends on: 11, 12, 13A` · **Needs first:** real fees (default: demo amounts)

- **DB:** `fee_heads`, `fee_structures` (branch-program pair, optional year, class or course target, frequency rule not hardcoded to monthly, amount in integer paise, positive check).
- **BE:** `src/modules/finance`: integer-paise money type with parse and format (no floats), configuration services; changing a structure is owner-only until Phase 27; audit; no amounts in logs.
- **FE:** none.
- **Tests:** unit tests for money, database constraints, owner-only, tenant and branch isolation.
- **Done when:** all of the above tested; no hardcoded fee anywhere under `src/`.

### 15A.2: Fee configuration screens and demo seed

`Complexity: M` · `Fits one window: yes` · `Status: DONE` · `Depends on: 15A.1`

- **DB:** none (seed only, rows marked demo). **BE:** actions. **FE:** `/admin/fees` heads and structures: list, create, edit, archive.
- **Tests:** action boundaries, seeded pages return 200, non-owner can read but not change.
- **Done when:** demo data is clearly marked and replaceable.

### 15B: Fee account per enrollment

`Complexity: L` · `Fits one window: tight (halfway stop after the activation hook and its tests)` · `Status: DONE (pull request to open)` · `Depends on: 15A.1, 11`

- **DB:** `fee_accounts`, unique per enrollment, composite key proving the enrollment's pair and branch; an idempotent backfill for existing enrollments.
- **BE:** create the account inside the enrollment-activation transaction (this edits Phase 11 code, so regression tests for admissions and enrollment are required); an "ensure account" function; read access with `fees.read`.
- **FE:** read-only fee account summary on each enrollment on the student page.
- **Tests:** activation creates exactly one account; a failure rolls back both; backfill twice changes nothing; cross-tenant.
- **Done when:** pull request for Phase 15; Phase 11 tests still pass.

### Phase 16: Invoices and balances (MEDIUM)

### 16A: Invoice tables, generation and balance

`Complexity: L` · `Fits one window: tight (halfway stop after tables and numbering)` · `Status: DONE (defaults: whole paise, institute time zone)` · `Depends on: 15B` · **Needs first:** rounding rule (default whole paise) and India time zone

- **DB:** `fee_invoices`, `fee_invoice_items`; unique (account, period, fee head); race-safe invoice number per tenant.
- **BE:** generate for one account and period on demand, idempotent; balance function written to subtract allocations (none exist until 17A.2); finance permission; audit; due dates in India time.
- **FE:** none.
- **Tests:** duplicate prevention under parallel calls, numbers unique under parallel calls, whole-paise rule, tenant isolation.
- **Done when:** a second generation call creates nothing and returns the existing invoice.

### 16B: Cancellation by reversal, invoice screens and Phase 16 close-out

`Complexity: M` · `Fits one window: yes` · `Status: DONE` · `Depends on: 16A`

- **DB:** reversal representation (append-only). **BE:** cancel with a required reason, audited, never a delete. **FE:** invoice list, detail and generate screens.
- **Tests:** cancel twice is a no-op, original rows unchanged, screens 200.
- **Done when:** pull request for Phase 16.

### Phase 17: Payment recording and allocation (VERY LARGE: money, concurrency, idempotency)

### 17A.1: Payment recording with idempotency

`Complexity: M` · `Fits one window: yes` · `Status: DONE` · `Depends on: 16A`

- **DB:** `payments` (method cash, UPI or bank; reference; amount in paise; collector; confirmed time; idempotency key unique per tenant).
- **BE:** record in a transaction; a repeated key returns the same payment; a new collector permission (for example `fees.collect`) added to the permission list and role templates; audit.
- **FE:** none.
- **Tests:** same key twice (also in parallel) gives one row, permission matrix, tenant isolation, amount must be positive.
- **Done when:** a browser success message is never the proof; only the stored row is.

### 17A.2: Allocation across invoices

`Complexity: L` · `Fits one window: tight (may carry over; do not stop half-way through the locking code)` · `Status: DONE (default: one payment may be split across a student's accounts)` · `Depends on: 17A.1`

- **DB:** `payment_allocations` with checks: allocated cannot exceed paid, allocation cannot exceed the invoice's outstanding amount.
- **BE:** allocate with row locks in a fixed order, advance remainder, ledgers stay separate per enrollment (one payment may be split; confirm with Sir). The 16A balance function now reads allocations.
- **FE:** none.
- **Tests:** two allocations racing on one invoice, over-allocation refused by the database, remainder arithmetic, split across accounts.
- **Done when:** concurrency tests pass repeatedly, not once.

### 17B.1: Reversal entries

`Complexity: M` · `Fits one window: yes` · `Status: DONE` · `Depends on: 17A.2`

- **DB:** append-only reversal rows for payments and allocations, with triggers that refuse update and delete (same pattern as `enrollment_placements`).
- **BE:** reverse a payment with a required reason and permission; invoice outstanding is restored; audited.
- **FE:** none.
- **Tests:** double reversal, balances restored, reversal racing a new allocation.
- **Done when:** no financial row can be edited or deleted, proved on raw SQL.

### 17B.2: Payment screens and Phase 17 close-out

`Complexity: M` · `Fits one window: yes` · `Status: DONE (manual mobile check recorded as outstanding)` · `Depends on: 17B.1`

- **DB:** none. **BE:** actions. **FE:** record-payment form (key generated by the server-rendered form), allocate, list, detail, reverse with reason.
- **Tests:** action boundaries, page smoke check, regression for 15 and 16.
- **Done when:** pull request for Phase 17; manual mobile check done or recorded as outstanding.

### Phase 18: Receipts and finance reports (LARGE)

### 18A.1: Receipt records and numbering

`Complexity: M` · `Fits one window: yes` · `Status: DONE (default RCPT-000001 per institute; one receipt per payment across programs)` · `Depends on: 17B.1` · **Needs first:** number format (default recorded as an assumption)

- **DB:** `receipts`; unique (tenant, number) and unique (payment); lines refer to allocations.
- **BE:** issue exactly one receipt per confirmed payment, race-safe numbering; a reversed payment voids its receipt, never deletes it.
- **FE:** none.
- **Tests:** retries create one receipt, parallel numbers unique, reversal handling.
- **Done when:** one receipt per payment is enforced by the database.

### 18A.2: PDF receipt and private download

`Complexity: L` · `Fits one window: tight (spike the PDF library first)` · `Status: DONE (pdfkit + Noto fonts, ADR-0022; English A5 template)` · `Depends on: 18A.1` · **Needs first:** receipt look, Hindi font (default: English template)

- **DB:** none. **BE:** server-side PDF generated on demand from stored data (one new dependency, decided in an ADR), permission check and an audit row on every retrieval, within hosting memory and time limits.
- **FE:** download button on the payment detail.
- **Tests:** PDF built only from stored rows, denial cases, audit row written, nothing stored.
- **Done when:** a receipt downloads for authorised staff only.

### 18B: Finance reports and Phase 18 close-out

`Complexity: M` · `Fits one window: yes` · `Status: DONE (ADR-0023)` · `Depends on: 18A.1`

- **DB:** none (indexes only if measured). **BE:** daily and monthly collections, outstanding by branch and program, payment-method breakdown, each with its date range in India time. **FE:** report screens.
- **Tests:** totals match a fixture, reversed payments excluded, branch-scoped user sees only their branches.
- **Done when:** pull request for Phase 18.

### Phase 19: Parent portal MVP (LARGE, security-critical)

### 19A.1: Guardian sign-in decision and account link

`Complexity: L` · `Fits one window: tight (halfway stop after the ADR and migration)` · `Status: DONE (email + password, chosen by the user; ADR-0024)` · `Depends on: 10, 11, 18B` · **Needs first:** login method (default: password with a setup link created by staff)

- **DB:** nullable link from a guardian to a user, unique per tenant, tenant key; a guardian role template. Note: `users.email` is required but guardians have only a phone, so the ADR must decide how a guardian gets an email-like login.
- **BE:** staff action to create portal access and a setup link using the existing reset mechanism; sign-in rate limit; no leak of whether an ID exists.
- **FE:** "Create portal access" on the guardian page; guardian password-setup page (reuse the reset form).
- **Tests:** only a verified guardian can be linked, revoked link gives no access, cross-tenant, enumeration-safe responses.
- **Done when:** a guardian can sign in and reach `/parent` and nothing else.

### 19A.2: Child access layer and read-only views

`Complexity: L` · `Fits one window: tight` · `Status: DONE (ADR-0025)` · `Depends on: 19A.1, 15B`

- **DB:** optional per-enrollment visibility flag. **BE:** one server function that derives the guardian's children from verified, non-revoked links on every request; a student id from the client is never authority.
- **FE:** `/parent` child switcher, profile, authorised enrollments, fee status per enrollment.
- **Tests:** guardian A cannot reach guardian B's child (full matrix), revoked link shows nothing, unknown and foreign ids give the same answer, route and middleware tests.
- **Done when:** the matrix passes; this layer is the only way parent pages read student data.

### 19B: Receipts, mobile and Hindi-friendly layout, Phase 19 close-out

`Complexity: M` · `Fits one window: yes` · `Status: DONE (ADR-0026; manual phone check recorded as outstanding)` · `Depends on: 19A.2, 18A.2`

- **DB:** none. **BE:** receipt download through the link check, audited. **FE:** mobile-first layout, Hindi-ready fonts and wrapping.
- **Decision needed:** the app has no translation system (one English `messages` object). Default: Hindi-ready layout now, Hindi strings for the portal only through a small message-bundle pattern recorded in an ADR.
- **Tests:** receipt access matrix, page smoke check. **Done when:** pull request for Phase 19; manual mobile check done or recorded.

### Phase 20: Attendance MVP (LARGE)

### 20A.1: Attendance data model and services

`Complexity: L` · `Fits one window: tight (halfway stop after migration and database tests)` · `Status: DONE` · `Depends on: 14B.1, 12, 13B.3`

- **DB:** `attendance_sessions` (unique group, date, label; a group is a section-year or a batch, exactly one), `attendance_records` (unique session and enrollment), `attendance_corrections`; triggers keep submitted records unchanged except through corrections.
- **BE:** create session, save draft, submit, list; roster from active placements or batch assignments; teacher scope through the 14B.1 helper; statuses present, absent, late, leave; `attendance.manage` already exists.
- **FE:** none.
- **Tests:** database refusals, scope matrix (other teacher, expired assignment), draft versus submitted.
- **Done when:** submitted records cannot be overwritten, proved on raw SQL.

### 20A.2: Teacher marking screens

`Complexity: M` · `Fits one window: yes` · `Status: DONE` · `Depends on: 20A.1`

- **DB:** none. **BE:** actions. **FE:** mobile-friendly marking screen: group, date, session, mark all, save draft, submit.
- **Tests:** action boundaries, seeded page smoke check. **Done when:** a teacher marks and submits for their own group only.

### 20B: Corrections, owner view and Phase 20 close-out

`Complexity: M` · `Fits one window: yes` · `Status: DONE` · `Depends on: 20A.2` · **Needs first:** who approves corrections (default: owner)

- **DB:** none. **BE:** correction with a mandatory reason, before and after kept, permission checked. **FE:** owner list of submitted attendance, correction form.
- **Tests:** correction without reason refused, history complete, owner-only default. **Done when:** pull request for Phase 20. Then run **Gate G1**.

### Phase 21: Parent attendance and notices (LARGE)

### 21A.1: Notices and audience resolution (backend)

`Complexity: L` · `Fits one window: tight` · `Status: DONE` · `Depends on: 19A.2, 20A.1`

- **DB:** `notices` (draft, published, expired), `notice_audiences` (institute, branch, program, class or section, batch, selected guardians).
- **BE:** create, publish, expire; a server function that resolves which notices one guardian may see from verified links, enrollments, placements and batch assignments.
- **FE:** none.
- **Tests:** resolution matrix, drafts and expired notices never visible, tenant isolation. **Done when:** the matrix passes.

### 21A.2: Staff notice screens and parent attendance history

`Complexity: M` · `Fits one window: yes` · `Status: DONE` · `Depends on: 21A.1`

- **DB:** none. **BE:** parent attendance history per authorised enrollment through the 19A.2 access layer, submitted records only. **FE:** staff draft, publish, expire screens; parent attendance history page.
- **Tests:** a guardian sees only their linked child's attendance; action boundaries. **Done when:** both screens work on seeded data.

### 21B: Notices in the portal, notification preferences and Phase 21 close-out

`Complexity: M` · `Fits one window: yes` · `Status: DONE` · `Depends on: 21A.2`

- **DB:** `guardian_notification_preferences` (channels, opt-in, quiet hours), stored only. **BE:** preference services. **FE:** portal notice list, preference form.
- **Tests:** audience on the server, preference defaults. **Done when:** pull request for Phase 21; default preference values recorded.

### Phase 22: Examinations and marks (VERY LARGE)

### 22A.1: Grade scales and examination setup

`Complexity: L` · `Fits one window: tight (halfway stop after services)` · `Status: DONE` · `Depends on: 14B.1, 12, 13B.3` · **Needs first:** grading scale and pass rules (default: demo scale marked demo)

- **DB:** grade scales, `examinations`, `examination_subjects`; school exams and coaching tests keep separate formats.
- **BE:** configuration services; new permissions to manage, enter, approve and publish exams added to the permission list and role templates.
- **FE:** setup screens. **Tests:** database constraints, permission matrix, tenant isolation. **Done when:** exams and subjects can be set up for a class or a batch.

### 22A.2: Marks entry and calculation

`Complexity: L` · `Fits one window: tight` · `Status: DONE` · `Depends on: 22A.1`

- **DB:** `marks` (unique exam subject and enrollment; absent stored separately from zero).
- **BE:** entry service using teacher scope; a pure calculation module for percentage and grade, unit tested. **FE:** mobile marks entry screen.
- **Tests:** absent is not zero, scale boundaries, scope matrix. **Done when:** a teacher enters marks only for assigned subjects.

### 22B.1: States, separate approver and correction history

`Complexity: L` · `Fits one window: tight` · `Status: DONE` · `Depends on: 22A.2`

- **DB:** state column with enforced transitions (draft, submitted, in review, published); versioned correction rows.
- **BE:** transitions with separate enter, approve and publish permissions; the approver cannot be the enterer; published results are never edited in place; every change audited. **FE:** none.
- **Tests:** full state matrix, self-approval refused, correction history. **Done when:** raw SQL cannot edit a published mark.

### 22B.2: Review and publish screens, Phase 22 close-out

`Complexity: M` · `Fits one window: yes` · `Status: DONE` · `Depends on: 22B.1`

- **DB:** none. **BE:** actions. **FE:** review queue, publish, staff result view.
- **Gap recorded:** no phase shows published results to guardians; decide before 19 to 21 style views are extended. **Done when:** pull request for Phase 22.

### Phase 23: Homework and resources (VERY LARGE; the brief itself suggests splitting)

### 23A.1: Private storage adapter

`Complexity: L` · `Fits one window: tight (halfway stop after the interface and mock)` · `Status: DONE` · `Depends on: none (may be pulled forward)` · **Needs first:** storage account (default: mock only; Cloudflare R2 free tier, check current terms)

- **DB:** a generic file-metadata table (key, type, size, uploader) reused by later phases.
- **BE:** `src/integrations/storage` interface, S3-compatible adapter (one dependency, decided in an ADR) and an in-memory mock; tenant-prefixed keys; short-lived signed links only after a permission check; upload validation by content, size and safe name.
- **FE:** none. **Tests:** validators, key-prefix properties, cross-tenant access denied. **Done when:** no public bucket path exists in code.

### 23A.2: Homework and resource tables and audience services

`Complexity: M` · `Fits one window: yes` · `Status: DONE` · `Depends on: 23A.1, 14B.1, 21A.1`

- **DB:** `homework`, `learning_resources`, `resource_assignments`. **BE:** create, publish, assign audience (reuse the 21A.1 resolver); teacher scope. **FE:** none.
- **Tests:** audience matrix, scope, tenant isolation. **Done when:** a guardian-visible set of items can be computed.

### 23B.1: Teacher screens for homework and resources

`Complexity: M` · `Fits one window: yes` · `Status: DONE` · `Depends on: 23A.2`

- **DB:** none. **BE:** actions with upload validation. **FE:** create homework, upload resource, choose audience, list.
- **Tests:** action boundaries, rejected file types. **Done when:** a teacher can publish to a permitted audience.

### 23B.2: Parent view, signed download and Phase 23 close-out

`Complexity: M` · `Fits one window: yes` · `Status: DONE` · `Depends on: 23B.1, 19A.2`

- **DB:** none. **BE:** download only after the guardian-link and audience check; audited. **FE:** portal homework and resources.
- **Gap recorded:** a student portal is not in the roadmap although the brief's done-when names students. **Done when:** pull request for Phase 23.

### Phase 24: Timetable and syllabus (LARGE)

### 24A.1: Timetable model and conflict detection

`Complexity: L` · `Fits one window: tight (halfway stop after the ADR and migration)` · `Status: DONE` · `Depends on: 13B.3, 14B.1, 20A.1`

- **DB:** `classrooms`, `timetable_slots`, `timetable_sessions`. An ADR first: Phase 13A already stores `coaching_batch_slots`; the brief wants one slot model. Decide a link or a read path that does not redesign 13A.
- **BE:** conflict detection for teacher, classroom and group as a pure function plus a database guard where practical (an exclusion constraint would need the `btree_gist` extension, which is a dependency decision).
- **FE:** none. **Tests:** conflict matrix including back-to-back and identical start times. **Done when:** a conflicting slot cannot be published.

### 24A.2: Timetable editor and publish

`Complexity: M` · `Fits one window: yes` · `Status: DONE` · `Depends on: 24A.1`

- **DB:** none. **BE:** publish blocked by conflicts, authorised planners only. **FE:** timetable editor and read views.
- **Tests:** action boundaries, page smoke check. **Done when:** a conflict message names what clashes. **Needs first:** pilot period lengths.

### 24B: Syllabus units, lesson progress and Phase 24 close-out

`Complexity: M` · `Fits one window: yes` · `Status: DONE` · `Depends on: 24A.1`

- **DB:** `syllabus_units`, `lesson_progress`. **BE:** a teacher updates progress only for their assignments. **FE:** syllabus and progress screens.
- **Tests:** scope matrix. **Done when:** pull request for Phase 24.

### Phase 25: WhatsApp receipt delivery (VERY LARGE, paid external service)

### 25A.1: Job table and runner

`Complexity: L` · `Fits one window: tight` · `Status: DONE` · `Depends on: none (may be pulled forward)` · **Needs first:** confirm cron limits of the chosen Hostinger plan (default: a secret-protected trigger endpoint, documented)

- **DB:** `notification_jobs` (tenant, type, payload reference, status, attempts, next run, idempotency key unique per tenant, event and channel).
- **BE:** `src/jobs`: safe claim (skip locked), retry with backoff, maximum attempts, bounded run; authenticated cron route handler. The repository has no `src/jobs` today.
- **FE:** none. **Tests:** two runners never claim one job, backoff schedule, attempt cap. **Done when:** a job survives a crash and runs once.

### 25A.2: Provider adapter, mock, templates and deliveries

`Complexity: M` · `Fits one window: yes` · `Status: DONE` · `Depends on: 25A.1`

- **DB:** `message_templates`, `notification_deliveries`. **BE:** `src/integrations/whatsapp` interface, mock provider, real adapter skeleton disabled; credentials only in environment; no phone numbers or bodies in logs. **FE:** none.
- **Tests:** everything against the mock. **Done when:** no test can reach a real provider.

### 25B.1: Receipt hook and consent gate

`Complexity: M` · `Fits one window: yes` · `Status: DONE` · `Depends on: 25A.2, 18A.1, 21B`

- **DB:** none. **BE:** enqueue a job when a receipt is issued (an edit to 18A.1 code, so regression tests); consent and preference check before every send; a failure writes only the delivery record.
- **FE:** none. **Tests:** provider throws and the payment and receipt are unchanged; no consent means no send. **Done when:** failure isolation is proved.

### 25B.2: Webhook, delivery states, resend, usage and Phase 25 close-out

`Complexity: L` · `Fits one window: tight` · `Status: DONE` · `Depends on: 25B.1` · **Needs first:** business account (test on the mock only until then)

- **DB:** state transitions. **BE:** webhook with signature check, states pending to read and failed, manual resend by permission, usage count. **FE:** delivery list on the payment detail, usage count for the owner.
- **Tests:** bad signature refused, state order, resend audited. **Done when:** pull request for Phase 25.

### Phase 26: Notification centre (MEDIUM)

### 26A: Preferences, templates and event types

`Complexity: M` · `Fits one window: yes (halfway stop after the precedence resolver)` · `Status: DONE` · `Depends on: 25B.2, 21B`

- **DB:** institute-level settings, opt-out records, event types (receipt, notice, absence, reminder). **BE:** precedence resolver (institute, then guardian; opt-out always wins; quiet hours defer in India time). **FE:** basic settings screens.
- **Tests:** resolver matrix, deferral rather than drop. **Done when:** the resolver is the only place that decides whether to send.

### 26B: Email channel, delivery history, disabled reminders, Phase 26 close-out

`Complexity: L` · `Fits one window: tight (halfway stop after the email channel)` · `Status: DONE` · `Depends on: 26A` · **Needs first:** email provider, reminder wording

- **DB:** extensions to deliveries. **BE:** the existing `Mailer` only has `sendPasswordReset`; extend it without breaking the auth tests; provider adapter; reminders built behind an owner switch that is off. **FE:** delivery history with failures and retries.
- **Tests:** auth mailer regression, history permission, reminders off by default. **Done when:** pull request for Phase 26.

### Phase 27: Tasks and approvals (LARGE; touches the core permission check)

### 27A.1: Tasks

`Complexity: M` · `Fits one window: yes` · `Status: DONE` · `Depends on: 06, 14A`

- **DB:** `tasks` with the README fields. **BE:** create, assign, status, completion note; attachments through the 23A.1 storage. **FE:** task screens.
- **Tests:** scope, status transitions. **Done when:** a task can be delegated and completed with a note.

### 27A.2: Temporary permission grants

`Complexity: L` · `Fits one window: tight` · `Status: DONE` · `Depends on: 27A.1`

- **DB:** expiry and revoker fields on grants. **BE:** the permission helper checks expiry and revocation on every request; a grant covers only named permissions and resources; revocation applies on the next request. **FE:** minimal grant and revoke screen.
- **Tests:** expiry boundary, revoke takes effect at once, permanent roles unaffected, the whole existing permission suite still passes.
- **Done when:** no existing permission test changed.

### 27B: Approval engine, fee-structure approval and Phase 27 close-out

`Complexity: L` · `Fits one window: tight` · `Status: DONE` · `Depends on: 27A.2, 15A.2, 26B`

- **DB:** `approval_policies`, `approval_requests`. **BE:** engine with a requester-cannot-approve rule; first consumer: changing a fee structure (replaces the owner-only rule from 15A.1, which stays the fallback when no policy exists). **FE:** approvals inbox.
- **Tests:** self-approval refused, fee change blocked until approved. **Done when:** pull request for Phase 27.

### Phase 28: Owner dashboard (MEDIUM)

### 28A: Dashboard shell with student and attendance metrics

`Complexity: M` · `Fits one window: yes` · `Status: DONE` · `Depends on: 20B, 21B`

- **DB:** none (indexes only if measured). **BE:** `src/modules/reporting` queries with date range and a live or historical label; branch and program filter. **FE:** owner dashboard cards.
- **Tests:** numbers match fixtures, branch-scoped users. **Done when:** every number traces to records.

### 28B: Finance metrics, approvals, drill-down and Phase 28 close-out

`Complexity: M` · `Fits one window: yes` · `Status: DONE` · `Depends on: 28A, 18B, 27B`

- **DB:** none. **BE:** collection, outstanding, pending approvals. **FE:** cards and drill-down links to reports.
- **Tests:** totals equal the 18B reports. **Done when:** pull request for Phase 28. **This ends M3.**

### Phase 29: CarryON settings and providers (MEDIUM; start only after the pilot is stable)

### 29A: Workspace, settings and module boundary

`Complexity: M` · `Fits one window: yes` · `Status: DONE` · `Depends on: 06, 28B`

- **DB:** `carryon_workspaces` (kind left open), channel settings, branding profile, budget. **BE:** `src/modules/ai-carryon`; an ADR defining the boundary: it may use tenancy, identity-access, audit and database conventions, and may not import ERP domain modules or tables. **FE:** settings screens.
- **Tests:** tenant isolation. **Done when:** the allowed imports are written down.

### 29B: Provider interface, budget guard, usage log, CI boundary and Phase 29 close-out

`Complexity: L` · `Fits one window: tight (halfway stop after mock and budget guard)` · `Status: DONE` · `Depends on: 29A` · **Needs first:** provider choice (default: Grok adapter plus mock)

- **DB:** `ai_usage_logs` (counts, model, cost; no private content). **BE:** text provider interface, mock, Grok adapter with the key only from the environment, hard budget check before every call, CI rule enforcing the boundary. **FE:** usage view.
- **Tests:** over-budget call refused, boundary rule fails on a forbidden import. **Done when:** pull request for Phase 29.

### Phase 30: YouTube OAuth (MEDIUM)

### 30A: ADR, connect flow and encrypted token storage

`Complexity: L` · `Fits one window: tight` · `Status: DONE (Google mocked)` · `Depends on: 29B` · **Needs first:** Google Cloud project and channel owner access

- **DB:** `youtube_channels`, `youtube_credentials` (encrypted). **BE:** ADR on scopes and testing mode; OAuth with state check bound to tenant and user; token encryption with a key from the environment and a rotation note; tokens never returned or logged. **FE:** connect button.
- **Tests:** Google endpoints mocked, bad state refused, token never in any response. **Done when:** a channel connects in a test environment.

### 30B: Refresh, revoke, status screens and Phase 30 close-out

`Complexity: M` · `Fits one window: yes` · `Status: DONE (Google mocked)` · `Depends on: 30A`

- **DB:** none. **BE:** refresh, revoke on disconnect. **FE:** status and disconnect screens. **Tests:** disconnect revokes, expired refresh handled. **Done when:** pull request for Phase 30.

### Phase 31: Video metadata assistant (MEDIUM)

### 31A: Content projects and metadata generation

`Complexity: M` · `Fits one window: yes` · `Status: DONE (YouTube mocked)` · `Depends on: 29B, 30B`

- **DB:** `carryon_content_projects`, `carryon_metadata_drafts` with versions. **BE:** generate title, description, tags through the provider, validate the output against a schema, append the tenant's branding; check current YouTube limits in official documentation first. **FE:** project form.
- **Tests:** invalid AI output rejected, branding only from the owning tenant, mock provider. **Done when:** a draft is stored in state AI generated.

### 31B: Edit and approve screens, version history, Phase 31 close-out

`Complexity: M` · `Fits one window: yes` · `Status: DONE (YouTube mocked)` · `Depends on: 31A`

- **DB:** none. **BE:** state changes draft, AI generated, needs review, approved. **FE:** edit, approve, history. **Tests:** no path publishes anything. **Done when:** pull request for Phase 31.

### Phase 32: Media upload and status (VERY LARGE, external API risk)

### 32A.1: Upload feasibility spike and ADR

`Complexity: S` · `Fits one window: yes` · `Status: DONE (YouTube mocked)` · `Depends on: 30B` · **Needs first:** a connected test channel

- **DB / BE / FE:** none committed except a documented throwaway script. **Done when:** a written ADR records whether the browser can send video bytes directly to YouTube (cross-origin rules), the quota cost and the fallback decision. If it fails, the attach-existing-video path becomes the main path.

### 32A.2: Upload session backend

`Complexity: M` · `Fits one window: yes` · `Status: DONE (YouTube mocked)` · `Depends on: 32A.1, 31B`

- **DB:** `carryon_uploads` (state, session reference treated as secret, video id, errors). **BE:** create the resumable session on the server for approved projects only, default private. **FE:** none.
- **Tests:** YouTube mocked, unapproved project refused, session reference never returned to another tenant. **Done when:** a session can be created and recorded.

### 32B.1: Browser upload, progress and resume

`Complexity: M` · `Fits one window: yes` · `Status: DONE (YouTube mocked)` · `Depends on: 32A.2`

- **DB:** none. **BE:** progress and state endpoints. **FE:** upload screen with progress, interruption recovery and resume.
- **Tests:** state machine unit tests; the real browser test is manual and recorded. **Done when:** an interrupted upload resumes in the manual test.

### 32B.2: Completion, processing status, idempotent retry, fallback and Phase 32 close-out

`Complexity: L` · `Fits one window: tight` · `Status: DONE (YouTube mocked)` · `Depends on: 32B.1`

- **DB:** none. **BE:** completion check, processing-status job, retry that first checks the existing session or video id, attach an existing video id from YouTube Studio. **FE:** status and attach form.
- **Tests:** retry never makes a duplicate. **Done when:** pull request for Phase 32.

### Phase 33: Thumbnail workflow (MEDIUM)

### 33A: Design brief, upload and versions

`Complexity: M` · `Fits one window: yes` · `Status: DONE (YouTube mocked)` · `Depends on: 23A.1, 31B, 32B.2`

- **DB:** `carryon_thumbnails` (versions, files, approval state, upload status). **BE:** brief through the text provider; `ThumbnailProvider` interface (no image provider chosen); upload to private storage with type, size and dimension checks. **FE:** upload and version list.
- **Tests:** invalid files rejected, private tenant keys. **Done when:** versions are kept.

### 33B: Approval, checklist, upload status and Phase 33 close-out

`Complexity: M` · `Fits one window: yes` · `Status: DONE (YouTube mocked)` · `Depends on: 33A`

- **DB:** none. **BE:** only an approved version goes to YouTube. **FE:** quality checklist, approve, status. **Tests:** unapproved version refused. **Done when:** pull request for Phase 33.

### Phase 34: Live broadcast scheduling (MEDIUM)

### 34A: Live class form and broadcast scheduling

`Complexity: M` · `Fits one window: yes` · `Status: DONE (YouTube mocked)` · `Depends on: 30B, 31B, 33B` · **Needs first:** channel enabled for live streaming

- **DB:** `carryon_live_broadcasts`. **BE:** create or schedule through the API and verify the stream association; approved metadata only; explicit confirmation. **FE:** live class form.
- **Tests:** API mocked, unapproved metadata refused. **Done when:** a broadcast is created in a test channel.

### 34B: State screen, manual test evidence and Phase 34 close-out

`Complexity: M` · `Fits one window: yes (the manual test is yours, not Claude's)` · `Status: DONE (YouTube mocked)` · `Depends on: 34A`

- **DB:** none. **BE:** state refresh. **FE:** state screen showing metadata and thumbnail. **Done when:** the written manual test with real OBS and YouTube Studio is recorded as evidence; pull request for Phase 34.

### Phase 35: Live chat draft assistant (LARGE)

### 35A.1: Worker decision, tables and bounded polling

`Complexity: L` · `Fits one window: tight (halfway stop after polling)` · `Status: DONE (YouTube mocked)` · `Depends on: 29B, 30B, 34B`

- **DB:** `carryon_chat_sessions`, `carryon_chat_messages` (minimal, short retention), `carryon_reply_drafts`. **BE:** an ADR choosing a small worker or coarse cron; polling that respects the interval the API returns, de-duplication, backoff, a stop switch.
- **Tests:** duplicates ignored, stop switch works, mock API. **Done when:** polling is bounded and stoppable.

### 35A.2: Classification and sensitive-topic escalation

`Complexity: M` · `Fits one window: yes` · `Status: DONE (YouTube mocked)` · `Depends on: 35A.1`

- **DB:** none. **BE:** ignore, draft or escalate; fee, marks, attendance, contact and abusive messages always escalate; answers use only the lesson context given; chat text treated as untrusted. **FE:** none.
- **Tests:** a prompt-injection set, sensitive topics never drafted. **Done when:** nothing sensitive can be answered.

### 35B: Draft inbox, limits and Phase 35 close-out

`Complexity: M` · `Fits one window: yes` · `Status: DONE (YouTube mocked)` · `Depends on: 35A.2`

- **DB:** none. **BE:** modes limited to ignore, draft only and human approval; per-session limits and budget check. **FE:** approve, edit, discard. **Tests:** auto-reply impossible. **Done when:** pull request for Phase 35.

### Phase 36: Transcripts, notes and quizzes (LARGE)

### 36A.1: Transcript source and adapter

`Complexity: L` · `Fits one window: tight` · `Status: DONE (2026-12-16, providers mocked)` · `Depends on: 23A.1, 32B.2, 35B` · **Needs first:** how to get audio or captions, and Hindi and Hinglish cost (a short spike decides)

- **DB:** `carryon_transcripts`. **BE:** transcription adapter with a mock, safe retry while the recording is not ready. **FE:** none. **Tests:** retry behaviour, mock only. **Done when:** a transcript is stored for a test recording.

### 36A.2: Chapters and study notes with source references

`Complexity: M` · `Fits one window: yes` · `Status: DONE (2026-12-16, providers mocked)` · `Depends on: 36A.1`

- **DB:** `carryon_learning_drafts` (notes, source references, approval state). **BE:** timestamps, chapters, notes whose claims cite the transcript. **FE:** none.
- **Tests:** a claim without a source is rejected. **Done when:** unapproved material is invisible outside the teacher.

### 36B: Quiz drafts, teacher approval and explicit publish link

`Complexity: L` · `Fits one window: tight` · `Status: DONE (2026-12-16, providers mocked)` · `Depends on: 36A.2, 23B.2`

- **DB:** quiz draft fields. **BE:** quiz generation; publication to the ERP library only through an explicit link and approval step (the integration point respects the 29A boundary and is recorded in an ADR). **FE:** review and approve screens.
- **Tests:** nothing reaches the ERP without approval. **Done when:** pull request for Phase 36.

### Phase 37: Shorts candidate workflow (VERY LARGE, new runtime)

### 37A.1: Candidate segments from approved transcripts

`Complexity: M` · `Fits one window: yes` · `Status: DONE (2026-12-16, providers mocked)` · `Depends on: 36B`

- **DB:** `carryon_short_candidates`. **BE:** suggest segments with timestamps from approved transcripts only. **FE:** manual selection screen. **Tests:** unapproved transcript refused. **Done when:** a teacher can pick candidates.

### 37A.2: Worker runtime and job claim

`Complexity: L` · `Fits one window: tight` · `Status: DONE (2026-12-16, providers mocked)` · `Depends on: 37A.1, 25A.1` · **Needs first:** worker hosting choice and cost

- **DB:** render job table. **BE:** an ADR for the separate runtime; `worker/` skeleton that authenticates to the app and is tenant scoped; the job claim mechanism; no rendering yet. **FE:** none.
- **Tests:** claim is exclusive, wrong tenant refused. **Done when:** an empty job round-trips.

### 37B.1: FFmpeg render

`Complexity: L` · `Fits one window: tight` · `Status: DONE (2026-12-16, providers mocked)` · `Depends on: 37A.2, 33A`

- **DB:** render outputs. **BE:** render 9:16 with captions and approved branding into private tenant-prefixed storage; check Shorts rules against official documentation. **FE:** none.
- **Tests:** a tiny fixture video, failure states recorded. **Done when:** a fixture renders to the right size.

### 37B.2: Preview, approval, upload and Phase 37 close-out

`Complexity: M` · `Fits one window: yes` · `Status: DONE (2026-12-16, providers mocked)` · `Depends on: 37B.1, 32B.2`

- **DB:** none. **BE:** upload only after approval, only through the Phase 32 path. **FE:** preview and approve. **Tests:** unapproved clip refused. **Done when:** pull request for Phase 37.

### Phase 38: Weekly AutoPilot (LARGE)

### 38A.1: Settings, tables and screens

`Complexity: M` · `Fits one window: yes` · `Status: DONE (2026-12-16, providers mocked)` · `Depends on: 29B, 31B, 33B, 36B, 37B.2`

- **DB:** `carryon_autopilot_settings`, `carryon_autopilot_runs` (unique per workspace and week), stage records; separate from the institute's own CarryON settings. **BE:** settings services with hard budget and cost caps. **FE:** settings screens. **Tests:** caps enforced, tenant isolation. **Done when:** settings exist and everything is off by default.

### 38A.2: Weekly scheduler, stages and failures

`Complexity: L` · `Fits one window: tight` · `Status: DONE (2026-12-16, providers mocked)` · `Depends on: 38A.1`

- **DB:** none. **BE:** one run per workspace per week, stages from topic choice to ready-for-approval, failures recorded, the week can be skipped. **FE:** none.
- **Tests:** two scheduler ticks make one run, a failure stops the stage chain. **Done when:** a run reaches ready-for-approval on mocks.

### 38B: Owner approval, disable and cancel, Phase 38 close-out

`Complexity: M` · `Fits one window: yes` · `Status: DONE (2026-12-16, providers mocked)` · `Depends on: 38A.2`

- **DB:** none. **BE:** owner approval before any upload; disable stops new jobs, cancels pending ones, leaves published videos alone; audit of enable and disable; auto-publish off by default. **FE:** approval and disable controls.
- **Tests:** disable then tick creates nothing, published videos untouched. **Done when:** pull request for Phase 38. **This ends the roadmap.**

---

## Audit summary (2026-12-09)

| Measure                                 | Value                                             |
| --------------------------------------- | ------------------------------------------------- |
| Phases still open (00, 13 and 14 to 38) | 27                                                |
| SMALL / MEDIUM / LARGE / VERY LARGE     | 0 / 9 / 12 / 6                                    |
| MEDIUM (2 checkpoints)                  | 00, 16, 26, 28, 29, 30, 31, 33, 34                |
| LARGE (3 checkpoints)                   | 13, 14, 15, 18, 19, 20, 21, 24, 27, 35, 36, 38    |
| VERY LARGE (4 checkpoints)              | 17, 22, 23, 25, 32, 37                            |
| Checkpoints remaining                   | 78 (the earlier plan had 53 parts left after 13A) |
| By complexity S / M / L                 | 3 / 46 / 29                                       |
| Fits one window: yes / tight            | 49 / 29                                           |
| Done so far in this plan                | 0 (13A, outside the 78, is COMPLETED)             |

All 27 open phases need subdivision; the earlier two-part split (SPLIT-PLAN.md) is kept as the _naming_ base, and each part is cut further only where it holds
more than one risky piece. Phases 01 to 12 and 13A are not redesigned.

### Windows needed (an estimate, not a promise)

- Baseline: 78 windows if every window finishes exactly one checkpoint.
- The 29 "tight" checkpoints will sometimes carry over (assume about 40 percent, so about 12 extra windows), plus Gate G1, plus slack for
  checkpoints that wait on an answer or an account: **plan for about 90 to 100 windows**.
- The README §38.5 pilot boundary (M0 to M2 plus G1) is 27 checkpoints: **plan for about 30 to 34 windows**.
- If a window allows two small checkpoints (S or short M) the total falls; if quota is short, the halfway stops keep work safe.

### Critical dependency chains

- Teacher scope: **14B.1** feeds 20A.1, 22A.1, 22A.2, 23A.2, 24A.1 and 24B. Do it carefully; everything academic depends on it.
- Money: 15A.1 to 15B to 16A to 17A.1 to 17A.2 to 17B.1 to 18A.1, then 18A.2 and 19B for receipts. No finance checkpoint may be skipped or reordered.
- Guardian access: **19A.1 and 19A.2** feed 21, 23B.2, 25B.1 and every later parent-facing view. 19A.2's access layer is the only way parent pages read data.
- Infrastructure that does not exist today: storage (**23A.1**) feeds 27A.1, 33A, 36A.1, 37B.1; the job runner (**25A.1**) feeds 25B, 26, 37A.2 and the CarryON jobs; a worker runtime arrives only at **37A.2**.
- CarryON chain: 29B, 30A, 30B, 31, 32, 33, then 34 to 38. Starts only after the pilot is stable.
- Edits to completed phases (each needs regression tests): 15B edits Phase 11 activation; 25B.1 edits 18A.1 receipt issue; 26B extends the auth `Mailer`; 27A.2 edits the core permission check; 27B replaces 15A.1's owner-only rule; 14B.2 and 13B.3 both touch the batch and student pages.

## Risks and architectural concerns found by inspection

1. **Status documents were stale.** STATUS.md said Phases 06 to 09, 11 and 12 were "Complete (review)" but `git log` shows them merged (PRs #9, #10, #11, #12, #15, #17). It also said 13A must not merge until 13B, yet PR #18 merged it. Corrected in this change.
2. **No background or external infrastructure exists.** There is no `src/jobs`, `src/integrations`, `worker/`, object storage, PDF generation, WhatsApp or email provider, and CI has no deploy or staging step. Hostinger cron limits are unconfirmed. This is why 25A.1, 23A.1, 18A.2 and 37A.2 are separate checkpoints.
3. **Guardian login does not fit the schema yet.** `users.email` is required, `guardians` has a phone and no email or user link. 19A.1 must settle this in an ADR before any guardian can sign in.
4. **No translation system.** Navigation and messages are one English object, but the portal and receipts are meant to be Hindi-friendly. A small decision is needed before 18A.2 and 19B so Hindi is not retrofitted later.
5. **Two schedule models.** Phase 13A stores `coaching_batch_slots`; Phase 24 asks for one slot model. 24A.1 starts with an ADR so 13A is not redesigned.
6. **Permission list is thin.** Only `fees.read/manage`, `attendance.read/manage` and `staff.read/manage` exist. Collecting payments, exam enter/approve/publish, tasks, notifications, reports and CarryON each need new keys and role-template updates, with the existing permission tests extended each time.
7. **Money and concurrency are the highest-risk code.** 16A numbering, 17A.2 allocation and 17B.1 reversal each get their own checkpoint and repeated concurrency tests.
8. **CarryON boundary versus shared services.** "No ERP imports" needs a written list of shared services it may use (tenancy, identity, audit). 29A records it; 29B enforces it in CI.
9. **Manual checks are outstanding in several earlier phases** and no staging deployment is recorded. Gate G1 exists for this; do not load real student data before it.
10. **Sessions may have no push access.** The session end procedure therefore ends with a patch file and a resume prompt, not only a push.

## Features the README requires that have no phase

Not scheduled here and not added to the roadmap (see `docs/phases/README.md`): AI Institute Assistant, student portal, refunds and concessions and expenses and
reconciliation and online payment gateway, leave and payroll and staff attendance, complaints, report cards and promotion, guardian-visible exam results,
object-storage setup for admission documents, tenant onboarding and a dedicated audit-log screen. Decide where they go before the phase that needs them.
