# ADR-0070: Impact validation pilot

- **Status:** Accepted
- **Date:** 2026-12-23
- **Builds on:** ADR-0063 (go-live gate and the baseline measurements), ADR-0068 (understanding evidence), ADR-0069
  (interventions), ADR-0064 (lesson records), ADR-0056 (assistant usage and cost)
- **Vision:** `docs/vision/education-impact.md`, Phase E

## Context

Phases 59–64 add education features on the promise that they help. Phase 65 checks that promise in the open: the
institute and the project team must be able to say what improved, what did not and what remains uncertain, from
numbers the system recorded, without cherry-picking classes or measures after seeing results.

## Decision

1. **Tables (migration 0076).** `impact_evaluations` (title, question, design before_after / comparison, cohort
   `{groups, comparison}` of timetable group keys, measures, baseline and follow-up windows, status draft / running /
   reported), `impact_evaluation_changes` (old cohort and measures with the reason, written by the database),
   `impact_measurements` (measure, phase, arm pilot / comparison, value or the reason there is none, sample size,
   source, superseded at), `impact_feedback_forms` (audience teacher / student, phase, open / closed),
   `impact_feedback_responses` (anonymous: a one-way respondent hash, the group, scale answers, a teacher comment),
   `impact_reports` (the copied numbers and the four parts) and `improvement_plan_items` (title, owner membership, due
   date, open / done / dropped).
2. **Fixed before the start.** A draft can be edited freely. Starting fixes the design and windows for good (trigger).
   After the start the cohort and measures change only with a reason in the same update; the trigger copies the old
   cohort and measures into `impact_evaluation_changes` and clears the reason, so each change needs its own. The
   report shows how many changes were made. A reported evaluation never changes.
3. **Recorded data only.** Eight fixed measures. Computed from the institute's records over the cohort's enrollments
   (anyone ever placed in a cohort class or batch) and the window: explanation and application checks understood (%),
   retention checks understood (%), lesson records per week, parent requests per week (family desk), and the teacher
   form's first question. Entered from a named dated record (`entered: <record>`, at least five characters): minutes to
   record a lesson, office hours on reports per week, exam average — these come from the Phase 58 baseline sheet and
   its follow-up. A computed measure cannot be typed in. Fewer than 5 pieces of data records "too few", never a number.
   Measurements are never changed or deleted; a newer number supersedes the shown one and the older stays (trigger).
4. **Anonymous feedback, small groups hidden.** Three fixed 1–5 questions per audience. A teacher answers if they
   teach one of the cohort classes (`impact.respond`), grouped by branch; a student answers from the portal if they
   are in one, grouped by class or batch; no comment box for students. Only `sha256(form, membership)` is kept, so
   nobody answers twice and nobody can be traced. A group with fewer than 5 answers shows nothing (not its means, not
   its comments); the overall result is shown only when the shown groups reach 5. Comments are sorted, not listed in
   order of arrival.
5. **Reliability and workload review** for the follow-up window: messages queued and failed, AI cost (education and
   assistant) per active student per 30 days, questions the assistant could not answer; uptime and support requests are
   typed in from the hosting provider and the support log when the report is written.
6. **The honest report.** "What did not improve" and "known limits of the comparison" are required (service and a
   CHECK on the table); "what improved" may be empty ("nothing is claimed"). The numbers are a copy taken when the
   report is made (trigger keeps them), so the report uses only recorded numbers. A draft's words can change; making it
   final closes the evaluation. The PDF (`/admin/impact/reports/<id>/pdf`) is built on demand and every export is
   audited.
7. **Improvement plan.** From a final report: start the plan from the lines of "what did not improve" (owner and 30
   days, to reassign), add lines with an owner (any active staff membership) and a date, close each as done or dropped
   with a note. Overdue lines are marked.
8. **Who.** `impact.manage` is the owner's only (role templates give it to nobody else); `impact.respond` to principal,
   coordinator and teacher. Switch `education.impact` (needs `education.insights`), off by default. Audit rows for
   every write; the answer's audit row names the form, never the person.

## Release gate (vision §20)

- [x] Report uses only recorded numbers (tested against the measurements); cannot be saved without "what did not
      improve" (service and database).
- [x] Small groups suppressed (unit and integration); the stored answer holds no membership or user id.
- [x] Cohort and measures change after the start only with a reason; windows never; measurements superseded, never
      changed (service and database).
- [x] Export audited; owner only; another institute sees nothing.
- [ ] A real pilot: baseline taken before rollout (ADR-0063), one term, report read with the institute
      (`docs/manual-tests/phase-65-impact.md`).

## Consequences

- Phases 66 onward extend the same evaluation for their own questions (the roadmap already points Phase 73 here).
- "Lesson record minutes" stays an entered measure until the lesson form records its own timing.
