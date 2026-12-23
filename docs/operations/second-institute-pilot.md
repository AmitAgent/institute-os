# Second institute pilot checklist (Phase 66, ADR-0071)

A pilot shows whether another institute can adopt Institute OS without a custom rewrite or constant founder
intervention. It follows `institute-onboarding.md` and ends with the Phase 65 impact report. Tick each line with the
date and who did it; a line that needed code or the founder's hands goes in "Interventions" below.

## Before

- [ ] The institute's board is in `config/institute-presets/` (or a new preset file is added and loaded: configuration,
      not code).
- [ ] Data ownership and the maintenance charge are signed (ADR-0062, `data-ownership.md`).
- [ ] `npm run institute:create` made the institute from the preset; the owner signed in.
- [ ] Backups of the new institute ran and one restore drill passed; the owner confirmed it on Getting started.
- [ ] Monitoring and `npm run costs` include the institute; the AI caps are set by the owner (or left at none).

## Setting up (the institute's own staff, using the guides)

- [ ] Getting started shows every step done, without the provider entering data for them.
- [ ] Teachers went through `docs/training/teacher-guide.*.md` (10 minutes) and the owner through the owner guide.
- [ ] Parents were given the parent guide with the portal address.
- [ ] Questions went through Help and support; count them and how long answers took.

## Running (one term)

- [ ] The go-live gate is signed and the baseline measurements are taken before education features are switched on
      (`baseline-measurements.md`, ADR-0063).
- [ ] Features are switched on one at a time, starting with one class and its teacher.
- [ ] An impact evaluation is set up before the start and run to its follow-up window (Phase 65).

## End

- [ ] The impact report is final: what improved, what did not, what is uncertain, the known limits.
- [ ] The improvement plan has owners and dates.
- [ ] Running costs for the term are read with the owner.
- [ ] Decision with the owner: continue, change or stop.

## Interventions (anything that needed code or the founder)

| Date | What | Why the product could not do it | Follow-up (issue or phase) |
| ---- | ---- | ------------------------------- | -------------------------- |
|      |      |                                 |                            |

The exit condition is met when this table holds nothing that a configuration, a guide or a screen should have covered.
