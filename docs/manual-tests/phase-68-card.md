# Manual run: Phase 68 attendance student card

Run the Phase 67 timed register (`docs/operations/attendance-baseline.md`) again with the card on. A rise of more than
10% in the median blocks the card for that group size.

| Step                                            | Expected                                                                              | Done (date, who) |
| ----------------------------------------------- | ------------------------------------------------------------------------------------- | ---------------- |
| Card off: open a register                       | Exactly as before; no request to `/cards`                                             |                  |
| Owner switches on "Attendance student card"     | Class line (last lesson, homework) appears after the names; "About <name>" under each |                  |
| Phone on slow 3G, 60 students: mark and submit  | Register usable before the cards appear; timing within 10% of the baseline            |                  |
| Block `/cards` in the browser's developer tools | "Student cards could not load. Marking works as usual."; marking and submit work      |                  |
| Detailed switch on                              | The latest teacher note (last 30 days) inside the card                                |                  |
| Keyboard only: Tab to a card, Enter to open     | Opens and closes; screen reader reads the name and the facts                          |                  |
| Another teacher opens the same register address | Not found                                                                             |                  |
