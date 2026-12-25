# Institute onboarding

Decision: ADR-0063. The steps to bring an institute onto Institute OS. Nothing with real student data happens before
step 6.

1. **Agreement:** the owner reads and signs `data-ownership.md` and the maintenance charge terms (ADR-0062).
2. **Server and database:** `DATABASE_MODE=per_institute` (ADR-0086, ADR-0090) before the first institute is made; domain, HTTPS, database role, backups and their first restore drill
   (`backup-and-restore.md`), monitoring (`monitoring.md`).
3. **Institute and owner (Phase 66, ADR-0071):** `npm run institute:presets` (once per release, loads
   `config/institute-presets/`), then `npm run institute:create -- --slug … --name "…" --preset … --owner-email …
--owner-name "…" [--domain …]`. This makes the institute, its owner, one branch, the academic year, classes,
   sections and subjects of the board, and the preset's switches. No code changes. Use `npm run create-owner` only to
   add another owner later. The owner signs in and changes the password.
   Or use the form on the super admin site (`super-admin.md`), which does the same and records the free first month.
   Then, for each institute: name, colours and logo on the super admin site (`super-admin.md`), and its own WhatsApp,
   AI and payment accounts if it uses them (`npm run service-accounts`, ADR-0091).
4. **Structure:** the owner follows Getting started (`/admin/onboarding`): checks the classes, sections and subjects,
   adds branches, courses and batches, staff and their assignments (synthetic names while practising).
5. **Manual checks:** run `docs/manual-tests/go-live-checklist.md` on the owner's phone and a desktop.
6. **Go-live gate:** owner and provider sign the gate in `docs/implementation/STATUS.md`. Only then real students.
7. **Baseline:** take the measurements in `baseline-measurements.md` before switching on any education feature.
8. **Features:** switch on one feature at a time under Features, starting with one class or batch and its teacher.
9. **Review after two weeks:** what worked, what did not, what to switch on next.

For a second or later institute, follow `second-institute-pilot.md` as well.
