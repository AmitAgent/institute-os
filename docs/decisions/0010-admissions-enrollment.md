# ADR-0010: Admissions applications, duplicate review, admission numbers and enrollments

**Status:** Accepted (Phase 11). The open questions below need the institute owner's answer.
**Date:** 2026-12-06

## Context

Phase 10 gave each child one trusted identity. Phase 11 is how a family's request becomes an active place: an application, a check that the
child is not already a student, a chosen branch and program, approval where the institute wants it, and an enrollment. README §7.2 requires
that one student can hold a school and a coaching enrollment **without merging their fee or attendance ledgers**, so enrollment is its own record.

## Decision

1. **An application is not a student.** Table `admission_applications`: the child's name and optional date of birth, the guardian's name and
   phone, an optional enquiry, the chosen branch and branch-program, a status, and the duplicate-review state. A student is created (or an
   existing one chosen) only at activation. One enquiry leads to at most one application (unique). Converting an enquiry copies the details,
   preselects the branch-program if the enquiry named one that is still offered, and does not change the enquiry. Spam cannot be converted.
2. **Duplicate review is a person's decision.** The screen lists students with the same name (case and extra spaces ignored), first those with
   the same date of birth. A **phone number is not used**: families share numbers and ADR-0009 keeps phones out of search. The reviewer records
   "new student" or "same as this existing student". Submitting is refused until one is recorded; nothing merges automatically. Changing the
   child's name or date of birth sends the review back to "not reviewed". A branch-limited person is shown only students they may see, so duplicate
   review belongs with all-branch staff in the pilot (admissions are central).
3. **Status flow:** `in_progress -> pending_approval -> approved -> enrolled`, with `rejected` (from pending, reason required) and `withdrawn` (from
   any open status, reason required). Submitting needs a chosen branch-program and a recorded review. If `tenant_settings.admission_approval_required`
   is **true (the default, fails closed)** the application waits for approval; if false, submitting approves it in the same step. Every transition
   locks the application row, checks the expected status and writes the activity log in the same transaction, so two clicks cannot both win.
4. **Dedicated permissions:** `admissions.approve` (approve, reject) and `enrollments.manage` (activate; withdraw, complete or reopen an enrollment).
   Owner has both; principal approves; admission assistant activates. Existing non-owner roles need them granted by hand (templates only apply to
   roles created later, as in ADR-0009).
5. **Documents are a checklist, not files.** `admission_documents`: five standard types per application, each `pending`, `received`, `verified` (who
   and when recorded) or `waived`. No upload (no object storage yet). The checklist does not block approval; the screen shows what is outstanding.
6. **Admission number.** Issued at the student's **first** activation by an atomic per-institute counter (`INSERT ... ON CONFLICT DO UPDATE ...
RETURNING` inside the activation transaction), stored on `students.admission_number`, unique per institute, **immutable** (trigger). One number
   per person, shared by every enrollment. A failed activation does not use a number up. Format `ADM-00001` is an assumption (see questions).
7. **Enrollment** (`student_enrollments`): one student, one branch-program, a status (`active`, `withdrawn`, `completed`), who activated it and when,
   and the application it came from (unique, so one application gives one enrollment). **There is no unique key on (student, pair)**, so a student can
   hold any number of enrollments, each with its own id for later ledgers. Composite foreign keys keep it in one institute, and
   `(tenant, branch_program, branch)` proves the stored branch is the pair's branch. A trigger stops an enrollment being moved to another student or
   pair; only its status changes. Status changes need a reason (3-200 characters) and are recorded in `enrollment_history`, which is append-only.
   Allowed moves: active to withdrawn or completed; withdrawn or completed back to active.
8. **Unmapped or archived branch-programs are refused.** Selecting, submitting, approving and activating each re-check, under a lock, that the pair
   exists in this institute, is not archived, its branch and program are not archived, and it is in the person's branches. All failures give one answer.
9. **Branch scope.** Applications follow the enquiry rule: a limited person sees their branches' applications; one with no branch is all-branch only.
   A limited person must name one of their branches to start an application. **Students are now visible to a limited person through an enrollment in
   one of their branches** (list, detail, enrollments list); a student with no enrollment, or enrolled only elsewhere, stays hidden. Creating or
   editing a student record and guardian screens stay all-branch only.
10. **Audit.** Ids, statuses, changed-field names and the staff-written reason only: never a name, phone number or date of birth (tested).
11. **Out of scope, on purpose:** fee accounts (Phase 15), class/section/batch placement (Phases 12-13), file upload, automatic merging, creating
    guardians from an application (staff link them on the student page), editing the approval setting from a screen (set it in the database for now).

## Open questions for the institute owner

- Admission number format, and whether it should restart each academic year (assumed `ADM-` and five digits, never restarting).
- Which documents are really required, and should a missing one block approval or activation (today it does not).
- Who may approve: owner and principal by template. Who may activate: owner and admission assistant.
- Should the same person be allowed to submit, approve and activate (today nothing prevents it for the owner)?
- A student re-enrolling in the same branch-program next year: until academic years exist (Phase 12) nothing stops a second _active_ enrollment in
  the same pair. Staff should mark the old one completed first.

## Consequences

- Safe to build class/section placement (Phases 12-13) and fee accounts (Phase 15) on `student_enrollments.id`.
- A second admission for the same child is one extra application that links the existing student, not a duplicate person.
- Roles that already exist in the pilot institute need `admissions.approve` / `enrollments.manage` granted by hand.
