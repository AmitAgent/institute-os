# Pause notes, 28 December 2026

Where the project stands, and how to pick it up again. Details are in `STATUS.md`; the decisions are in `docs/decisions/`.

## Done

- `main` holds everything up to Phase 113 and the staff types (#128): admissions, students, attendance, timetable, exams,
  homework, fees with monthly and automatic bills, expenses and cashbook, staff and leave, messages, parent and student
  portals, the learning features, CarryON, the super admin site and the public website.
- No institute uses it yet. Everything has run only on this Mac, with made-up data.

## Open: the three salary PRs (ADR-0109)

All three are finished and tested by hand on 28 December, except the small leaver change that was made in #130 afterwards.

| PR   | What                                          | Branch               |
| ---- | --------------------------------------------- | -------------------- |
| #129 | 1/3: setup and permissions, migration 0110    | `phase/salary-setup` |
| #130 | 2/3: monthly run and advances, migration 0111 | `phase/salary-run`   |
| #131 | 3/3: salary slip                              | `phase/salary-slip`  |

Merge them **in this order**, with squash, each only with green CI. Every PR contains the ones before it, so after a squash
merge the next branch must be rebased, or it shows conflicts:

```bash
git fetch origin
# after #129 is merged:
git switch phase/salary-run
git rebase --onto origin/main origin/phase/salary-setup
git push --force-with-lease          # wait for CI, merge #130
# after #130 is merged:
git fetch origin && git switch phase/salary-slip
git rebase --onto origin/main 609d7bd   # 609d7bd is the last commit of #130 before that rebase
git push --force-with-lease          # wait for CI, merge #131
```

Do not delete `phase/salary-setup` on GitHub before the first rebase.

## Known issues

- **Fee accounts on the local database:** active students without a fee account cannot be billed. Sign in as owner, open
  Fees > Monthly bills, and press "Repair … fee accounts" if it is shown. It opens the missing accounts and makes no bill.
- **A test that sometimes fails by chance:** `phase49.test.ts` looks for "777" anywhere in a report, and a random id can
  contain it (it failed once on #129). Run the check again. To fix it, look for the exact payment instead.
- **The local database is behind the code** after a pull until `npm run db:migrate` has run (staff types is migration 0109).
- **Salaries typed into Expenses by hand** count twice once they are also paid on the Salary page.
- **Not tried for real yet:** a server, email through Resend, WhatsApp, an online payment, the import with a real school's
  list, installing the app on real phones, a real YouTube upload.

## The next five steps

1. **Finish salary:** merge #129, #130 and #131 as above, then refresh the demo.
2. **Buy the server** and set it up: `docs/operations/server-setup.md`, parts 1 to 7. It names the plan (Hostinger KVM 2, Ubuntu
   24.04, India), the domain, and the two storage accounts, one of them only for backups.
3. **Resend:** make the account, verify the sending domain, set `AUTH_EMAIL_DRIVER="resend"`, `AUTH_EMAIL_FROM` and
   `RESEND_API_KEY` on the server, and try a password reset ("Password reset email" in the same guide).
4. **WhatsApp, on the institute's own Meta account:** the institute makes the business account, number and message templates.
   On the server set `WHATSAPP_DRIVER="cloud"` and `INSTITUTE_SECRETS_KEY`, then save that institute's keys with
   `npm run service-accounts -- --tenant <slug> --set whatsapp`. The full list is under "Going live" in
   `docs/development/notifications.md`.
5. **Go live with the first institute:** `docs/operations/institute-onboarding.md` and
   `docs/manual-tests/go-live-checklist.md`, with backups and one restore drill. No real student before the gate in `STATUS.md`
   is signed.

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
- The demo that was running at the pause has the code of #127. Its link closes by itself on 2 January 2027.
- `scripts/demo/build.sh` deletes the demo's data and makes it again. It is not needed for a normal start.
