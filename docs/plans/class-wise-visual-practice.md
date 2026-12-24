# Class-wise visual practice: implementation plan

Status: step 1 is built, except the check by hand on phones. Steps 2 to 4 are not built yet.

## Goal

Students from Nursery to Class 10 enjoy practising what their own class studies, with pictures and voice where needed.

## Already done

- Nursery to Class 10 preset and subjects per class (#88, ADR-0087).
- Activities can be assigned only from a class's subjects (#90).

Known limits: earlier assignments stay; a class with no subjects ticked allows all; timetable, syllabus, lessons
and homework do not follow class subjects yet.

## Rules

- One step per pull request. Practice only, class-wise; no open game library.
- No public ranks or leaderboards. A wrong answer gets a hint, not a penalty.
- No microphone or speech recognition for children.
- Never show or speak an expected answer before the app reveals it.

## Steps

### 1. Read aloud (no database change)

- [x] Speaker button per question, using the browser's `speechSynthesis`. No paid service, no new package.
- [x] Read prompt, then options; hint and feedback only when already visible.
- [x] Voice from the attempt's language (`hi-IN` or `en-IN`), including True/False labels.
- [x] Speak on tap; tap again to stop; stop on question change and on leaving the page.
- [x] Hide if unsupported; short message if no matching voice; handle `voiceschanged`.
- [x] Student and parent views; 44px target; accessible label; text in `src/lib/messages.ts`.
- [x] Tests: spoken text (no answer leak), language choice, unsupported browser.

Start in `src/components/education/practice-view.tsx` and `src/modules/education/practice.ts`.
Emojis are never spoken, so a counting question does not give away its count. Speech is a little slower than normal.

- [ ] Check by hand on Android and iPhone: Hindi, English, numbers, emojis.

### 2. Large tap buttons for Pre-primary

- [ ] Find how the practice view can learn the age band.
- [ ] Large buttons for multiple choice and true/false, for the Pre-primary band only.
- [ ] Existing institutes with age bands add the Pre-primary band by hand.

### 3. One picture per question

- [ ] Agree a design first: file storage, permissions, institute isolation, alt text, size limit, export and erasure.
- [ ] Optional image; questions without one work as before.

### 4. Stars

- [ ] Decide after trying steps 1 to 3. Shows the child's own progress only.

## Try it with children

Watch 5 to 10 children with an adult. Note whether they can use it alone, ask to play again, and can answer the same
ideas on paper.

## One-year outline (2027, adjust after each quarter)

| Quarter | Practice types                          | Classes            |
| ------- | --------------------------------------- | ------------------ |
| Jan–Mar | Tap the answer, match pairs             | Nursery to Class 1 |
| Apr–Jun | Sort, put in order                      | Classes 2–5        |
| Jul–Sep | Build a word or number, label a picture | Classes 6–8        |
| Oct–Dec | Story quest, quiz challenge             | Classes 9–10       |

## Before each pull request

Use Node 22. Run typecheck, lint, unit tests and the related database tests.
