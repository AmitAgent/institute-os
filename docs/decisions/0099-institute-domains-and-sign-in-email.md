# ADR-0099: Institutes on their own domains, and sign-in email through Resend

- **Status:** Accepted
- **Date:** 2026-12-25
- **Builds on:** ADR-0003 (host to tenant), ADR-0004 (authentication), ADR-0086 (one database per institute)

## Context

Each institute uses its own domain (`portal.theirinstitute.com`) or a subdomain of the provider's. ADR-0004 left two
things open: reset links for a second domain, and a real email provider. Testing two domains with one database each
showed three faults:

- Reset links used `AUTH_BASE_URL`, the provider's address, for every institute.
- Trusted origins were read from the database of whoever asked first and kept for 30 seconds for all, so sign-in at a
  second institute got a 403.
- Better Auth reads the origins once while starting. If the first request had an unknown host (a bot calling the bare IP
  address), that failed, and sign-in stayed broken everywhere until a restart.

## Decision

1. **HTTPS: Caddy on-demand TLS with an `ask` address.** `GET /api/tls/allowed?domain=` answers 200 only for exactly the
   `primary_domain` of an active institute: no `www.`, no other subdomain. With one database per institute it reads
   the copy in the control database (`institute_databases.primary_domain`), written when the institute is made. It
   refuses any request that came through the proxy. The provider's own site has its own block in the Caddyfile.
2. **Trusted origins come from that same list**, the same for every request, whichever institute asks. An error while
   the library starts no longer sticks.
3. **Reset links are built from the institute the request's host resolves to**, straight to `/reset-password` on its
   `primary_domain`. The host only selects a stored domain; it is never copied into the link. No institute, no email.
4. **Email: Resend, for sign-in email only** (password reset, new parent and student accounts), with its own switch
   `AUTH_EMAIL_DRIVER`. Messages to parents stay on `EMAIL_DRIVER` (off), so they cannot use up the daily limit.
5. **One sender for all institutes:** `AUTH_EMAIL_FROM` on a subdomain of the provider's, with the institute's name as
   the display name. No institute has to change its DNS for email. Plain text, English and Hindi.
6. The app does not wait for the email service, because the time taken would show that an account exists. One retry with
   an idempotency key. A failure logs `{"kind":"auth_mail_failed","code":"…"}`: never the address or the link.

## Resend or Brevo (checked 2026-12-25)

|                       | Resend                                                                                               | Brevo                                                                               |
| --------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Free plan             | 100 emails a day, 3,000 a month, 3 domains                                                           | 300 emails a day                                                                    |
| First paid plan       | $20 a month for 50,000                                                                               | Not compared                                                                        |
| Branding on free plan | None listed                                                                                          | "Sent with Brevo" on emails from the free plan                                      |
| DNS records           | MX and SPF on `send`, DKIM on `resend._domainkey`; DMARC advised. New domains may get CNAMEs instead | Brevo code (TXT), DKIM (TXT or CNAME), DMARC                                        |
| Starting              | Verify the domain                                                                                    | Verify the domain; third-party guides report a manual account review of 1 to 2 days |
| Where                 | Sends from Tokyo, Ireland, Virginia or São Paulo. The region does not decide where data is stored    | Data stored in the EU                                                               |
| India                 | No Indian region; no India-only step found                                                           | No Indian region; no India-only step found                                          |

**Resend**, because a password email with another company's footer looks like phishing, its setup is shorter and has a
guide for Hostinger DNS, and 100 a day is far more than 1 to 5 institutes need for resets. The DLT registration Indian
senders know is for SMS, not email. Brevo's help pages could not be opened directly; its column comes from its public
pages and search results. Changing provider later means one new file next to `src/integrations/email/resend.ts`.

Sources: [Resend pricing](https://resend.com/pricing), [limits](https://resend.com/docs/knowledge-base/resend-sending-limits),
[regions](https://resend.com/docs/dashboard/domains/regions), [Hostinger DNS](https://resend.com/docs/guides/dns/hostinger);
[Brevo email API](https://www.brevo.com/features/email-api/),
[free plan limits](https://help.brevo.com/hc/en-us/articles/208580669),
[domain authentication](https://help.brevo.com/hc/en-us/articles/12163873383186).

## Consequences

- A day with many new parent accounts can reach 100 emails: add them over a few days, or take the paid plan.
- A failed email is not shown to staff or to the person who asked; it is only in the log.
- `www.` in front of an institute's domain gets no certificate. If it uses its bare domain, its DNS provider should
  redirect `www.`.
- Changing an institute's domain still needs SQL, in two places: its own `tenants` and the control database.
- If the app is down, Caddy cannot get a new certificate; it asks again on the next visit.
