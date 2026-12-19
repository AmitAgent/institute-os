# Monitoring and alerts

Decision: ADR-0063. What is watched, how the provider and the owner hear about it, and what to do.

## What is watched

| Signal                | Where                                                                               | Alert when                                                  |
| --------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| App answers           | `GET /api/health` (anonymous)                                                       | no `200 {"status":"ok"}` for 2 checks in a row              |
| Database, jobs, queue | `GET /api/health` with `Authorization: Bearer $CRON_SECRET`, or `npm run ops:check` | any alert (503 / exit 1)                                    |
| Background job runner | heartbeat `cron.jobs` (written by `/api/cron/jobs`)                                 | silent for 15 minutes                                       |
| Render worker         | heartbeat `worker.render` (written when it asks for work)                           | renders wait and it is silent for 30 minutes                |
| Message queue         | `notification_jobs`                                                                 | any message 30 minutes late; more than 50 late is a backlog |
| Failed messages       | `notification_jobs` failed in 24 h                                                  | any                                                         |
| Abandoned renders     | `carryon_render_jobs` claimed with an expired lease                                 | any                                                         |
| Server errors         | log lines with `"kind":"request_error"`                                             | more than 20 in 10 minutes                                  |

Nothing above carries a name, phone number, message text or mark: counts, codes and routes only.

## Setup on the server

1. **Uptime check** (any free uptime service): `https://<institute domain>/api/health` every minute, alert the
   provider and the owner by email or SMS.
2. **ops:check from cron**, every 10 minutes, mailing the output on failure:
   ```cron
   */10 * * * * cd /srv/institute-os && npm run --silent ops:check > /tmp/ops-check.txt 2>&1 || mail -s "Institute OS alert" provider@example.in owner@example.in < /tmp/ops-check.txt
   ```
3. **Log alert**: in the host's log tool, alert when `"kind":"request_error"` appears more than 20 times in 10 minutes.
4. The owner also sees their institute's queue and job status under **Features** (`/admin/features`).

## When an alert arrives

- `cron_silent`: check the cron entry that calls `/api/cron/jobs` and its `CRON_SECRET`; call it by hand once with
  `curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://<domain>/api/cron/jobs`.
- `jobs_overdue` / `queue_backlog`: usually the same as `cron_silent`; otherwise the provider (WhatsApp, email) is
  slow — see `notification_jobs.last_error_code`.
- `jobs_failed`: open Messages → history in the app; resend where it makes sense.
- `worker_silent` / `render_lease_expired`: restart the render worker (`npm run worker:render` on its host).
- `database_unreachable`: follow `incident-response.md`, “Lost or unreachable database”.
