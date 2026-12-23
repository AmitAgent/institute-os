# ADR-0072: Protect attendance and absence messages before the continuity work

- **Status:** Accepted
- **Date:** 2026-12-23
- **Builds on:** ADR-0027 (attendance), ADR-0047 (absence alerts), ADR-0063 (feature switches)
- **Vision:** `docs/vision/student-learning-continuity.md`, Phase 0

## Context

Phases 68 to 73 add a student card to the register, a learning history, a growth profile and more. The register is
the most used screen in the product, and the absence message is what families notice first when it breaks. Before any
of that work, the current behaviour must be written down and pinned by tests, with a baseline for speed and a way back.

## Decision

1. **The contract** is `docs/development/attendance-contract.md`: register flow and order (by full name, then
   enrollment; the admission number is shown, there is no roll number), corrections, the absence flow in its three
   modes, recipients and idempotency, parent views, and the exact point where the card attaches (a separate route read
   after the register is on screen; the marking and absence code is not touched).
2. **The regression suite** is the existing Phase 20 attendance, Phase 21 parent and Phase 39 absence tests plus
   `tests/integration/phase67.test.ts` (order and the sheet's fields). `tests/unit/attendance-contract.test.ts` fails if
   any of them is removed, renamed or skipped, or if the absence entry points or the idempotency key change. Every
   continuity phase keeps the suite green.
3. **Baseline:** `npm run attendance:timing` gives the median and 90th-percentile time from opening to submitting a
   register by group size, from real use; `docs/operations/attendance-baseline.md` also records a timed manual run on a
   phone and a desktop. A rise of more than 10% in the median with the card on counts as meaningful.
4. **Rollback:** every continuity feature is additive and behind a switch, off by default. The tag
   `checkpoint/before-phase-68` marks the last commit before card code. A backup restore drill (ADR-0061) is confirmed
   on Getting started before Phase 68 is switched on for an institute.

## Consequences

- Changing the register order or the sheet's fields now needs a deliberate change to the contract and its tests.
- The timing from real use includes the teacher's pauses; the manual run is the cleaner comparison.
