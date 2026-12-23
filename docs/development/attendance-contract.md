# Attendance and absence messages: the contract (Phase 67)

Written before the attendance student card (Phase 68) and everything after it touches the register. What follows is
how attendance behaves today and must keep behaving. `tests/unit/attendance-contract.test.ts` fails if any test
listed here is removed, renamed or skipped; `tests/integration/phase67.test.ts` pins what was not pinned before.

## Register flow (`src/modules/attendance/sessions.ts`, ADR-0027)

| Behaviour                                                                                                                                                                        | Where                                            | Pinned by                                                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A teacher sees only the classes and batches they teach that day (`listMyAttendanceGroups`, `canTeachGroup`). Nobody marks outside their own groups, the owner included.          | `sessions.ts`                                    | attendance: "lists only the groups a teacher may mark today", "refuses other teachers, an ended assignment, the owner, another institute and a future date"       |
| Opening a sitting twice (two teachers, two taps) gives one session per group, date and label.                                                                                    | `openAttendanceSession`                          | attendance: "opening the same sitting twice gives the same session"                                                                                               |
| The roster is the group's current roster (active enrollment with an open placement, or an open batch assignment) plus anyone already marked.                                     | `sessionRoster`                                  | attendance: "refuses students who are not in the group…", "marks a coaching batch from its open assignments"                                                      |
| **Order:** students are listed by full name, then enrollment id. There is no roll number: the admission number is shown next to the name. The card keeps this order.             | `sessionRoster`                                  | phase67: "the register lists students by name, with the admission number"                                                                                         |
| Four marks: present, absent, late, leave. A draft saves partially; submit needs every student marked; a submitted session and its marks are frozen by triggers (migration 0026). | `saveAttendanceDraft`, `submitAttendanceSession` | attendance: "saves a partial draft, refuses an incomplete submit, then submits and freezes", "freezes a submitted session and its marks; nothing is ever deleted" |
| Reading a session: a teacher of the group on its date, or a reviewer (`attendance.review`) in its branch; anyone else and any foreign or malformed id get null (404).            | `getAttendanceSheet`                             | attendance: "only teachers of the group and reviewers in its branch can read a session; others get null"                                                          |
| The sheet's fields (see below) are what the page and the card read.                                                                                                              | `AttendanceSheet`                                | phase67: "the sheet keeps the fields the register and the card read"                                                                                              |

## Corrections (`corrections.ts`, Phase 20B)

Only after submit, only with `attendance.correct` (the owner by default), always with a reason and a real change; the
previous and new status, who and why are kept in order. Pinned by the three attendance correction tests.

## Absence messages (`absence-alerts.ts`, Phase 39, ADR-0047)

| Behaviour                                                                                                                                                                                                 | Pinned by                                                                                                           |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Only **absent** triggers a message; late, leave and present never.                                                                                                                                        | phase39: "button: nothing on submit; the button queues for absent students only"                                    |
| `absence_mode` `off` queues nothing and refuses the button; `button` queues only from the buttons; `auto` also queues on submit, as the submitter.                                                        | phase39: the four "modes (39)" tests                                                                                |
| One message per guardian, channel and key `absence:<session>:<enrollment>:<guardian>`; double clicks, concurrent clicks and job re-runs add nothing; the per-student button resends only after a failure. | phase39: "double clicks, concurrent clicks and job re-runs…", "the per-student button resends only after a failure" |
| Opted-out, unverified and unreachable guardians are skipped and shown so.                                                                                                                                 | phase39: "opted-out, unverified and unreachable guardians are skipped and shown so"                                 |
| A teacher sends only for their own groups; no permission, no send; other institutes learn nothing.                                                                                                        | phase39: "a teacher only for their own groups…"                                                                     |
| Absent corrected to present: no absence message if not yet sent; a correction message to those already told.                                                                                              | phase39: "absent corrected to present…"                                                                             |
| A draft register cannot send. The database lets a submitted register take the alert stamp once and nothing else.                                                                                          | phase39: "a draft register cannot send", "lets a submitted register take the alert stamp once…"                     |
| Sending happens only in the job runner; the resolver decides again at send time.                                                                                                                          | phase25 job runner tests; `src/jobs/handlers.ts`                                                                    |

## Parent and student views

A guardian sees only a linked child's **submitted** attendance, through a verified link with attendance allowed
(`src/modules/parent-portal/attendance.ts`). Pinned by phase21: "a guardian sees only their linked child's submitted
attendance; any other id is null", "a link without attendance, a revoked link or a hidden enrollment shows nothing",
"staff accounts get nothing from the parent layer".

## Where the card attaches (Phase 68)

- **Page:** `src/app/(admin)/admin/attendance/sessions/[sessionId]/page.tsx` renders `MarkingForm` (draft, teacher)
  or the read-only list. The card is added **inside each row, after the marks**, and is optional: no card data, no
  change to the row.
- **Data:** a separate route, `GET /admin/attendance/sessions/<id>/cards`, called by the browser **after** the
  register is on screen. It uses the same reading rule as `getAttendanceSheet` and returns only students on that
  session's roster, in one batched read. If it fails or is slow, the register is unaffected.
- **Never touched:** `saveAttendanceDraft`, `submitAttendanceSession`, `queueAbsenceAlertsOnSubmit`,
  `sendAbsenceAlerts`, the marks form fields (`mark:<enrollmentId>`, `intent`) and the absence panel.

## Rollback

Every continuity phase is additive and behind a switch (`attendance.card`, …), off by default. Switching it off
returns the register to exactly this contract; reverting the phase's commit and running its down migration removes
it. The checkpoint tag `checkpoint/before-phase-68` marks the last commit before any card code.
