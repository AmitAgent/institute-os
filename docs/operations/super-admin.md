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

## Use

- **Add an institute:** fill in the form; it is ready in a few minutes. If it failed, read why and press **Try again**.

- **Institutes:** name, domain, status, number of students, paid till. Open one to record a recharge (paid: date and
  reference; free: a reason) or to cancel the latest one.
- **Name, colours and logo** (on an institute's page): the preview shows the change; **Save** makes it live at once on
  the website, sign-in, staff, parent and student screens. Logo: PNG or JPG, at most 200 KB.
- **Website look and photos** (on an institute's page): preview and choose a template; add up to 8 photos. Add a photo
  only when the institute has written agreement from everyone in it (parents for a child).
- **Details** (on an institute's page): contact, one-time fee and when it was paid, training date, notes. Only you see it.
- **Helpers:** add a helper, then choose them on the institute's page. Tap to call or WhatsApp. A helper's page lists what
  to pay now; pay by UPI first, then record the reference.
- **Support:** write down each call or visit with the time and travel. No student or parent details.
  Questions from institutes about layout, colours or logo are on the same page.
- **Reports:** income and cost by month. Type in costs such as the server yourself.
- **Activity:** every sign-in and action. Look at it once a week; an entry you do not know is an incident
  (`incident-response.md`).

## Lost phone, or someone leaves

- Lost phone: sign in with a backup code, or `npm run provider:user -- --reset --email <you>` (new password, two-step set
  up again, all sessions ended).
- Someone leaves: `npm run provider:user -- --remove --email <them>`. Their entries in the log stay.
