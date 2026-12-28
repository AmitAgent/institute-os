# ADR-0009: Student identity, guardian identity and verified links

**Status:** Accepted (Phase 10). Open questions below need the institute owner's answer.
**Date:** 2026-12-05

## Context

A parent must only ever see their own child's records (README §14.2, §31.4). The old habit of treating a shared phone number as "the family"
fails that: two guardians can share a number, one guardian can have children in two programs, and a number changes hands. Phase 10 gives each
child one trusted identity and records which guardians may act for them, so later phases (11 admissions, 19 parent portal) have something
safe to build on.

## Decision

1. **A student is a person record.** Table `students`: institute, full name, optional date of birth. Nothing about program, branch, class,
   fees or attendance (enrollments arrive in Phase 11). No admission number. Two students may share a name and date of birth; neither is an
   identity key.
2. **A guardian is a person record, not a login.** Table `guardians`: institute, full name, phone. The phone is not unique, is never a key and
   is **not searchable**: staff find a guardian by name. Linking a guardian to a user account arrives with the parent portal (Phase 19).
3. **A link says who may act for whom.** Table `student_guardians`, unique on (institute, student, guardian), composite foreign keys so a
   link can never join two institutes' records (tested, including through raw SQL). Fields: relationship (mother, father, grandparent, other
   relative, legal guardian), verification status / method / who / when, access status / who / when, main-contact flag, may-receive-messages
   flag (starts off, never assumed), and permitted areas (attendance, fees, results, homework, notices).
4. **One rule decides access:** a link grants parent access only when it is **verified and not revoked** (`linkGrantsAccess`,
   `listStudentsGuardianMayAccess`, `guardianMayAccess` in `src/modules/students/access.ts`). Phase 19 must call these, never look at a phone.
   Tests prove a shared number, an unverified link and a revoked link grant nothing.
5. **Three steps, three permissions.**
   - `guardians.manage` links and edits (an unverified claim, grants nothing).
   - `guardians.verify` verifies or revokes. Revoking needs a reason (3-200 characters), kept in the activity log.
   - `guardians.read` sees guardian details. A teacher has `students.read` only, so sees a child's name but not guardian phone numbers.
     Verifying again after a revoke restores access and says so on screen. Changing the **relationship** of a verified link sends it back to
     unverified, because what was checked is no longer what is recorded. Changing contact preferences or permitted areas does not.
6. **The database refuses half-states.** Checks make a verified link always record method, person and time (and an unverified one none), and a
   revoked link always record person and time. A trigger stops a link being moved to another student, guardian or institute.
7. **Branch scope.** A student has no branch until Phase 11 gives them an enrollment, so there is nothing to scope by. Until then only people who
   work across **all branches** see or change students and guardians. A branch-limited person sees nothing and cannot create (fail closed),
   like an enquiry that names no branch. Phase 11 widens this to "students enrolled in my branches".
8. **Audit.** Every create, edit, link, verify and revoke writes to the activity log in the same transaction: actor, ids, the **names** of fields
   that changed, and for verify/revoke the old and new status. Never a name, phone number or date of birth (tested). The revoke reason is staff
   text and the form warns not to put personal details in it.
9. **Logging.** Unexpected errors from these screens are logged as the error's kind and PostgreSQL code only, because the database layer's
   errors carry the SQL parameters (a child's name, a phone).
10. **Out of scope, on purpose:** enrollment, admission number, duplicate review, merging records, parent login, document upload, archive/delete.
    There is no delete; archiving arrives with enrollment history (Phase 11).

## Role changes

New permissions `guardians.read`, `guardians.manage`, `guardians.verify` (module `guardians`). Templates: **owner** all; **principal** read + verify;
**admission assistant** read + manage and now also `students.manage`. Role templates only apply to roles created later; `ensureRoleTemplates`
adds new permissions to an existing **owner** role only. An institute whose other roles already exist must grant these in its own roles.

## Open questions for the institute owner

- Which student fields are really needed (name and optional date of birth assumed)? Is date of birth required?
- What counts as verification: in person, a document seen, or something else? (Method is recorded; the document itself is not stored.)
- Should the person who linked a guardian be allowed to verify the same link (today the owner can do both; the assistant cannot verify)?
- Relationship list and permitted areas: are these the right ones?

## Consequences

- Safe to build the parent portal on: access is a verified relationship, never a phone number.
- Staff must verify before a parent can see anything, which is deliberate friction.
- A person with a limited branch scope cannot use these screens until Phase 11.

## Addendum (guardian duplicates and the last guardian)

- A phone number is still not unique: two different people may share one. But the SAME name with the SAME phone number (compared by the last 10 digits, ignoring case, spaces and a country code) is one person typed twice, so creating it again is refused and staff are told to link the existing guardian instead.
- A student must keep at least one guardian whose link is verified and not revoked. Revoking the last such link is refused until another guardian has access. Withdrawing consent to receive messages is a guardian's choice and is never blocked; the student page shows a warning when nobody with access can receive messages.

## Addendum (finding a student by phone, Phase 108)

- The Students page shows each student's class or batch, admission number and one guardian to call, and its search also matches the admission number and a guardian's phone (from 4 digits). A phone still never links, merges or grants anything: it only finds a row in a list staff can already read.
- Guardian names and phones there need `guardians.read` in all branches, as on the student's own page. For anyone else the column is missing and the phone is not searched, so a search cannot show whose number it is. The Guardians page still searches by name only.

## Addendum (numbers stay out of the address, Phase 111)

- A student search with a digit in it can be a parent's phone or an admission number. It is never put in a page address, where it would stay in the browser history of a shared office computer and in server logs. The top bar and the Students page keep it in the memory of the open tab, ask for the results with a POST, and show `?by=number` in the address. Back returns to the results; a reload or signing out forgets the number. The boxes also ask the browser not to remember what was typed.
- A name is searched as before, in the address. An old address with a number in it is not used: it opens the full list.
