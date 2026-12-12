# Phase 26: Notification centre and preferences

**Branch:** `phase/26-notification-centre`  
**Status:** [ ] Not started  [ ] In progress  [x] Complete (mock providers)  
**Depends on:** Phase 25.  
**Checkpoints:** 26A, 26B. Scope, order and acceptance criteria per checkpoint: `docs/implementation/EXECUTION_CHECKPOINTS.md`.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Receipt delivery over WhatsApp works through jobs, deliveries and templates.

## Goal and user value
Staff and guardians control which messages are sent, when, and through which channel, with visible delivery history.

## Included scope
- Institute-level and guardian-level preferences with a clear order of precedence.
- Template management and event types (receipt, notice, absence, reminder).
- Quiet-hour rules in the institute time zone. Email channel through a chosen provider.
- Opt-out handling. Delivery history screen with failures and retries.
- Fee reminders prepared but disabled until the owner approves the message policy.

## Excluded scope
- Marketing campaigns. Complaints and tickets.
- Automatic absence messages enabled by default (README §9.2: do not assume).

## Specification references
README §9.2, §11.4, §11.7, §15.1, §33.9, §38.3 Phase 26

## Database changes
- Extend `notification_settings`, `message_templates`, `notification_deliveries`. Opt-out records.

## Modules and files expected to change
- `src/modules/communications`, `src/integrations/email`, notification centre screens

## Security and tenant isolation
- Opt-out always wins. Quiet hours defer rather than drop messages.
- Only authorised staff see delivery history. Message bodies stay out of logs.

## Test plan
- Opted-out guardian blocked on every channel.
- Quiet hours defer a job to the next window.
- Guardian preference overrides institute default where allowed.
- Failed deliveries show to authorised staff only.
- Reminders stay disabled until approved.

## Acceptance criteria
- [x] Retries, opt-outs and delivery failures are visible to authorised staff.
- [x] Fee reminders cannot send before owner approval.
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, no secrets or real data, docs and STATUS updated, pushed: done. **Mobile and desktop browser check: not done.**

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
Email provider may be needed. Free tiers have limits.

## Git
`feat: add notification centre, preferences and templates` on `phase/26-notification-centre`

## Questions and blockers
- Reminder policy wording. Email provider choice.

## Handoff to the next phase
Phase 27 adds delegation. Notices from Phase 21 can now be sent through this centre.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
