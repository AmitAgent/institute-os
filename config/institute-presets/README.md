# Institute presets (Phase 66, ADR-0071)

Each file sets up a new institute: its board, languages, programs (school classes, sections and subjects, or coaching
subjects), the month its academic year starts and the education switches turned on at creation. They are loaded into
the `institute_presets` table with `npm run institute:presets`; `npm run institute:create` reads the table, never these
files. Changing a file and loading it again raises the preset's version; institutes already created keep what they got.

Rules (checked when loading): one or two languages from `en`, `hi`; at most 3 programs; school programs need classes
and sections; coaching programs have neither; at most 15 classes, 10 sections and 20 subjects; switches only from
`education.lessons`, `education.concepts`, `education.activities`, `education.practice`, `education.insights`,
`education.interventions`, each with the switch it needs. AI, message and sharing switches are the owner's decision
on the Features screen.
