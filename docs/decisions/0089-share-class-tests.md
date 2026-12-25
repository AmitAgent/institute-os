# ADR-0089: Sharing class-test marks with parents without approval

- **Status:** Accepted
- **Date:** 2026-12-25
- **Changes:** ADR-0029 (who may correct a submitted mark) and ADR-0048 (parents see only published results), for class
  tests only

## Context

Parents see a mark only after approval, publication and release of the whole examination. For a small class test this is
slow. Term and final examinations need that check.

## Decision

1. **Switch.** `exams.class_test_share`, off by default, changed by the owner under Features. The server checks it on
   every preview and share.
2. **Class tests only:** `unit_test`, `chapter_test` and `weekly_test` (`CLASS_TEST_CATEGORIES`). The service and the
   database both check. Once a test has a share, its type cannot leave that list (`examinations_shared_type_fixed`).
3. **Who shares.** `exams.enter`, and the subject teacher of that subject in that section or batch today
   (`canTeachGroup` with the subject). Being class teacher, substitute or owner is not enough. No new permission: the
   switch is the control.
4. **When.** The mark sheet must be submitted, so every student is marked or absent and later changes are recorded.
   Refused once the group's results have been released, even if they were later withdrawn.
5. **Sharing is not publishing.** The sheet's state does not change; it still waits for approval by someone else.
6. **Records.** `class_test_shares` has one row per student, subject and version: mark, absence, maximum, grade, who and
   when. Values never change and rows are never deleted; a version only moves from current to superseded or withdrawn.
7. **Preview, then share.** One student or the whole section or batch. A share carries a fingerprint of the previewed
   marks; if one changed, it is refused and a new preview is needed.
8. **Parents** see a share on Results through the child access layer (verified link sharing results, enrollment visible
   to guardians). No rank, total, class size, average or other child. Once the results are released, those replace the
   share; if they are withdrawn, the share does not come back.
9. **Messages** use the `result` and `result_corrected` events, so their templates, consent, opt-out and quiet-hour rules
   apply. They name the student, the test and the subject, never a mark. `class_test_share_messages` has one row per
   guardian, channel and version (unique). An institute without its own WhatsApp account (ADR-0091) sends none: the
   preview says so and counts none, nothing is queued, and parents still see the marks in the portal. An account added
   later does not send messages for marks already shared.
10. **Sharing again** adds only students not shared yet. After a withdrawal is lifted, sharing an unchanged mark shows it
    again but does not message a guardian who was already told.
11. **Corrections.** The teacher may correct a mark they shared until the sheet is approved, with a reason
    (`mark_corrections`). After that the rules of ADR-0029 apply. A correction to a shared mark, by anyone, creates a new
    version in the same transaction, shown as "Corrected mark" with the date, and queues one correction message.
12. **Withdraw.** `exams.publish` in the branch (owner and principal), with a reason, for the whole test or one student.
    Parents stop seeing the mark and unsent messages are cancelled. The teacher cannot share it again until someone with
    `exams.publish` allows it.
13. **Switching off** stops new shares and first messages not sent yet. Marks already shared stay visible, corrections
    still reach parents, and withdrawing still works.
14. **Audit.** `class_test.shared`, `.correction_shared`, `.withdrawn` and `.sharing_allowed` with who, test, subject,
    group and counts. No marks or names (`marks.corrected` already records the values).
15. **Report cards, analysis and early warnings** are unchanged. They never read shares.

## Consequences

- Parents can see a class-test mark that nobody else has checked.
- A shared test reaches a report card only after normal approval and publication. Corrections change the same mark, so
  both agree.
- If the results are later released and sent, parents get that message too.
- Students do not see shares in their own portal yet.
- Class tests are still set up by someone with `exams.manage`.
- Migration 0100 (two tables, guards, row-level security); down path `drizzle/down/0100_class_test_shares.down.sql`.
