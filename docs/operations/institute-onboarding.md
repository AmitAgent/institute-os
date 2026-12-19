# Institute onboarding

Decision: ADR-0063. The steps to bring an institute onto Institute OS. Nothing with real student data happens before
step 6.

1. **Agreement:** the owner reads and signs `data-ownership.md` and the maintenance charge terms (ADR-0062).
2. **Server and database:** domain, HTTPS, database role, backups and their first restore drill
   (`backup-and-restore.md`), monitoring (`monitoring.md`).
3. **Owner account:** `npm run create-owner`; the owner signs in and changes the password.
4. **Structure:** branches, programs, classes and sections, courses and batches, subjects, staff and their
   assignments (synthetic names while practising).
5. **Manual checks:** run `docs/manual-tests/go-live-checklist.md` on the owner's phone and a desktop.
6. **Go-live gate:** owner and provider sign the gate in `docs/implementation/STATUS.md`. Only then real students.
7. **Baseline:** take the measurements in `baseline-measurements.md` before switching on any education feature.
8. **Features:** switch on one feature at a time under Features, starting with one class or batch and its teacher.
9. **Review after two weeks:** what worked, what did not, what to switch on next.
