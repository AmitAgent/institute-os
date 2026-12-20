# ADR-0067: Student practice and constructive feedback

- **Status:** Accepted
- **Date:** 2026-12-20
- **Builds on:** ADR-0066 (learning activities, frozen once published), ADR-0055 (student portal), ADR-0024 (guardian
  login), ADR-0063 (feature switches)
- **Vision:** `docs/vision/education-impact.md`, Phase C part 3

## Context

Published activities (Phase 61) were read-only for students. A child should be able to answer the questions, get kind
and accurate feedback, and come back later, on a weak connection, with a parent beside them if young, or on paper with
the teacher typing the answers in. Nothing may rank or compare children, and no AI text may reach a child.

## Decision

1. **Tables (migration 0073).** `student_attempts` (student, enrollment, activity, `source` student / guardian_helped /
   teacher_entered, status in_progress / submitted, one answer slot per question, current question, hints asked for,
   who was signed in, idempotency key, started and submitted times), `attempt_feedback` (attempt, question or whole
   attempt, outcome, text, source reviewed_activity / teacher_written / encouragement_bank, writer) and
   `practice_settings` (retention months per institute).
2. **Which activities.** Published `question_set` and `guided_practice` activities given to a class or batch the child
   is currently in, in the child's own program. `offline_worksheet` is answered on paper and typed in by a teacher (the
   database refuses an on-screen attempt). Explanations, worked examples and visuals have no questions.
3. **Who the child is** always comes from the session: `whoAmI` for a student, `getMyChild` (visible enrollments) for a
   guardian. The practice service looks every attempt up inside that child; a student's id, enrollment id or attempt id
   from the browser is never trusted. Another student's, another child's or another institute's attempt is "not found".
4. **Start, resume, retry.** One open attempt per enrollment and activity (partial unique index): a second tap, a second
   tab, or the same key again returns the same attempt. Every answer, hint and move is its own POST that saves, so a
   dropped connection loses nothing; the page is plain forms with no script and no countdown. A hint is shown only
   when asked for, one question at a time.
5. **Checking is on the server** and uses only the teacher-reviewed content: true/false, choice and fill-in answers
   are compared after normalising case, spaces, Devanagari digits and numbers or fractions (`0.5` = `1/2`). A closed
   question that differs is `not_yet`. A short answer that differs word for word, and every open answer, is
   `teacher_to_review`: a correctly worded answer is never called not right. The expected answer, rubric and feedback
   never reach the browser while practising; the expected answer is shown after hand-in.
6. **Only three sources of words.** On `not_yet` the child sees the feedback the teacher reviewed for that question; the
   database trigger checks it is word for word that text. Encouragement and "your teacher will read this" come from a
   fixed bank in code (`practice-check.ts`, English and Hindi, a test keeps ranks, points, streaks, comparison and
   "wrong" out), picked deterministically so a retry shows the same words. Or a named teacher's own comment, which must
   name something done well or a next step (same rule as reviewed feedback). There is no AI in this phase.
7. **Encouragement is for effort and for improvement against the child's own earlier try** ("you understood more this
   time"). No points, ranks, streaks, leaderboards or comparison with other children anywhere; the teacher list is
   alphabetical and shows each child's own counts only.
8. **Offline path.** A teacher with `practice.enter` for a class they teach (or `syllabus.manage` in the branch) types in
   the answers of the roster, one row per child. Each row becomes one attempt that is answered, checked and handed in
   inside one transaction, so the evidence is the same as on screen (`teacher_entered`, with the teacher's login). A
   blank row is skipped; the same sheet sent twice (a key per page load) adds nothing.
9. **Young students** use the guardian's login at `/parent/children/<id>/practice`; the attempt is `guardian_helped`
   and records that guardian's user. If a student's own attempt is open, the parent resumes it (one open attempt);
   the attempt records who started it.
10. **Retention.** Attempts are kept (the database refuses deletes) except by the retention rule: `practice.configure`
    (owner, principal) sets 1 to 120 months per institute; the cron job erases attempts and feedback older than that
    after hand-in (or last change, if never handed in) and writes an audit row per institute. No rule means keep.
    Erasing with the student's record belongs to the Phase 56 deletion policy, which is not built yet.
11. **Switch.** `education.practice` (needs `education.activities`), off by default. Switching it off hides practice and
    refuses new work; nothing is deleted.
12. **Who.** `practice.enter` (teachers, coordinators, principal, owner), `practice.configure` (owner, principal).
    Students and parents need no new permission: they use `portal.student.access` / `portal.parent.access`.
    Audit rows: attempt started, handed in, answers typed in, teacher comment, retention set and purge. Individual
    answers are not audited row by row (the attempt is the record).

## Release gate (vision §20)

- [x] Intended user completes the workflow in tests: start, answer, hint, resume, hand in, practise again; a parent
      with a child; a teacher typing in a printed worksheet and commenting; retention.
- [x] Allowed and forbidden roles; student A never sees student B's attempts; another child's parent; another subject's
      teacher; another institute; school class versus another class (service and database).
- [x] Retry gives one attempt; feedback is only reviewed text, the bank or a named teacher (service and database).
- [x] Student-facing: no answers before hand-in, no ranks, points or timers; plain forms save on every step.
- [x] No AI in the request path: a test keeps AI providers out of the practice code.
- [ ] Mobile and low-bandwidth checked on a real phone; accessibility checked with a screen reader.
      Template: `docs/manual-tests/phase-62-practice.md`.
- [ ] Go-live gate (ADR-0063) signed before any real student practises.

## Consequences

- Phase 63 (understanding evidence) reads `student_attempts` and `attempt_feedback`; it must stay evidence of what a
  child did and never infer anything about the child.
- Words in the encouragement bank should be read by the owner and teachers before go-live; they are plain text in one
  file and can be changed with a normal change and the same test.
- A student who answers after the activity is archived can still read their finished attempts, but cannot start a new one.
