# ADR-0064: Teacher daily lesson record — original note, reviewed concepts, explicit syllabus tick

- **Status:** Accepted
- **Date:** 2026-12-19
- **Builds on:** ADR-0016 (teacher scope), ADR-0031 (timetable, syllabus, lesson progress), ADR-0052 (substitutes),
  ADR-0054 (Command Centre), ADR-0056 and ADR-0060 (assistant), ADR-0063 (feature switches)
- **Vision:** `docs/vision/education-impact.md`, Phase B

## Context

Teachers already plan syllabus units and set progress (`lesson_progress`), but nothing records what was actually
taught each day. A record is only useful if it takes about 30 seconds on a phone, keeps the teacher's own words, and
lets AI help without AI ever becoming the official record.

## Decision

1. **Tables (migration 0069).**
   - `lesson_records`: teacher (staff), class section **or** coaching batch, subject, `taught_on`, optional timetable
     slot and syllabus unit, `original_note` exactly as typed (≤ 2,000 characters), language (`en`, `hi`,
     `hinglish`), status `draft → confirmed → corrected`, `version`, who confirmed; plus a coordinator's “seen” with
     a comment. One record per period and day (unique slot and date).
   - `lesson_record_versions`: the earlier note, language and unit of a corrected record, the reason and who
     corrected it. Never changes.
   - `lesson_concepts`: the concepts of one record version, with `source` (`teacher`, `ai_draft`) and
     `review_status` (`pending`, `accepted`, `rejected`). A teacher's own concept is accepted when written; an AI
     suggestion is pending until the teacher accepts (possibly edited) or rejects it.
   - `concepts`: the institute's concepts per subject, made only from accepted lesson concepts when a record is
     confirmed (matched by title within the subject). Phase 60 hangs objectives and prerequisites on it.
   - `education_ai_budgets`, `education_ai_usage`: the education AI budget and its usage log (counts and cost only),
     apart from the assistant's and CarryON's.
2. **The database enforces the record.** Guard triggers: a record starts as a draft; teacher, group, subject, day and
   slot never change; after confirming, the note, language and unit change only as a correction (`version + 1`,
   status `corrected`, the earlier version saved first); a record cannot be confirmed while a concept of its current
   version is pending; reviewed concepts never change; records, versions and concepts are never deleted (a draft's
   concepts may be). CHECKs tie `source`, `review_status` and the reviewer together: a teacher concept is always
   accepted, only accepted concepts link to the concept list.
3. **Who may record.** `lessons.record` (teacher template) and either `canTeachGroup` for the group **and subject** on
   the taught day, or a substitute assignment for that group (and subject, if set) whose dates include the day and
   whose leave is still approved. Records are for today or up to 7 days back, never the future. Only the teacher who
   wrote a record edits, confirms or corrects it.
4. **Who may read.** `lessons.read` (principal, coordinators) in their branches; a teacher reads their own records and
   those of groups they teach. `lessons.review` marks a confirmed record as seen with a comment; it never edits it.
5. **Syllabus progress only on the explicit tick.** Confirming offers “no change”, “in progress” or “completed” when
   the record has a unit; only a tick calls the existing `recordLessonProgress` service, which checks
   `syllabus.progress` and the subject teacher again (a substitute's tick is refused and the lesson stays confirmed).
6. **“Structure my note” (AI).** Needs `education.lessons` and `education.ai` on and budget left. The request carries
   the subject's name, its unit titles and the note with the group's student names (each word of at least 3
   letters), phone-like numbers and email addresses replaced; the note is quoted as data. The answer must be JSON;
   items with markup, empty or over-long titles, or repeats are dropped; at most 8 suggestions, 10 concepts a
   record. Suggestions are saved as `ai_draft` / `pending` beside the untouched original note.
7. **Budget.** `runEducationModel`: same pattern as ADR-0036 and ADR-0056 (lock the budget row, reserve the worst
   case, block when over, finish with the real cost). No budget, over budget, provider off or failed: a clear
   message and the teacher continues by hand.
8. **Visibility.** Feature switch `education.lessons` (off by default): when off, recording and AI are refused and
   the pages say so; records stay readable. Command Centre tile “Lessons not recorded today”: periods with a
   subject and a teacher today, per teacher, against confirmed records for that period (counts only, no score;
   needs `lessons.read`). Assistant tools `lessonsToday` and `coverageSummary` call the same services with the
   asker's access and never show a note.
9. **Browser speech-to-text.** “Speak instead” appears only where the browser has the Web Speech API; words are
   typed into the box. No audio reaches Institute OS (the browser's own speech service handles it; the help says so).

## Release gate (vision §20)

- [x] Intended user completes the workflow: record, structure, review, confirm, tick, correct (integration tests).
- [x] Allowed and forbidden roles: own group only, wrong subject, accountant, another teacher, other branch, other
      institute; substitute on covered date only.
- [x] Tenant isolation tested.
- [ ] Mobile and low-bandwidth checked on a real phone (entry time to be measured in Phase 65).
- [x] Accessibility: labelled fields, text status, buttons at least 44 px, speech optional.
- [x] Monitoring and support: errors logged by kind only; help articles in Hindi and English.
- [x] AI content reviewed by the teacher before it counts; the request is checked in tests for student data.
- [x] Cost: education AI budget with a hard stop, shown on the Features page.

## Consequences

- Existing institutes' teacher, principal and coordinator roles do not gain the new permissions automatically (only
  the owner role does, ADR-0005); the owner adds them under roles, or new institutes get them from the templates.
- A lesson without a period (`timetable_slot_id` null) is allowed, so the Command Centre count only credits records
  made from the period itself.
- Names shorter than 3 letters are not redacted (they would remove ordinary words); the system prompt also forbids
  names, and nothing from the answer is used until a teacher accepts it.
