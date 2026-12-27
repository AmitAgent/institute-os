# ADR-0057: Online fee payment

- **Status:** Accepted
- **Date:** 2026-12-17
- **Builds on:** ADR-0022 (receipts), ADR-0032 (jobs, WhatsApp), ADR-0050 (refunds), ADR-0024 (parent portal)

## Context

Parents want to pay fees from the portal by UPI or card. Money must never be recorded twice, never be lost, and never
depend on what a browser says. The ERP already has one trusted way to record money (`recordPayment`: receipt in the
same transaction, WhatsApp receipt queued, audit) and one audited way to give it back (refunds with a second person's
approval).

## Decision

1. **Gateway behind an interface** (`src/integrations/payments`): Razorpay (Orders API, Standard Checkout, HMAC-signed
   checkout result and webhooks, refunds, monthly settlement report) and an in-memory mock with the same signed shapes.
   `PAYMENT_GATEWAY_DRIVER=off|mock|razorpay`; keys only from the environment; `rzp_test_` keys run in test mode and
   live keys need `PAYMENT_GATEWAY_LIVE=true`. Card, UPI and bank details never reach this site (the gateway's own
   window takes them).
2. **The amount is the server's.** A parent starts a payment for one invoice of a child they may see with fees; the
   server works out what the invoice still owes and creates the gateway order for exactly that. A `payment_intents` row
   records invoice, account, amount, order id and expiry (30 minutes; a reload reuses a fresh order).
3. **Recorded only when the gateway says captured**, by whichever arrives first:
   - the checkout result: its signature is checked, then the gateway's own record of the payment (status, order,
     amount) is fetched;
   - the webhook: the HMAC of the raw body is checked before reading it, and each event id is applied once, in the same
     transaction as its effect (`gateway_events` keeps ids and outcome only, never the body).
     Both lock the intent and call `recordPayment` with method `online`, the gateway payment id as reference and the key
     `gateway:<provider>:<payment id>`. The payment therefore gets the normal receipt, WhatsApp message and audit, and is
     allocated to its invoice. The parent who paid is the recorded actor. `online` is refused from staff forms.
4. **Money is never dropped.** A second payment on a paid order, or an unexpected amount, is still recorded (as an
   advance on the account) and flagged in the audit log for staff to refund or allocate.
5. **Refunds** use the existing path: request (`fees.refund`) and approval by another person (`fees.refund_approve`). A
   refund of an online payment may choose “online”: its reference is the payment's gateway id. Approval writes a
   `gateway_refunds` row (the outbox) in the same transaction; it is sent right after approval and retried by the cron.
   Each send is claimed as `sending` first, so it is never sent twice; one stuck in `sending` waits for a person to
   check the gateway and press “Send again”. The gateway's refund webhooks mark it processed or failed.
6. **Reconciliation.** Online payments of a month next to the gateway's settlement lines (bank date, fee, tax), with
   payments not yet settled and amount differences counted. Lines for other institutes on the same gateway account are
   left out; lines nobody here started are only counted.
7. **Database rules.** `payments.method` and `fee_refunds.method` allow `online`; an online refund must name an online
   payment's gateway id; intents keep what they asked for and become paid only with their own online payment of the
   same amount on the same account, and paid is final; gateway events are history; gateway refunds only for an approved
   online refund of the same amount, with fixed status moves.

8. **Everything overdue at once (Phase 94, 2026-12-27).** A parent may also pay all overdue invoices of one program in one
   payment. The server picks them (oldest first, at most 50) and adds them up; the intent keeps the list in
   `also_invoice_ids`, which never changes. When the money arrives it goes to those invoices for what each still owes, on
   one receipt. If one was paid or cancelled meanwhile, its share stays on the account as an advance. Paying a single
   invoice works as before.

## Consequences

- Before going live: the institute's Razorpay account (KYC), test-mode run on staging, the webhook URL and secret
  registered, then live keys. See docs/development/online-payments.md.
- Gateway fees are not invoiced to parents; they appear in reconciliation.
- One gateway account per deployment for now; per-institute accounts would move the keys into institute settings.
