# ADR-0078: Parent continuity and impact evaluation

- **Status:** Accepted
- **Date:** 2026-12-23
- **Builds on:** ADR-0069 (weekly parent note), ADR-0032 and ADR-0033 (outbox, consent and the resolver), ADR-0070
  (impact pilot), ADR-0072 (attendance contract), ADR-0074 (learning history scope)
- **Vision:** `docs/vision/student-learning-continuity.md`, Phase 6

## Decision

1. **Types chosen by the institute (migration 0082).** `parent_update_settings` holds, per institute and type
   (`progress`: progress and how to help; `milestone`: something the child can now do), whether it is sent, the
   frequency cap (at most one per guardian and channel in 1–90 days; defaults 14 and 7) and the language of the fixed
   heading (Hindi, English or both; the teacher's words are sent as written). No row means off. Owner switch
   `education.parent_updates` (needs `students.history`), off by default.
2. **Teacher-confirmed content only.** `parent_updates` (one child, type, body ≤600, how to help ≤300). Staff with
   `parent_updates.write` write about a child they may follow (the Phase 69 scope: a group they teach now, or
   `homework.review` in their branches). A draft may be edited or deleted; a confirmed update never changes and is never
   deleted (database trigger): to correct one, withdraw it with a reason and write another. The row is the content
   version that every communication record points to.
3. **Wording.** A fixed check refuses comparisons with other children (rank, class average, "than others", in English
   and Hindi), labels (weak student, slow learner, gifted, lazy …) and a system's or AI's guess presented as fact. AI
   never writes a parent update in this phase, so nothing tentative can be presented as fact; the fixed heading adds no
   marks, ranks or scores.
4. **`parent_communication_records`** (update, child, guardian, type, channel, queued or skipped with the reason, the
   outbox job, who queued it). One per update, guardian and channel; insert-only; only a confirmed update of the same
   child and type can be recorded (trigger). Sending is through the existing `notification_jobs` outbox with the new
   event `parent_update` (area homework; WhatsApp on by default, email off; the owner's switch and the type setting are
   the real gates): a guardian who opted out of the type (`type_opted_out`), who had one of this type on this channel
   within the cap (`frequency_cap`), or whom the resolver skips (opt-out, consent, link, area, own channel choice) is
   recorded as skipped. The institute's own channel switch being off records nothing (as in ADR-0069). The job handler
   checks again at send time: the switch, the type, the update still confirmed (not withdrawn), the type opt-out; then
   `deliver` checks the link, consent, opt-outs and quiet hours.
5. **Opt-out per type.** `parent_update_opt_outs`: a guardian stops or restarts each type in the parent portal
   ("Updates from teachers"), which also lists the confirmed updates about their own children with the homework area
   shared. Drafts, withdrawn updates and other families' children are never shown.
6. **Review screen** (`parent_updates.manage`, owner and principal): per month and type, confirmed and withdrawn
   updates, queued, skipped by reason, delivered, read, not delivered, guardians opted out; guardians of current
   students, with consent recorded, with verified active links; the most updates any one guardian was queued. Counts
   only.
7. **Evaluation (extends ADR-0070).** New measures: entered from a dated record (the system never guesses them) —
   attendance marking minutes (against the Phase 67 baseline), whether the attendance card was useful, student
   experience (asked without pressure to answer positively), parent usefulness, support requests per week, running
   cost; computed from records — accepted support steps followed by "understood" (Phase 71 outcomes) and parent updates
   delivered or read. An evaluation may now hold up to 16 measures. Learning keeps the baseline, immediate-check and
   delayed-check measures of Phase 65. Early years use observation, not numeric mastery (the Phase 70 early-years
   rubric has no levels). The report's existing "what did not improve" and limits sections state the limits.
8. **Absence messages unchanged.** No code in the absence flow changed; the Phase 67 guard suite and the Phase 39 suite
   run in this phase's release checklist and pass.

## Release gate

- [x] Frequency cap · opted-out guardians skipped · one family never sees another's content · report uses recorded
      numbers only (`tests/integration/phase73.test.ts`, `tests/unit/parent-update-rules.test.ts`).
- [x] Nothing sent before confirmation; a confirmed update never changes; a withdrawn update is not sent even when its
      job was already queued.
- [x] Phase 67 and Phase 39 suites pass.
- [ ] WhatsApp template `parent_update` approved by the provider (the job reports `template_missing` until then).
- [ ] A real month at the institute, read in the review screen, and a pilot report written with its improvement plan
      before expanding to more institutes.

## Rollback

`drizzle/down/0082_parent_updates.down.sql`.
