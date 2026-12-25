# ADR-0091: Each institute has its own WhatsApp, AI and payment accounts

- **Status:** Accepted
- **Date:** 2026-12-25
- **Amends:** ADR-0032 (WhatsApp), ADR-0036 (AI), ADR-0057 (online payment): their keys no longer come from the environment

## Context

One set of keys per deployment meant every institute's messages, AI calls and fee money went through one account. Fee
money must reach the institute itself, and each institute must pay for its own use.

## Decision

1. **`institute_service_accounts`**, one row per institute and service, in the institute's own database, with
   row-level security. All values are sealed together with AES-256-GCM under `INSTITUTE_SECRETS_KEY` and bound to the
   institute and the service, so a copied row does not open elsewhere. Only a hint (last digits, test or live) is ever
   shown. Values are typed into a prompt that does not echo, never given on the command line. Saving and switching are
   audit-logged without values.
2. **Business code asks for an institute's provider** (`whatsAppFor`, `textProviderFor`, `paymentGatewayFor`). Jobs and
   cron use the institute of the row they work on. The deployment's `*_DRIVER` settings stay as the master switch, and
   `PAYMENT_GATEWAY_LIVE` still has to allow live keys.
3. **No fallback.** No row, switched off, or not readable means "off". The old environment keys are not read at all.
4. **Webhooks go by host.** Each institute registers its own host's URL. The host picks the institute, that institute's
   secret checks the signature, and only its own orders, refunds and messages can change. Gateway event ids are unique
   per institute.
5. **The provider's own accounts stay apart:** `MAINTENANCE_RAZORPAY_*` for recharges, and new
   `MAINTENANCE_WHATSAPP_*` for recharge reminders.
6. **An institute's export leaves these rows out:** it has its own copy of its keys, and the sealed values open only
   on this server. Erasing the institute deletes them.

## Consequences

- A deployment that used the old keys must enter them per institute right after updating; until then the services are off.
- Losing `INSTITUTE_SECRETS_KEY` means entering every institute's keys again: keep it in the password manager. It must
  not be stored beside the database backups.
- The AI model and its prices are one setting for the server. The YouTube connection was already per institute; email
  still has no real provider.
