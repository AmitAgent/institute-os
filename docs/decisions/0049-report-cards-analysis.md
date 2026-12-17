# ADR-0049: Report cards and result analysis

- **Status:** Accepted
- **Date:** 2026-12-17
- **Builds on:** ADR-0048 (result publications), ADR-0030 (private files), ADR-0022 (receipt PDF)

## Context

Results reach parents as published versions (ADR-0048). Institutes also hand out a printed report card per exam or per
term, and staff want to compare sections and batches and follow a student across tests. Both must use only what was
published, never marks still in review.

## Decision

1. **Source.** A report card and the analysis read only `result_publication_students` rows of CURRENT versions
   (published or corrected). The database refuses a `report_cards` row that names a version that is not current, or
   that does not include the student (`report_cards_published_only`).
2. **Cards.** A card is for one examination, or for a term: `report_card_templates` (name, 1–12 examinations of one
   program with the same kind and grade scale, remark on or off, attendance dates). Printed: institute header and logo
   (a PNG or JPEG under `/public`, from branding), student and admission number, class or batch, subjects ×
   examinations, total, percentage and grade (the examination's own for one exam; the scale's band for a term), term
   attendance (present and late count as attended, leave is left out, submitted registers only), the teacher's remark,
   and signature lines. A missing mark prints “—” and the card has no total; never zero. Hindi names use the receipt
   fonts (`src/lib/pdf/writer.ts`, shared with receipts).
3. **Generation.** Per section or batch (`exams.report_cards`: owner and principal). Students without a published
   result for every examination of the card wait (`not_published`). Each card is rendered on the server, stored
   privately through the files module (purpose `report_card`, `tenants/<id>/report_card/...`) and recorded in
   `report_cards` with its version, file, SHA-256 and the result versions printed. A card whose results and remark have
   not changed is left alone unless “Generate all again” is used. Cards are never changed or deleted (trigger);
   versions follow one another (trigger). Each card is its own transaction.
4. **Preview and download.** One student's card can be previewed (rendered, not stored). “Download all” builds a zip
   of each student's latest card in memory (`src/lib/zip.ts`, stored entries, no new dependency). A single stored card
   opens through a five-minute signed link (`signedFileLink`, audited `file.downloaded`).
5. **Remarks.** `report_card_remarks`: one per card and student. Oversight staff, or a teacher with `exams.enter` who
   teaches the group. Printed the next time the card is generated; the audit log records that a remark was saved and
   its length, not its text.
6. **Parents.** The Results page lists each enrollment's latest card of each kind, only while every result version it
   printed is still current: a withdrawn or corrected result takes the old card away until a new one is generated.
   The download goes through the child access layer (verified link sharing results) and a five-minute link.
7. **Analysis.** Per examination: for each section or batch, per subject average (as a percentage of the maximum),
   highest, lowest, pass % (of students with a mark), absent and missing counts; the groups side by side and all
   together. Per student: published results across examinations, oldest first, with the group's average. Oversight
   staff see their branches; a teacher sees only the sections and batches they teach.

## Consequences

- Stored PDFs stay in the bucket when results change; only the latest card that matches current results is offered.
- Generation is synchronous in the request (a class of 60 renders in a few seconds); a background job can take it over
  if classes grow.
- Migration 0056 (adds `report_card` to `stored_files.purpose`); down path `drizzle/down/0056_report_cards.down.sql`.
