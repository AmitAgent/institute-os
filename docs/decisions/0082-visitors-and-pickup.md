# ADR-0082: Visitor entry and authorised student pickup

- **Status:** Accepted
- **Date:** 2026-12-23
- **Builds on:** ADR-0006 (branch scope), ADR-0018 (guardian links and verification), ADR-0026 (parent portal)

## Decision

1. **Visitor log (migration 0086).** `visitor_entries` (branch, purpose from a fixed list, name, optional mobile,
   whom they meet, note, visitor pass number, time in, time out, erased at). An entry changes only by recording the
   time out (once) or by erasing the personal details (once); it is never deleted (trigger). The audit row holds the
   purpose only, so erasure leaves no copy of the details.
2. **Retention.** `visitor_settings.retention_days` (7–730, default 180, `visitors.manage`). The cron job
   (`/api/cron/jobs`) erases name, phone, whom they met, note and pass number of entries older than each institute's
   period, in every institute whether the switch is on or not; purpose and times stay, so counts survive. The column
   is not called "badge": the Phase 72 guard keeps that word out of the schema.
3. **Authorised people.** `authorised_pickups` (student, name, relationship, 10-digit mobile, optional valid-until,
   added by staff or by a guardian, revoked). Revoked only, never edited or deleted, so history still names who
   collected the child. Added by `pickups.manage` for students of their branches, or by a guardian with a verified,
   active link to the child in the parent portal (who may also revoke any person on their child's list).
4. **Release.** `pickup_records` (student, branch, released or refused, the authorised person or guardian, the name
   as shown, refusal reason, who recorded it, when), insert-only. The service accepts only a person not revoked and
   not past valid-until (institute's own date) or a guardian with a verified, active link; choosing a person no longer
   authorised records a refused attempt instead. Gate staff also record refused attempts by someone not on the list.
   A trigger checks the same rule on every insert, so a release cannot be written for anyone else. Gate staff see a
   guardian's name and relationship, never their phone.
5. **Who.** `visitors.record` (owner, principal, branch coordinator, admission assistant), `visitors.manage` (owner,
   principal), `pickups.release` (also teachers), `pickups.manage` (owner, principal, branch coordinator, admission
   assistant); all limited to the person's branches. Guardians see only their own child's list and history. Switch
   `operations.gate`, off by default. Notifying a guardian at release is left for later (it needs a template).

## Release gate

- [x] Release refused for an unknown, revoked or expired person; revoked people stay in history; the trigger refuses
      a direct insert; visitor details erased after retention with counts kept and nothing in the audit log; tenant,
      branch and family isolation (`tests/integration/phase77.test.ts`).
- [ ] Gate staff use it on a phone for a week; every child leaves with a recorded, authorised person.

## Rollback

`drizzle/down/0086_visitors_pickups.down.sql`.
