# Online fee payment (Phase 49, ADR-0057)

| Where                                    | What                                                                |
| ---------------------------------------- | ------------------------------------------------------------------- |
| `src/integrations/payments/`             | Gateway interface, Razorpay driver, in-memory mock                  |
| `src/modules/parent-portal/pay.ts`       | Start a payment (server amount), confirm the checkout result        |
| `src/modules/finance/online.ts`          | Record captured payments, webhooks, gateway refunds, reconciliation |
| `src/app/(parent)/parent/fees/pay/`      | The parent's pay page and actions                                   |
| `src/app/api/webhooks/payments/route.ts` | Signed gateway webhooks                                             |
| `src/app/(admin)/admin/fees/online/`     | Attempts, gateway refunds (send again), reconciliation              |

## Local

`PAYMENT_GATEWAY_DRIVER=mock`: the pay page shows “Complete test payment”, which runs the whole flow in memory.

## Switching on Razorpay (test mode first)

Each institute has its **own** Razorpay account; the money goes there (ADR-0091).

1. In the institute's Razorpay dashboard, Test mode: copy the key id and secret. Add a webhook to
   `https://<that institute's host>/api/webhooks/payments` with events `payment.captured`, `order.paid`,
   `payment.failed`, `refund.processed`, `refund.failed`, and a secret.
2. On the server: `INSTITUTE_SECRETS_KEY` (once), then `npm run service-accounts -- --tenant <slug> --set payments`.
3. `PAYMENT_GATEWAY_DRIVER=razorpay`. Pay a test invoice with Razorpay's test UPI id or card; check the receipt, the
   WhatsApp message, the allocation, then a refund (request, approve by someone else) and the cron (`/api/cron/jobs`).
4. Only after that: `--set payments` again with the live keys, and `PAYMENT_GATEWAY_LIVE=true`, and the live webhook with its own secret.

Never commit keys. Logs carry error codes only, never bodies.
