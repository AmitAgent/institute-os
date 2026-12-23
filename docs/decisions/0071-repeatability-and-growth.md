# ADR-0071: Repeatability and growth

- **Status:** Accepted
- **Date:** 2026-12-23
- **Builds on:** ADR-0063 (go-live gate, onboarding runbook), ADR-0062 (maintenance charge), ADR-0060 (in-app help),
  ADR-0065 (resource references and authorised use), ADR-0070 (impact pilot), ADR-0061 (data safety)
- **Vision:** `docs/vision/education-impact.md`, Phase F

## Context

The pilot institute was set up by hand: `npm run db:seed` holds its arrangement in code, and the founder did the rest.
A second institute must be adoptable without a custom rewrite or constant founder help. The roadmap asks for: a
creation command that sets boards, classes, subjects, languages and education switches from configuration tables;
an onboarding checklist; cost monitoring against the owner's cap; training and a recorded support path; reusable,
permission-aware resources that carry no personal data; a second-institute pilot checklist.

Phase 55 (one database per institute) is not built: institutes share one database separated by `tenant_id`.
`institute:create` therefore creates an institute in that database. When Phase 55 lands it adds the database and role
steps in front of the same provisioning.

## Decision

1. **Presets are configuration (migration 0077).** Table `institute_presets` (key, name, board, version, config
   jsonb), platform-wide, loaded from `config/institute-presets/*.json` by `npm run institute:presets`. A file is
   checked before anything is stored (languages from `en`/`hi`, at most 3 programs, school programs with classes and
   sections, coaching without, names without angle brackets, switches only from lessons, concepts, activities,
   practice, insights and interventions, each with the one it needs). A changed preset goes up one version; presets
   are never deleted (trigger). Shipped: CBSE, ICSE, Haryana Board, Bihar Board, CBSE school with coaching.
2. **`npm run institute:create`** (`scripts/lib/provision-institute.ts`): institute (slug, name, optional domain),
   settings with the preset's language, branding, role templates, the first owner (login created if missing, password
   never an argument), one branch offering the preset's programs, the academic year, classes, sections, subjects, the
   preset's switches (recorded as changed by the owner, audited) and `institute_profiles` (preset, version, board,
   languages; frozen by trigger). It lives with the scripts because it works without a signed-in person, which only
   scripts may (the unchecked membership store). Re-running finishes a half-made institute and refuses a finished one
   or a slug or domain of another institute. AI, messages to families, sharing and the impact pilot are never switched
   on by a preset: those are the owner's decisions.
3. **Getting started** (`/admin/onboarding`, `features.manage`): eight steps worked out from records (classes and
   subjects, at least two active staff, students, a published timetable slot, syllabus units, guardians with at least
   one message switched on) or confirmed by the owner with a note (backups restored in a drill, staff trained) in the
   append-only `onboarding_confirmations`. Each step links to its screen.
4. **Running costs** (`/admin/costs`, `maintenance.view`, owner only): six calendar months (institute time zone) of
   lesson and activity AI and assistant cost, answers and refusals against the two monthly caps; WhatsApp and email
   messages sent and online payments, as counts, under "paid separately" next to the maintenance charge (linked both
   ways). `npm run costs` gives the provider every institute and exits 1 at 90% of a cap this month.
5. **Support** (`/admin/support`): `support.request` (every staff role) sends a request with a topic, subject, text
   and optional screen path; at most 10 per person per day (advisory lock). Staff see their own; `support.view_all`
   (owner) sees all. The provider lists and answers with `npm run support`; the question never changes, an answered
   request is not reopened, closed is final (trigger). Every step is audited.
6. **Training:** `docs/training/` teacher (10 minutes), owner and parent guides in English and Hindi. Every admin
   screen, education ones included, already has an in-app help article (the screen registry requires a help topic, and
   a test requires both languages); the four new screens add `onboarding`, `costs`, `support` and `library`.
7. **Shared library** (`education.sharing`, needs `education.concepts`, off by default): a teacher with
   `resources.share` shares their own published worksheet, video link or note whose authorised use is
   `teacher_authored` or `open_licence` (textbooks never). `shared_resources` keeps a copy of title, board, subject
   name, text and link with its authorised use; never the file, learning item, teacher's name or institute (the source
   columns exist only to withdraw it and are never selected for readers). Before sharing, the text is checked against
   the institute's students, guardians, staff and members (full names of two words or more, any case or spacing),
   admission numbers, email addresses and numbers of ten digits or more; any match refuses it. Withdrawing is the only
   change (trigger). Readers (with the switch on) see only the material and copy it as a **draft** reference with
   no authorised use, to check and publish under their own rules.
8. **Second institute:** `docs/operations/second-institute-pilot.md`; a pilot ends with the Phase 65 report and a
   table of every founder intervention.

## Consequences and limits

- Single-word names are not matched (too many ordinary words); the share screen tells the teacher to read what they
  share. A name written differently (initials, a nickname) is not caught.
- Costs are counts for WhatsApp and the gateway: their rates differ by provider and change; the institute checks them
  against its own bills.
- Presets cover school and coaching structure only; fee heads, courses and batches stay manual (they differ too much
  between institutes to be useful defaults).

## Release gate

- [x] A new institute is created and onboarded by command and configuration only (integration test from the shipped
      files).
- [x] A shared resource never exposes tenant data (integration and unit tests: names, guardians, phone, email,
      admission numbers, the library's fields, withdrawn items, switch off).
- [ ] Exit: another institute adopts the product without a custom rewrite or constant founder intervention
      (`docs/operations/second-institute-pilot.md`).
