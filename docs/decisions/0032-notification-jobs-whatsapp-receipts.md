# ADR-0032: Notification jobs, WhatsApp receipt delivery and delivery states

- **Status:** Accepted
- **Date:** 2026-12-12
- **Phase:** 25 (25A.1, 25A.2, 25B.1, 25B.2)

## Context

A confirmed payment should send its receipt to the verified guardian on WhatsApp, and a messaging failure must never
touch the payment. The repository had no background jobs, no message provider and no deliveries. The pilot's WhatsApp
Business account, template approval and hosting cron limits are not known yet (brief "Questions and blockers").

## Decision

1. **Jobs are rows (`notification_jobs`), run by a bounded runner (`src/jobs`).** Each job has an event (`receipt`),
   a channel (`whatsapp`), a resource reference (the payment id, never a body or a phone number), a status
   (`queued`, `running`, `succeeded`, `failed`, `cancelled`), attempts, a maximum, the next run time and an
   idempotency key that is unique per institute, event and channel. Creating the same job twice creates one.
2. **Claiming is `FOR UPDATE SKIP LOCKED`.** Two runners never take one job. A job left `running` longer than the
   lease (10 minutes: a crashed runner) is claimable again, so a job survives a crash and still runs once to
   completion. A run is bounded by a job count and a time budget.
3. **Retry with fixed backoff:** 1, 5, 30, 120, 720 minutes; then `failed`. A handler can also _defer_ a job (quiet
   hours) without spending an attempt, or _give up_ at once (nothing that a retry would fix).
4. **Triggered by an authenticated route, not an in-process timer.** `POST /api/cron/jobs` with
   `Authorization: Bearer <CRON_SECRET>` (compared in constant time) runs one bounded batch. The host's cron (or any
   scheduler) calls it every few minutes. Without `CRON_SECRET` the route answers 404. This fits a shared host where
   long-lived workers are not allowed; the cron interval is the delivery latency.
5. **Provider behind an interface (`src/integrations/whatsapp`).** `WHATSAPP_DRIVER` = `off` (default: nothing is
   sent, deliveries say so), `mock` (in memory; local and test only) or `cloud` (Meta WhatsApp Cloud API template
   messages; needs `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`,
   `WHATSAPP_VERIFY_TOKEN`). Tests always get the mock: `getWhatsApp()` refuses anything else when `APP_ENV=test`.
   One shared platform account is assumed until the pilot decides otherwise; the template name per institute is data.
6. **Templates are data (`message_templates`):** per institute, event, channel and language, the provider's approved
   template name and whether it is active. No active template: the delivery fails with `template_missing`, no retry.
7. **Deliveries (`notification_deliveries`) record each guardian's message:** `pending` → `queued` (handed to the
   provider) → `sent` → `delivered` → `read`, or `failed` / `retry_scheduled`. A database trigger only lets the state
   move forward. Stored: guardian id, provider message id, error code. Never stored or logged: the phone number or
   the message text.
8. **Receipt hook (25B.1).** `recordPayment` enqueues the job inside its own savepoint in the payment transaction
   (an outbox): the job exists exactly when the payment does, and if enqueuing ever failed, the savepoint is rolled
   back and the payment still commits. Sending happens later, in the runner, in its own transactions, so a provider
   failure only ever writes the job and the delivery.
9. **Consent gate before every send.** A guardian receives the receipt only if ALL hold: the link to the payer's
   student is verified and active, the institute recorded consent on the link (`may_receive_messages`), the link
   allows `fees`, and the guardian's own preferences (Phase 21B) have WhatsApp on and fee messages on. Inside quiet
   hours (institute time) the job is deferred to the end of quiet hours, not dropped.
10. **Webhook (25B.2).** `POST /api/webhooks/whatsapp` checks `X-Hub-Signature-256` (HMAC-SHA256 of the raw body with
    the app secret, constant-time) before reading anything; `GET` answers the provider's verification challenge with
    the verify token. Status updates move deliveries forward only; unknown message ids are ignored.
11. **Resend and usage.** `messages.resend` (owner, principal, accountant) queues a fresh job for a payment, audited.
    The payment page lists its deliveries. `messages.usage` (owner) sees messages handed to the provider this month.

## Consequences

- Delivery latency equals the cron interval. Volume per run is bounded, so a slow provider cannot hold a request.
- Nothing is sent until a real account, approved template and credentials exist; until then deliveries are visible
  as `failed` (`channel_off`) on the payment, which is honest.
- Phase 26 reuses jobs, templates and deliveries for notices, absences and reminders.

## Alternatives considered

- Sending inside the payment request: rejected, a provider outage would slow or fail fee collection.
- A queue service (Redis, SQS): a new paid dependency the host may not allow; PostgreSQL is enough at this volume.
- An unofficial WhatsApp gateway: rejected, against README §11 and the provider's terms.
