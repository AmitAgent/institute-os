# ADR-0069: Interventions and parent partnership

- **Status:** Accepted
- **Date:** 2026-12-23
- **Builds on:** ADR-0068 (understanding evidence), ADR-0059 (parent–teacher meetings), ADR-0034 (tasks), ADR-0032 and
  ADR-0033 (outbox, consent and the resolver), ADR-0063 (feature switches)
- **Vision:** `docs/vision/education-impact.md`, Phase D and §11

## Context

Phase 63 shows teachers where a concept is not landing and proposes next steps. Phase 64 closes the loop: what the
teacher actually did, whether it helped, and how families can help at home, without turning evidence about a child
into a label sent to parents.

## Decision

1. **Tables (migration 0075).** `intervention_records` (concept, class or batch, branch, action reteach / small_group
   / extra_practice / parent_conversation / other, plan, planned on, done on, outcome, follow-up on, follow-up note
   and the evidence it looked at, linked next step, raised task, version, reason for the last change, who made and who
   changed it), `intervention_students` (the children, none meaning the whole class; fixed when made),
   `intervention_versions` (every earlier row, written by the database), `home_tips` (a teacher's "how to help at
   home" for a concept, English and Hindi, at most 300 characters) and `weekly_learning_notes` (one guardian, week,
   channel; the items it said; queued with its job or skipped with the reason).
2. **History kept.** An intervention is never deleted and what it is about never changes; every update must raise the
   version by one, and the trigger copies the old row into `intervention_versions`, which never changes. A correction
   needs a reason. A linked next step must be one a teacher accepted for the same concept and class (service and
   trigger). The children belong to the concept's program (trigger).
3. **Follow-up against evidence.** The follow-up page lists the evidence on the concept recorded for the children (or
   the class) since the intervention was done; recording the follow-up stores the teacher's words and the ids of that
   evidence (at most 50). No automatic "it worked" verdict: the teacher decides.
4. **Overdue follow-ups.** A done intervention whose follow-up date has passed without a follow-up is overdue. The
   Command Centre counts the person's own (all in their branches with `syllabus.manage`). The cron job raises one
   task per overdue follow-up (Phase 27 engine, inserted directly as a system task created in the planner's name and
   assigned to their membership, about the student when there is one child); the follow-up closes it, and so does
   cancelling.
5. **Talking points (staff only).** Next to each booking on a meeting day, the sitting teacher (or a `ptm.manage`
   holder of the branch) opens evidence-based points for the child: what is going well, concepts the child may need
   help with (with the counts), accepted next steps, interventions and recent observations, limited to the classes and
   subjects that person may see insights for (Phase 63 scope). Each opening is audited. Families never see it.
6. **Weekly parent note.** Owner switch `education.parent_notes` (needs `education.lessons`), off by default. At the
   weekend (Saturday or Sunday, institute time) the cron job makes one note per guardian, week and channel: the
   concepts taught that week in each child's current classes and batches, from confirmed lesson records (accepted
   concepts only), with the teachers' tips. Nothing else: no marks, ranks, comparisons or evidence about the child.
   Consent runs through the resolver with a new event `learning_note` (area homework; WhatsApp on by default, email
   off; the owner's switch is the real gate): a guardian whose every child is skipped (opted out, homework not shared,
   channel off) is recorded as skipped with the reason; the institute's own channel switch being off records nothing.
   Sending is only through the outbox job, which re-checks the switch, the link, opt-outs and quiet hours. The text is
   a fixed template, Hindi then English; there is no per-guardian language field yet, so both are always sent.
7. **Parent portal.** A read-only "This week's learning" card on the child page: the same items since Monday, for a
   verified, active child with the homework area shared, while the switch is on.
8. **Who.** `interventions.manage` (owner, principal, coordinator, teacher) with the Phase 63 scope. Tips: teachers of
   the concept's subject, or `syllabus.manage` in the branch. Switch `education.interventions` (needs
   `education.insights`), off by default.

## Release gate (vision §20)

- [x] Workflow in tests: plan, done, correct (history kept), follow-up linking evidence, overdue → one task → closed.
- [x] Forbidden roles: another class's teacher, a teacher with no classes, the other branch's coordinator, the
      accountant, a parent; another institute.
- [x] Opted-out guardians skipped; one note per guardian and week; a class with nothing taught gets no note.
- [x] Another family's child never shown on the portal card.
- [x] The note and card read only lessons and tips (unit check); interventions never reach a parent or student page.
- [ ] WhatsApp template approved by the provider for `learning_note` (the job reports `template_missing` until then).
- [ ] Mobile check and a real week with teachers (`docs/manual-tests/phase-64-interventions.md`).
- [ ] Go-live gate (ADR-0063) signed before real student data.

## Consequences

- Phase 65 reads interventions, follow-ups and the notes sent as part of the teacher and office measures.
- A guardian language preference, when it exists, can pick one language of the template.
