# Super admin site (Phase 80, ADR-0092)

For the Institute OS provider only. Institutes never get an account here.

## Set up once

1. DNS: point a host name that no institute uses, for example `admin.<provider domain>`, at the server, with HTTPS. The
   reverse proxy must pass the original `Host` header, as for institutes.
2. `SUPER_ADMIN_HOST="admin.<provider domain>"` in the app's environment; restart.
3. `npm run provider:user -- --create --email <you> --name "<your name>"` on the server; type a long password.
4. **At once:** open `https://<host>/super`, sign in, scan the code with an authenticator app, and keep the backup codes
   on paper.
5. To add institutes from the form: `npm run institute:presets` once per release, and `/etc/institute-os/jobs.env` with the
   app's environment plus `DB_ADMIN_URL` and `MIGRATION_DATABASE_URL` (each line starting with `export`), owned by
   `institute`, mode 0600. The cron line is in `config/server/institute-os.cron`. Never give `DB_ADMIN_URL` to the web app.
6. For finance: `npm run db:migrate`, make an account for each partner (step 3), then once:
   `npm run provider:partners -- --partner "<email>,<full name>,50" --partner "<email>,<full name>,50"`. Add the
   `ledger:sync` cron line. Then each partner records what they put in so far, oldest first, before old costs come in.

## Use

- **Add an institute:** fill in the form; it is ready in a few minutes. If it failed, read why and press **Try again**.
- **Institutes:** name, domain, status, number of students, paid till. Open one to record a recharge (paid: date and
  reference; free: a reason) or to cancel the latest one.
- **Name, colours and logo** (on an institute's page): the preview shows the change; **Save** makes it live at once on
  the website, sign-in, staff, parent and student screens. Logo: PNG or JPG, at most 200 KB.
- **Website look and photos** (on an institute's page): preview and choose a template; add up to 8 photos. Add a photo
  only when the institute has written agreement from everyone in it (parents for a child).
- **Details** (on an institute's page): contact, one-time fee and when it was paid, training date, notes. Only you see it.
- **Support:** write down each call or visit with the time and travel. No student or parent details.
  Questions from institutes about layout, colours or logo are on the same page.
- **Finance** (partners only):
  - **Transactions:** record what you put in, took out or paid. Nothing can be changed or deleted afterwards.
  - **Institute payments:** record the one-time fee, also in parts. Monthly money is a recharge on the institute's page; it
    comes in every hour, or press **Bring payments in**. A cost that waits for cash needs the investment that paid for it.
  - **Approvals:** a reversal, sharing profit or loss, paying profit out, and large decisions. One partner asks, the
    other decides.
  - **Reports:** income and cost by month.
- **Activity:** every sign-in and action. Look at it once a week; an entry you do not know is an incident
  (`incident-response.md`).

## Lost phone, or someone leaves

- Lost phone: sign in with a backup code, or `npm run provider:user -- --reset --email <you>` (new password, two-step set
  up again, all sessions ended).
- Someone leaves: `npm run provider:user -- --remove --email <them>`. Their entries in the log stay. If a partner gets a
  new account: `npm run provider:partners -- --link "<new email>,<full name>"`.
