# Notifications: jobs, WhatsApp and email, settings, opt-outs (Phases 25 and 26)

Decisions: `docs/decisions/0032-notification-jobs-whatsapp-receipts.md`, `docs/decisions/0033-notification-precedence.md`.
Status: **Phase 25 done** on the mock provider. Nothing is sent to a real number until a WhatsApp Business account,
an approved template and credentials exist.

## Code map

| Where                                           | What                                                                                   |
| ----------------------------------------------- | -------------------------------------------------------------------------------------- |
| `src/lib/db/schema/notifications.ts`            | `notification_jobs`, `message_templates`, `notification_deliveries`                    |
| `drizzle/0036_notification_jobs.sql`            | Jobs (unique idempotency key per institute, event and channel)                         |
| `drizzle/0037_deliveries.sql`                   | Templates, deliveries, the forward-only delivery state trigger                         |
| `src/jobs/runner.ts`                            | `enqueueJob`, `claimJobs` (`SKIP LOCKED`, lease), `runJobs` (bounded), backoff         |
| `src/jobs/handlers.ts`                          | Which handler runs each job kind (`receipt.whatsapp`)                                  |
| `src/app/api/cron/jobs/route.ts`                | `POST`, bearer `CRON_SECRET`: runs one batch                                           |
| `src/integrations/whatsapp/`                    | Provider interface, `off`, mock, Cloud API adapter, phone numbers, webhook signature   |
| `src/modules/notifications/queue.ts`            | `queueReceiptMessage`: the outbox row written in the payment's transaction (savepoint) |
| `src/modules/notifications/consent.ts`          | `checkReceiptRecipients`: the consent gate, run before every send                      |
| `src/modules/notifications/quiet-hours.ts`      | Quiet hours in the institute's time zone (defer, never drop)                           |
| `src/modules/notifications/receipt-job.ts`      | The receipt handler: gate, quiet hours, one delivery and one send per guardian         |
| `src/modules/notifications/deliveries.ts`       | Webhook parsing and forward-only updates, payment delivery list, resend, usage         |
| `src/app/api/webhooks/whatsapp/route.ts`        | Provider webhook: `GET` verify handshake, `POST` signed status updates                 |
| `src/components/finance/receipt-deliveries.tsx` | Delivery list and resend on the payment page                                           |

## Phase 26 additions

| Where                                    | What                                                                     |
| ---------------------------------------- | ------------------------------------------------------------------------ |
| `drizzle/0038_notification_settings.sql` | Institute settings, event and channel switches, opt-outs (guard trigger) |
| `src/modules/notifications/resolver.ts`  | `resolveDelivery`: the only place that decides send, skip or defer       |
| `src/modules/notifications/settings.ts`  | Settings, switches, opt-outs (record, withdraw, list)                    |
| `src/modules/notifications/deliver.ts`   | The per-guardian delivery loop every handler shares                      |
| `src/modules/notifications/reminders.ts` | Reminder approval, `queueDueReminders` (cron), reminder handler          |
| `src/modules/notifications/history.ts`   | Delivery history and jobs that reached nobody                            |
| `src/integrations/email/`                | Email provider interface: `off` (default), `mock`                        |
| `src/app/(admin)/admin/messages/`        | Messages screen (settings, reminders, opt-outs) and `history/`           |

`EMAIL_DRIVER="mock"` locally to see email receipts; turn email on for receipts on the Messages screen. Reminders need
the owner's approval on that screen, a reminder switch on, and (WhatsApp) an active `reminder` template.

## Running it locally

1. `WHATSAPP_DRIVER="mock"` in `.env.local` (refused in staging and production). Tests always get the mock.
2. Set `CRON_SECRET` (32+ characters) and call the runner by hand:
   `curl -X POST -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/cron/jobs`
3. Add an active template for the institute, for example
   `insert into message_templates (tenant_id, event, channel, provider_template) values ('<tenant>', 'receipt', 'whatsapp', 'fee_receipt_v1');`
   Without one, deliveries fail with `template_missing` (visible on the payment page).

## Going live (needs the business account)

- Template parameters, in order: student name, receipt number, amount, date received, institute name.
- `WHATSAPP_DRIVER="cloud"` and `INSTITUTE_SECRETS_KEY` on the server, then this institute's own access token, phone
  number ID, app secret and verify token: `npm run service-accounts -- --tenant <slug> --set whatsapp` (ADR-0091).
- Webhook URL in the Meta app: `https://<host>/api/webhooks/whatsapp`, `<host>` is this institute's own, verify token = the one saved,
  subscribe to `messages` (status updates).
- The host's cron calls `POST /api/cron/jobs` every few minutes; the interval is the delivery delay.

## Permissions

`messages.resend` (owner, principal, accountant): send a payment's receipt again; audited as `receipt.resend_queued`.
`messages.usage` (owner): this month's count on the admin home. The delivery list on a payment needs only `fees.read`.
Existing institutes get the new keys on the owner role through the add-only role sync; give them to other roles with
`npm run access`.

## Phase 39: absence alerts (ADR-0047)

- Service: `src/modules/attendance/absence-alerts.ts` (`sendAbsenceAlerts`, `getAbsencePanel`,
  `queueAbsenceAlertsOnSubmit`, `queueAbsenceCorrection`). Handler: `src/modules/notifications/absence-job.ts`,
  registered for `absence.*` and `absence_corrected.*` in `src/jobs/handlers.ts`.
- Table `absence_alerts`: one row per guardian, channel and key; `queued` points at a job, `skipped` says why.
- Setting: Messages › “How absence messages are sent” (`off`, `button`, `auto`), plus the Absence switch per channel.
- Screen: the register page shows the preview, the “Send WhatsApp to parents of absent students (N)” button, a
  per-student “Message parent” button and each guardian's status.
- Try it locally: set the mode to Button, turn Absence on for WhatsApp, add a `message_templates` row for `absence`,
  submit a register with an absent student whose guardian is verified and opted in, press the button, then run the
  jobs (`POST /api/cron/jobs`); the mock driver records the message.

## Phase 40: result notifications (ADR-0048)

- Events `result` and `result_corrected` belong to the `results` area: a guardian link without it gets no message.
- `src/modules/examinations/publications.ts`: versions (release, corrected version, withdraw), snapshots, settings,
  and who-did-what history. `src/modules/examinations/distribution.ts`: preview, send, automatic distribution, stop,
  retry, resend, panel and delivery report. `src/modules/notifications/result-job.ts`: the handler (one guardian per
  job; skips a withdrawn or superseded version).
- Screens: the exam page's "Results for parents" panel, `/admin/exams/[examId]/distribution/[batchId]` (preview, then
  report), `/admin/exams/distribute`, `/admin/exams/settings`; parents: `/parent/results`, `/parent/fees`.
- The cron route also sweeps automatic distributions left `pending`.
- Templates to set up with the provider: `result_available` and `result_corrected` (parameters: student, exam,
  institute).
