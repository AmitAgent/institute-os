# ADR-0031: Timetable on one slot model, conflict checks and lesson progress

- **Status:** Accepted
- **Date:** 2026-12-12
- **Phase:** 24 (24A.1, 24A.2, 24B)

## Context

Phase 24 asks for a timetable that refuses clashes, for school periods and coaching batches alike, and for lesson
progress against syllabus units. Phase 13A already stores `coaching_batch_slots`: the weekly times a batch is
_advertised_ with (shown on the batch, used for enquiries). The brief wants one slot model without redesigning 13A.
Pilot period lengths are not known.

## Decision

1. **One model: `timetable_slots`.** Each row is one weekly slot of exactly one section or one batch (check), with a
   weekday, start and end, and optional subject, teacher (`staff`), classroom and named period. Composite foreign
   keys tie the section, subject, room and period to the slot's branch and branch-program; a trigger does the same for
   a batch (through its course).
2. **`coaching_batch_slots` stays as it is** (the advertised schedule). It is a _read path_ into the timetable:
   "copy the batch's schedule" creates draft slots from it, without a teacher. Nothing in 13A changes, and nothing
   keeps the two in sync automatically; the timetable is the one that is checked and published.
3. **Periods are data, not code.** `timetable_sessions` holds each branch's named periods ("Period 1", 08:00–08:40),
   set by the institute. A slot may use a period (its times are copied) or free times (coaching). This answers the
   open question about pilot period lengths without guessing them.
4. **Clash = same weekday, overlapping times, and a shared teacher (any branch), classroom or group.** Overlap is
   strict: `a.start < b.end AND b.start < a.end`, so 09:00–09:40 followed by 09:40–10:20 is fine and two slots that
   start together clash. The rule is one pure function (`src/modules/timetable/conflicts.ts`) used for the editor's
   messages, plus the same rule in the database.
5. **States: draft → published → retired.** Drafts are edited and deleted freely; clashes among drafts are only
   warnings. Publishing a class's or batch's drafts is refused while any draft clashes with a published slot or with
   another draft of the group; the message names each clash ("Monday 09:20–10:00 Class 5 A clashes with 09:00–09:40
   Class 5 A: same teacher (Teacher A)."). A published slot is never edited or deleted, only retired; a retired slot
   never changes.
6. **Database guard without `btree_gist`.** An exclusion constraint would need the extension (a dependency decision
   left open). Instead a trigger, on the change to `published`, takes a per-institute advisory transaction lock and
   refuses any overlap with a published slot (`timetable_slots_conflict`). The service takes the same lock, so two
   planners cannot publish clashing groups side by side.
7. **Who.** `timetable.manage` (principal, branch coordinator) plans in their branches. A slot's teacher must hold a
   current teaching assignment for that class or batch, and for the subject unless they are its class teacher.
   `timetable.read` (also teachers) shows a group's _published_ slots to its planners and teachers, and a teacher
   their own week.

8. **Syllabus and lesson progress (24B).** `syllabus_units` are a subject's units in teaching order, written by
   `syllabus.manage` (principal, coordinator) in their branches; a unit with progress is archived, never deleted.
   `lesson_progress` is one row per unit and class or batch (planned, in progress, completed, an optional note, the
   completion date), updated in place, never deleted, every change audited. Only the group's current _subject teacher_
   for that subject records it (`syllabus.progress`); being class teacher is not enough, matching "only for their
   assignments". Units without a record count as planned. A batch follows only its course's subjects. Planners in the
   branch and the group's teachers read it; "x of y units completed" per subject shows who is behind.

## Screens

`/admin/timetable` (my week, the classes and batches I may open, rooms and periods for planners),
`/admin/timetable/{group}` (slots by day, clashes named in words, publish, remove a draft, retire, copy a batch's
advertised schedule), `/admin/timetable/syllabus` (units per subject), `/admin/timetable/{group}/progress`.

## Consequences

- One query answers "is Teacher A free on Monday at 09:30" across branches.
- Holidays, substitutions, teacher availability and parent timetables are outside the phase (brief).
- The advisory lock serialises publishing per institute: acceptable for a few publishes a day.

## Alternatives considered

- Extending `coaching_batch_slots` for schools: rejected, it would change 13A's meaning and screens.
- An exclusion constraint with `btree_gist`: stronger but needs a new extension in every environment; revisit if
  publishing volume ever grows.
