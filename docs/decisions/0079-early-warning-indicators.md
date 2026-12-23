# ADR-0079: Early-warning indicators for attendance and marks

- **Status:** Accepted
- **Date:** 2026-12-23
- **Builds on:** ADR-0016 (teacher scope), ADR-0029 (examinations), ADR-0072 (attendance contract), ADR-0074 (learning
  history scope)

## Context

The roadmap kept "early-warning indicators for attendance or marks, with visible evidence and human review" for later.
Learning evidence already has teacher insights (Phase 63). This phase covers attendance and marks only.

## Decision

1. **Rules, not a model (migration 0083).** Three fixed rules in `early-warning-rules.ts`, unit-tested:
   `attendance_low` (attended share of counted registers over a window below a threshold, after a minimum number of
   registers), `consecutive_absences` (the most recent registers are all absences), `marks_drop` (the latest published
   examination percentage is a set number of percentage points below the mean of the student's own previous one or
   two). "Leave" is excused: neither attended nor absent, and it does not break a run. Late counts as attended.
2. **Reliable inputs only.** Submitted registers (`attendance_sessions.status = 'submitted'`) and published mark
   sheets. Absent papers are left out of a percentage. No class averages, ranks or comparisons with other children.
3. **Thresholds** in `early_warning_settings` (owner or principal, `early_warning.manage`), defaults: 30 days, below
   75 %, at least 8 counted registers, 3 absences in a row, a 15-point drop.
4. **Flags with evidence.** `early_warning_flags` stores the evidence the rule saw (dates and counts, or exams and
   percentages). One open flag per enrollment and kind (unique index). A flag and its evidence never change and are
   never deleted (trigger); it is reviewed once: `action_taken` or `no_action` with a note, or `dismissed`. After a
   review the same kind is raised again only when the evidence is newer than the review day (a new absence, a new
   exam).
5. **Who.** `early_warning.review` (owner, principal, coordinator, teacher): with `homework.review`, flags in their
   branches; otherwise flags of students in a group they teach today (Phase 14 teacher scope). Lists and opened flags
   are audited.
6. **Nothing automatic, nothing to families.** No message, mark, task or label follows a flag. No student or parent
   page or portal module refers to early-warning code (unit test).
7. **When.** The cron job scans every institute with the switch on; `early_warning.manage` can "Scan now". Switch
   `students.early_warning`, off by default. The threshold column is `marks_drop_percent`, so the Phase 72 schema
   check (no "points" columns) still holds.

## Release gate

- [x] Rules: leave excused, minimum registers, own-history comparison, re-raise only on new evidence (unit).
- [x] Draft registers and unpublished marks ignored; scope (another class's teacher, a teacher with no classes, the
      accountant, the other branch's coordinator, another institute); no duplicate open flag; review is final
      (`tests/integration/phase74.test.ts`).
- [ ] Thresholds tuned with the institute on real data; false alarms reviewed.

## Rollback

`drizzle/down/0083_early_warning.down.sql`.
