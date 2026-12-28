# ADR-0104: Importing the student list from Excel or CSV

- **Status:** Proposed (waits for the owner's review)
- **Date:** 2026-12-28
- **Phase:** 104
- **Builds on:** ADR-0009 (students and guardians), ADR-0010 (admission numbers), ADR-0012 (classes), ADR-0013 (batches),
  ADR-0017 (fee accounts)

## Context

A new institute has its students in an Excel sheet. Typing hundreds of them in, each with a guardian, an enrollment and a
class, takes days and makes mistakes.

## Decision

1. **One file, one row per student:** name, date of birth, gender, class and section or batch, guardian's name, relation and
   phone; admission number and email are optional. At most 2,000 rows and 5 MB. A list to fill in can be downloaded, with
   the institute's own class names on a second sheet. Other headings that schools use, and Hindi ones, are understood.
2. **Check first, then import.** The check shows every wrong row with its row number in the file and saves nothing. The
   browser keeps the file and sends it again for the import; the server compares its fingerprint and checks everything
   again. So no file with children's data is stored between the two steps.
3. **All or nothing.** While one row is wrong, nothing can be imported. Everything is written in one transaction. Half an
   import would leave people guessing which children are in.
4. **The same result as by hand:** student, guardian, link, active enrollment, fee account without charges, class or batch,
   admission number, and the same activity-log rows, plus one `students.imported` with the counts and the file's
   fingerprint. No names or numbers in the log.
5. **Guardians start unverified.** A list is a claim, not proof (ADR-0009). Until staff verify a link it gives no parent
   portal and no messages.
6. **Who:** people who may do all of this by hand, in every branch: `students.manage`, `students.read`,
   `guardians.manage`, `enrollments.manage`, `academics.read`. That is the owner and the admission assistant today. No new
   permission.
7. **The same child** is the same name with the same date of birth, or the same name with the same guardian's phone when no
   date is recorded. **The same guardian** is the same name and phone, as everywhere, so brothers and sisters share one.
   A guardian already in the list is linked and not changed.
8. **The class** is looked up in the academic year of today. A name that fits two branches is refused with both names.
9. **Admission numbers from the file are kept.** If one looks like our own (`ADM-00500`), our series goes on after it.
10. **Two new optional fields:** the student's gender and the guardian's email (migration 0106). ADR-0009 kept only a name and
    a date of birth; the owner asked for these two. The email only fills in the parent-portal invitation; it gives no access.
11. **Our own small reader** for .xlsx (`spreadsheet.ts`) and no new package: only cell values are needed, and the packages
    looked at are old or very new with many dependencies. It limits the unpacked size, runs no formulas and follows no links.

## Not in this decision

Changing existing students from a file, importing fees or marks, and undoing an import.

## Consequences

- A child who is in a class and also in a batch is imported once and enrolled in the other by hand.
- After an import someone has to verify the guardians: many at once since Phase 109 (ADR-0105).
