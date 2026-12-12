# Phase 25: WhatsApp receipt delivery

**Branch:** `phase/25-whatsapp-receipt-delivery`  
**Status:** [ ] Not started  [ ] In progress  [x] Complete (on the mock provider)  
**Depends on:** Phases 18, 19 and 21.  
**Checkpoints:** 25A.1, 25A.2, 25B.1, 25B.2. Scope, order and acceptance criteria per checkpoint: `docs/implementation/EXECUTION_CHECKPOINTS.md`.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Confirmed payments create receipts. Guardians have notification preferences. No messaging exists.

## Goal and user value
A confirmed payment sends its receipt to the verified guardian on WhatsApp, and a messaging failure never affects the payment.

## Included scope
- Provider adapter for the official WhatsApp Business API, with a mock provider for development and tests.
- Tables for notification jobs, deliveries and message templates (minimal). Job table with status, attempts, next run time and idempotency key.
- Bounded job runner triggered by cron, claiming jobs safely and retrying with backoff and a maximum attempt count.
- Delivery states: pending, queued, sent, delivered, read, failed, retry scheduled. Provider webhook with signature check.
- Consent and preference check before every send. Manual secure resend by authorised staff.
- Basic usage count for the owner.

## Excluded scope
- General notifications and fee reminders (Phase 26).
- Marketing messages. Any real credentials in the repository.

## Specification references
README §11.1-11.6, §32.6-32.7, §35, §39.4, §38.3 Phase 25

## Database changes
- `notification_jobs`, `notification_deliveries`, `message_templates`. Unique idempotency key per tenant, event and channel.

## Modules and files expected to change
- `src/integrations/whatsapp`, `src/jobs`, `src/modules/communications`, cron route handler

## Security and tenant isolation
- Credentials only in environment variables. Webhook verification. Send only to a verified guardian with consent.
- A failure writes to the delivery record only, never to payment or receipt records.
- Do not log phone numbers or message bodies.

## Test plan
- Provider failure leaves payment and receipt unchanged.
- Duplicate job creation sends once.
- Retry and give-up paths.
- Opted-out or unverified guardian receives nothing.
- Forged webhook rejected.
- Cross-tenant job isolation.

## Acceptance criteria
- [x] A WhatsApp failure does not reverse a confirmed payment and staff can resend securely.
- [x] Delivery status is stored and visible.
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, no secrets or real data, docs and STATUS updated, diff reviewed, pushed: done. **Mobile and desktop check in a browser: not done.**

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
Yes. WhatsApp Business API messages are paid and need business setup and template approval. Test only against a sandbox or the mock.

## Git
`feat: add WhatsApp receipt delivery with retries and delivery status` on `phase/25-whatsapp-receipt-delivery`

## Questions and blockers
- Official account and consent records (README §40.2). One WhatsApp account per institute or a shared platform account. Cron limits on the chosen Hostinger plan.

## Handoff to the next phase
Phase 26 extends the same job and template tables for other notifications.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
