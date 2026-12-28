# Pause notes, 28 December 2026

Where the project stands, and how to pick it up again. Details are in `STATUS.md`; the decisions are in `docs/decisions/`.

## Done

- `main` holds everything up to Phase 116: admissions, students, attendance, timetable, exams,
  homework, fees with monthly and automatic bills, expenses and cashbook, staff, leave and salary, messages, parent and student
  portals, the learning features, CarryON, the super admin site and the public website.
- No institute uses it yet. Everything has run only on this Mac, with made-up data.

- Salary is the newest part (ADR-0109, `docs/development/salary.md`): setup and permissions (#129), monthly run and advances
  (#130), salary slip (#131).

## Open

No pull request is open. What has never been tried for real is the last point below.

## Known issues

- **Fee accounts on the local database:** active students without a fee account cannot be billed. Sign in as owner, open
  Fees > Monthly bills, and press "Repair … fee accounts" if it is shown. It opens the missing accounts and makes no bill.
- **The local database is behind the code** after a pull until `npm run db:migrate` has run (staff types and
  salary are migrations 0109 to 0111).
- **Salaries typed into Expenses by hand** count twice once they are also paid on the Salary page.
- **Not tried for real yet:** a server, email through Resend, WhatsApp, an online payment, the import with a real school's
  list, installing the app on real phones, a real YouTube upload.

## The next five steps

1. **Buy the server** and set it up: `docs/operations/server-setup.md`, parts 1 to 7. It names the plan (Hostinger KVM 2, Ubuntu
   24.04, India), the domain, and the two storage accounts, one of them only for backups.
2. **Resend:** make the account, verify the sending domain, set `AUTH_EMAIL_DRIVER="resend"`, `AUTH_EMAIL_FROM` and
   `RESEND_API_KEY` on the server, and try a password reset ("Password reset email" in the same guide).
3. **WhatsApp, on the institute's own Meta account:** the institute makes the business account, number and message templates.
   On the server set `WHATSAPP_DRIVER="cloud"` and `INSTITUTE_SECRETS_KEY`, then save that institute's keys with
   `npm run service-accounts -- --tenant <slug> --set whatsapp`. The full list is under "Going live" in
   `docs/development/notifications.md`.
4. **Go live with the first institute:** `docs/operations/institute-onboarding.md` and
   `docs/manual-tests/go-live-checklist.md`, with backups and one restore drill. No real student before the gate in `STATUS.md`
   is signed.
5. **After two weeks of use**, review with the institute what worked and switch on the next feature, one at a time.

## Start local development

Needs Node 22 and Docker Desktop, in the project folder:

```bash
git switch main && git pull --ff-only
docker compose up -d db
npm ci
npm run db:migrate
npm run dev            # http://localhost:3000
```

Stop it with Ctrl+C. `docker compose stop db` stops the database and keeps its data. **Never** run `npm run db:reset` on data
you want to keep.

## Start the demo

Made-up people only, in its own database (`docs/development/demo.md`). The public link needs this Mac on and online.

```bash
scripts/demo/live.sh status    # the link, and when it closes
scripts/demo/live.sh stop      # needed before a new start
scripts/demo/live.sh start     # updates the demo to this folder's code, then prints a new link and the password
scripts/demo/start.sh          # or only on this Mac: http://localhost:3100
```

- `live.sh start` copies this folder as it is: be on an up-to-date, clean `main` first.
- The demo is stopped since 28 December 2026 and has the code of #127. The next `live.sh start` brings it up to date.
- `scripts/demo/build.sh` deletes the demo's data and makes it again. It is not needed for a normal start.
