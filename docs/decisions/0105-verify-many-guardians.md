# ADR-0105: Verifying many guardians at once

- Status: accepted (owner's request, 2026-12-28)
- Phase: 109

## Context

An import (ADR-0104) can bring in hundreds of guardians, all unverified. Until now staff had to open each student's page to
verify them, and until then no parent gets messages or a login.

## Decision

1. **One page, `/admin/guardians/verify`:** every link that was never verified, with student, class or batch, guardian and
   day added. Filters by class or batch and by the day added (an import is a day), and a search by name or phone.
2. **The same act as on the student's page.** Same permission (`guardians.verify` in all branches: owner and principal), the
   same question "How did you check?", and the same `student_guardian.verified` entry for EACH link, with who and when.
   `together` in the entry says how many were ticked.
3. **At most one page (50) at a time, and a confirmation with the count.** Staff should have looked at the names they confirm.
4. **Revoked links are not here.** Verifying one gives access back; that stays a decision on the student's page.
5. **Nothing else happens.** No message, no login. What a guardian may see and the consent to messages stay as they were.
   For imported guardians both start empty; the owner sets them for many at once in a separate step (ADR-0107).
6. **The search is not in the page address,** so a parent's phone does not stay in the history of an office computer.
7. A link that somebody else changed in the meantime is left alone, and the page says so.
