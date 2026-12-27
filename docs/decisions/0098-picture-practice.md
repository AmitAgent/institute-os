# ADR-0098: Picture practice for Nursery to UKG

- **Status:** Accepted
- **Date:** 2026-12-24
- **Builds on:** ADR-0066 (learning activities), ADR-0067 (student practice)

## Context

Practice was text, radio buttons and a separate Save button. Children in Nursery, LKG and UKG cannot read yet.

## Decision

1. A question and each of its options may carry a `Picture:` line in the authoring format, for example
   `Picture: 2 red balloons, 3 blue balloons`. The words are checked when the teacher saves.
2. The pictures are a fixed set drawn in code (`pictures.ts`). The same paths draw the screen and the printed
   worksheet. No uploads, image files or outside requests, so nothing to license, host or moderate.
3. A choice or true/false question with a picture is answered with one tap. Each tile is a submit button, so it saves
   on the server without script, like every other practice step.
4. The read-aloud button that every practice question has reads picture questions too. It is an extra: practice works
   without it.
5. The ADR-0067 rules stay: server-side checking, reviewed feedback only, no points, ranks or timers.
6. Content is JSON with two new optional fields (`picture`, `optionPictures`), so there is no migration and activities
   already published do not change.
7. Samples for the three classes can start a draft. A teacher still reviews, approves and publishes it. The demo at
   `/dev/picture-practice` runs them on the real screens; it saves nothing and is a 404 unless `APP_ENV` is `local` or `test`.

## Consequences

- A new picture is a code change. AI drafting does not write `Picture:` lines.
- An institute needs an age band for these classes (Age bands page) before it can publish to them.
- Not done: trying it with children on a real phone.
