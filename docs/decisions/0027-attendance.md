# ADR-0027: Attendance sessions, marks and corrections

**Status:** Accepted (Phase 20: 20A.1, 20A.2, 20B). Builds on ADR-0012 (placements), ADR-0014 (batch assignments) and
ADR-0016 (teacher scope, `canTeachGroup`).
**Date:** 2026-12-11

## Context

Teachers must mark attendance for their own classes and batches, and every change must be traceable (README §9.1-9.4,
§33.6). School and coaching attendance must stay apart, a submitted register must not be silently rewritten, and the
owner needs to see what was submitted. Two questions were open in the brief: how sessions are labelled, and who may
correct a submitted mark.

## Decision

1. **Three tables (migration 0026).**
   - `attendance_sessions`: ONE group (a school section, which fixes class and year, or a coaching batch), one date,
     one label. Unique per group, date and label (two partial unique indexes), so two teachers opening the same
     sitting get the same session. Status `draft` or `submitted`.
   - `attendance_records`: one mark per session and enrollment: `present`, `absent`, `late` or `leave`. Per
     ENROLLMENT, and the composite keys make the database prove the enrollment sits in the session's branch-program
     pair, so a coaching enrollment can never be marked in a school session or the reverse.
   - `attendance_corrections`: before, after, reason (3 to 300 characters), who and when. Insert only.
2. **The database freezes submitted attendance.** Triggers refuse: any delete of the three tables; any change to a
   submitted session; any change of a session's group, date or label; a new mark in a submitted session; and any
   change to a submitted mark unless the same update sets `correction_id` to a NEW correction row whose before and
   after match the change. A correction can only be inserted for the current mark of a submitted session. The mark
   trigger takes a share lock on the session, so a submit and a draft save cannot cross.
3. **Session labels (safe default).** Free text, trimmed, inner spaces collapsed, 1 to 40 characters, default `Day`.
   A school with periods uses "Period 1"; a coaching batch usually keeps `Day`. Fixed lists can come with the
   timetable (Phase 24).
4. **Who marks.** `attendance.manage` AND `canTeachGroup(group, sessionDate)`: the person teaches the group on that
   day (class teacher or any subject teacher, for a section; subject teacher, for a batch). Nobody else marks, the
   owner included. Future dates are refused; past dates are allowed while an assignment covered them.
5. **Roster.** Active enrollments with an open placement in the section, or an open assignment to the batch, plus
   anyone already marked in the session. Submit needs every roster student marked. The roster is today's roster even
   for a past date (no placement-by-date history lookup yet); recorded as a known limit.
6. **Who reads.** A teacher reads the sessions of groups they teach. A new key `attendance.review` reads all submitted
   attendance in the person's branches (the owner view): owner, principal and branch coordinator templates.
   `attendance.read` only opens the Attendance section, because teachers hold it and must not see every class.
7. **Who corrects (the open question; default from the checkpoint plan: the owner).** A new key `attendance.correct`,
   in the owner template only. A correction needs a submitted session, a different status and a reason, and the
   session's branch. It writes the correction row, updates the mark through the trigger, and an
   `attendance.corrected` audit row, in one transaction. Drafts are simply re-marked.
8. **Audit.** `attendance.submitted` (counts) and `attendance.corrected` (before, after, reason). Draft saves are not
   audited: the record keeps who marked last and when.

## Consequences

- Role templates are add-only for existing institutes (ADR-0005): `attendance.review` reaches existing principals and
  coordinators only by hand (`npm run access`). The owner gets both new keys automatically.
- Parents read submitted marks only (Phase 21), through the child access layer.
- Rollback: `drizzle/down/0026_attendance.down.sql` drops all attendance data (export first).
