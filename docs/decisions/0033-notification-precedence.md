# ADR-0033: Notification settings, opt-outs and the precedence resolver

- **Status:** Accepted
- **Date:** 2026-12-12
- **Phase:** 26 (26A, 26B)

## Context

Phase 25 sends receipts on WhatsApp after a consent gate written for that one case. Phase 26 adds notices, absence
messages and fee reminders, an email channel, institute-level settings and opt-outs. Without one place that decides,
each new sender would repeat (and eventually contradict) the rules.

## Decision

1. **One pure function decides: `resolveDelivery` (`src/modules/notifications/resolver.ts`).** Callers load facts
   (`checkRecipients`) and act on its answer: send, skip with a reason, or defer until a time. No handler reads
   preferences, consent or quiet hours itself; a unit test enforces that.
2. **Precedence, first match wins:**
   1. An opt-out on the channel, or on all channels, always wins.
   2. Fee reminders need the owner's approval of the wording (26B), recorded on `notification_settings`.
   3. The institute's switch for the event on the channel (`notification_event_channels`). A guardian cannot turn on
      what the institute turned off.
   4. The guardian link: verified, active, consent recorded (`may_receive_messages`), and the portal area the event
      belongs to (receipt and reminder: fees; notice: notices; absence: attendance).
   5. The guardian's own choices (Phase 21B): the channel, then the kind of message.
   6. Quiet hours, India time by default (the institute's time zone): the institute's AND the guardian's both apply.
      The institute's are a floor nobody overrides; a guardian can only add quiet time. The message is deferred until
      both are over, never dropped.
3. **Defaults when the institute saved nothing:** receipts and notices on (each guardian still has to opt in to a
   channel); absence messages and fee reminders off (README §9.2: never assume). Quiet hours 21:00 to 07:00.
4. **Opt-outs are records, not flags (`notification_opt_outs`):** per guardian and channel (`all`, `whatsapp`,
   `email`), with who recorded it and why. Never deleted; withdrawing sets `withdrawn_at` once (trigger). One live
   opt-out per guardian and channel. Recorded by `messages.manage` (owner) from the guardian page.
5. **Events and channels** widen to `receipt`, `notice`, `absence`, `reminder` and `whatsapp`, `email` on jobs and
   templates (migration 0038).
6. **Permissions:** `messages.read` (owner, principal, accountant) sees settings, opt-outs and delivery history;
   `messages.manage` (owner) changes settings, approves reminders and records opt-outs. Templates are still rows set up by
   hand (no editor screen yet).
7. **Email (26B)** sits behind its own provider interface (`src/integrations/email`: `off` default, `mock`), not the
   auth `Mailer`: password-reset mail carries live tokens and has stricter logging rules, and the auth tests build
   their own one-method mailers. A real provider adapter, when chosen, will implement both. The address is the
   guardian's parent-portal sign-in email while that access is active; none is a visible `no_email` failure. Email is
   off for every event until the institute turns it on.
8. **One job per enabled channel.** A payment queues a receipt job only for channels the institute switched on, so an
   unused channel does not fill the history with "no recipient" failures. The resolver still decides per guardian.
9. **Fee reminders (26B) are built and off.** Nothing is queued unless the owner approved them
   (`notification_settings.reminders_approved_at`, audited) AND switched them on for a channel; the resolver checks
   the approval again at send time, so withdrawing it stops reminders already queued. The cron route queues at most one
   reminder per overdue invoice, channel and week; an invoice paid or cancelled meanwhile is skipped.
10. **Delivery history** (`/admin/messages/history`, `messages.read`) lists every delivery newest first, failures and
    retries filterable, plus jobs that reached nobody; branch-limited staff see only payments and invoices in their
    branches. Names only: never an address or the text.

## Consequences

- A new sender (Phase 26B reminders, later notices) calls `checkRecipients` and gets the same answer as receipts.
- Turning a switch off takes effect at the next send; jobs already queued are skipped then, not cancelled.
- The guardian's saved quiet hours can no longer shorten the institute's: a change from 25B.1, where only the
  guardian's applied. Receipts paid late in the evening wait for the later of the two.

## Alternatives considered

- Guardian quiet hours replacing the institute's: rejected, because a guardian with nothing saved has every channel
  off, so the institute's hours would never apply to anyone.
- An opt-out boolean on the guardian: rejected, no history of who recorded it, when, or why.
