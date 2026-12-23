# Pressure review (run before each release)

From ADR-0077. Walk through every student and parent screen changed in the release, on a phone, as a child of the
youngest age band would. Anything that creates pressure, confusion, boredom or shame is removed or changed before
release. Write the findings in ADR-0077 under "Pressure review findings", with the date and who took part.

## Checklist

- [ ] No streak, points, badge, rank, leaderboard, level or "lost reward" anywhere (the unit test
      `student-experience.test.ts` checks the schema and notification code; look at the screens too).
- [ ] No message says "you missed", "you are behind" or counts days without practice.
- [ ] No comparison with other children, and no class average shown to a child or a parent.
- [ ] Feedback names the mistake and a next step; no "wrong", no shame words (`practice-check.ts`).
- [ ] Retrying is always possible and never shows the earlier result first.
- [ ] Every optional thing (reflection, interests, creative task) says it is optional, and nothing is held back
      without it.
- [ ] Every activity can be done without a screen, and the route says how.
- [ ] Text is short, in plain words, readable at 200% zoom and with a screen reader; buttons are at least 44 px.
- [ ] Notifications respect quiet hours and caps; a parent can opt out of each type (Phase 73).
- [ ] Hindi text reads naturally to a child, not as a translation.

## Record

| Date | Release | Who took part | Findings | Changes made |
| ---- | ------- | ------------- | -------- | ------------ |
