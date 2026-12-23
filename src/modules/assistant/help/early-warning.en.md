# Early warnings

## What it does

Fixed rules look at submitted attendance registers and published marks and raise a flag for a person to review: attendance below the institute's threshold over a window, several absences in a row, or a student's latest exam percentage well below their own previous one or two exams. Each flag shows exactly what the rule saw. Leave is excused and never counts as absence; draft registers and unpublished marks are ignored. A teacher of the student's class (or a reviewer for the branch) records "action taken" or "no action needed" with a note, or dismisses a wrong flag. Nothing happens automatically: no message, no mark, no label. Students and families never see these flags. After a review, a new flag appears only on new evidence.

## Steps

1. The owner switches on "Early-warning indicators" under Features.
2. Optionally adjust the thresholds under Early warnings → Thresholds.
3. Flags appear after the next background run, or press "Scan now".
4. Open a flag, read the evidence, open the student if needed, and record what was done.

## Who can do it

early_warning.review sees and reviews flags: teachers for students in a group they teach today, reviewers (homework.review) for their branches. early_warning.manage (owner, principal) sets thresholds and scans now.

## Related settings

- Attendance registers must be submitted, and marks published, to count.

## Open

- [[early-warning]]
- [[early-warning-settings]]
