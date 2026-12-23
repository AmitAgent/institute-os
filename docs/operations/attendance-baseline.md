# Attendance timing baseline (Phase 67, for Phase 73)

Taken **before** the attendance card (Phase 68) is switched on anywhere, so the card can be shown not to slow teachers
down. Two sources; record both.

## 1. From real use

Run on the server: `npm run attendance:timing -- --tenant <slug> --days 60`. It gives, by number of students, the
median and 90th-percentile time from opening a register to submitting it, and how many were left open longer than 30
minutes (not counted in the times). Paste the output here with the date.

| Date | Institute | Students | Registers | Median (s) | 90% under (s) | Left open |
| ---- | --------- | -------- | --------- | ---------- | ------------- | --------- |
|      |           |          |           |            |               |           |

## 2. Timed manual run

A teacher takes a practice register (synthetic students) while someone times from the register appearing to the
confirmation after Submit. Three runs each; record the middle one.

| Date | Device (phone model / desktop) | Network | Students | Seconds (middle of 3) | Who |
| ---- | ------------------------------ | ------- | -------- | --------------------- | --- |
|      | Phone                          | 4G      | 30       |                       |     |
|      | Phone                          | 4G      | 60       |                       |     |
|      | Desktop                        | Wi-Fi   | 30       |                       |     |
|      | Desktop                        | Wi-Fi   | 60       |                       |     |

Phase 68's exit compares the same runs with the card on (`compact`, then `detailed`); a rise of more than 10% in the
median is "meaningful" and blocks the card for that group size until fixed.
