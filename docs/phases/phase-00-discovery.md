# Phase 00: Product discovery and pilot validation

**Branch:** `phase/00-discovery`  
**Status:** [ ] Not started  [ ] In progress  [ ] Complete  
**Depends on:** None. Can run alongside Phases 01-03; blocks the parts of Phases 07, 15 and 16 that depend on real institute facts (assumption).  
**Checkpoints:** 00A, 00B. Scope, order and acceptance criteria per checkpoint: `docs/implementation/EXECUTION_CHECKPOINTS.md`.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Empty or near-empty repository. Only README.md exists. No application code.

## Goal and user value
Replace guesses about the pilot institute with confirmed facts, so later phases build the right thing.

## Included scope
- Review branches, services, fee rules, admissions, staff roles and parent communication with Mukesh Sir.
- Mark every unknown as `TBD`. Never invent operational facts.
- Write validated pilot configuration, user journeys, glossary additions and an open-question register.

## Excluded scope
- Any application code, schema or migration.
- Production data collection. Use no real student or parent data.

## Specification references
README §3 (pilot), §40 (open questions), §41 (glossary)

## Database changes
- None.

## Modules and files expected to change
- `docs/discovery/pilot-configuration.md`
- `docs/discovery/user-journeys.md`
- `docs/discovery/open-questions.md` (item, owner, status, blocks which phase)

## Security and tenant isolation
- Do not put real student, parent or payment data in discovery notes.
- Keep contact numbers and personal details out of the public repository.

## Test plan
- Review: every item in README §3.3 and §40.1-40.2 is either confirmed or listed as TBD with an owner.
- Walk each user journey (enquiry to admission, fee payment, attendance) against the notes.

## Acceptance criteria
- [ ] Mukesh Sir has reviewed the key operating assumptions.
- [ ] Open-question register exists and each blocker names the phase it blocks.
- [ ] Pilot configuration separates confirmed facts from assumptions.
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
None.

## Git
`docs: record validated pilot configuration and open questions` on `phase/00-discovery`

## Questions and blockers
- Exact branch names and addresses, student and staff counts, fee categories and rules, admission documents, current record-keeping method (README §3.3).

## Handoff to the next phase
Update `docs/discovery/open-questions.md`. Phase 01 needs none of it.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
