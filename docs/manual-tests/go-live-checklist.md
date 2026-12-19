# Go-live manual checks (Phases 16 to 57)

Decision: ADR-0063. Run on **one real Android phone** (the owner's, mobile data, not Wi-Fi) and **one desktop**
browser, with synthetic data only. Tick, date and initial each line; note anything odd under “Findings”.

| #   | Check                                                                                   | Phone | Desktop | Date / by |
| --- | --------------------------------------------------------------------------------------- | ----- | ------- | --------- |
| 1   | Owner signs in, signs out; wrong password is refused; reset email arrives               | [ ]   | [ ]     |           |
| 2   | Invoice for a student; partial payment; receipt PDF opens and shows Hindi names (16–18) | [ ]   | [ ]     |           |
| 3   | Guardian portal: parent signs in and sees only their own child (19)                     | [ ]   | [ ]     |           |
| 4   | Teacher marks attendance for their class only; a correction needs a reason (20)         | [ ]   | [ ]     |           |
| 5   | Notice to one class reaches that class's parents only (21)                              | [ ]   | [ ]     |           |
| 6   | Marks entry → submit → approve → publish by different people (22, 40)                   | [ ]   | [ ]     |           |
| 7   | Homework with a file; parent downloads it (23)                                          | [ ]   | [ ]     |           |
| 8   | Timetable publish refuses a clash; lesson progress by the subject teacher (24)          | [ ]   | [ ]     |           |
| 9   | WhatsApp receipt (mock) appears in message history with status (25, 26)                 | [ ]   | [ ]     |           |
| 10  | Task assigned and completed; an approval decided by another person (27)                 | [ ]   | [ ]     |           |
| 11  | Absent alert prepared and sent (mock) to the right parents (39)                         | [ ]   | [ ]     |           |
| 12  | Report card PDF (41); refund and expense recorded (42); concession approved (43)        | [ ]   | [ ]     |           |
| 13  | Leave request, approval and substitute shown to the class (44, 50)                      | [ ]   | [ ]     |           |
| 14  | Command Centre numbers match the records they link to (45)                              | [ ]   | [ ]     |           |
| 15  | Follow-up, complaint and announcement (46); student portal (47)                         | [ ]   | [ ]     |           |
| 16  | Assistant answers a fee and an attendance question with the asker's own access (48, 52) | [ ]   | [ ]     |           |
| 17  | Online payment (test mode) and its receipt (49); PTM booking (51)                       | [ ]   | [ ]     |           |
| 18  | Maintenance page (57); Features page shows health and switches (58)                     | [ ]   | [ ]     |           |
| 19  | Every page above is usable at 360 px width, readable on slow 3G (Chrome throttling)     | [ ]   | [ ]     |           |
| 20  | Keyboard only (desktop): every form above can be completed                              | —     | [ ]     |           |

## Gate G1 items from STATUS.md

Each open item is either closed here (with the date) or copied to the go-live gate as an accepted risk.

## Findings

(none yet)
