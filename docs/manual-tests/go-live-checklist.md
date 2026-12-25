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

## Server data safety (Phases 53, 54 and 78, on the real server)

Runbooks: `docs/operations/backup-and-restore.md` and `docs/operations/database-security.md`.

| #   | Check                                                                                                                       | Done | Date / by |
| --- | --------------------------------------------------------------------------------------------------------------------------- | ---- | --------- |
| S1  | Backup key pair made on the owner's laptop; private key in the password manager and on paper                                | [ ]  |           |
| S2  | Off-site bucket in a separate account with two-factor login; rclone remote `backup`; immutable uploads                      | [ ]  |           |
| S3  | `npm run db:roles` run; app uses `app_rw`, deploy uses `migrator`, backups use `backup_reader`                              | [ ]  |           |
| S4  | `scripts/backup-preflight.sh` all PASS; nightly cron at 02:30 with failure mail                                             | [ ]  |           |
| S5  | `npm run ops:check` on the server shows no `db_role_too_powerful`, `backup_missing` or `backup_stale`                       | [ ]  |           |
| S6  | First restore drill on the owner's laptop from the off-site copy; date written in the runbook                               | [ ]  |           |
| S7  | Port 5432 closed from outside (`nc -zv <server> 5432` fails); `sslmode=verify-full` if the database is remote               | [ ]  |           |
| S8  | Two-factor login on hosting, database, backup storage, domain registrar, GitHub and owner email                             | [ ]  |           |
| S9  | Secrets only in the host's environment; rotation table read by the owner                                                    | [ ]  |           |
| S10 | `DATABASE_MODE=per_institute` and `INSTITUTE_DB_PASSWORD_KEY` set **before** the first `institute:create`                   | [ ]  |           |
| S11 | `backup-files.sh` run; `FILES_SAMPLE=0 files-restore-check.sh` passes; crypt passwords in the password manager and on paper | [ ]  |           |
| S12 | pgBackRest `check` passes; first full backup made; `ops:check` shows no `wal_archive_*`                                     | [ ]  |           |
| S13 | A copy restored to a chosen minute with pgBackRest; its row counts are right                                                | [ ]  |           |
| S14 | Two sample institutes: one restored with `institute:restore --swap`, the other unchanged                                    | [ ]  |           |
| S15 | A backup made to fail on purpose; the alert mail reached the provider and the owner                                         | [ ]  |           |

## Gate G1 items from STATUS.md

Each open item is either closed here (with the date) or copied to the go-live gate as an accepted risk.

## Findings

(none yet)
