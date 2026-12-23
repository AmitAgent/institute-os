# Growth rubrics (Phase 70, ADR-0075)

Default stage rubrics for the growth profile, loaded into an institute with `npm run growth:rubrics -- --tenant <slug>`
or the "Load the default rubrics" button on Growth profile → Rubrics. Loading adds what is missing and never changes a
rubric or dimension the institute already has (teachers may have reworded it).

- `levels` are short descriptive words, never numbers, and at most five. The early-years rubric (and classes 1 to 2)
  has none: only notes, observations and work samples. The database refuses levels on an early-years rubric.
- Each dimension says what it means (`meaning`) and what evidence supports it (`evidenceHint`), so a teacher can explain it.
- Dimension keys come from a fixed list: understanding, application, reasoning, expression, curiosity, persistence,
  collaboration, growth_over_time. Include a dimension only where the stage's evidence supports it.

Edit these with teachers; a test checks every file.
