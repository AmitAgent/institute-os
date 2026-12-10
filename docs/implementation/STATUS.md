# Implementation status

Update this file at the end of every working session.

```text
Current phase: 14 - Staff and teacher profiles (14A DONE on its branch; Phase 13 complete and merged as PR #27)
Current branch: phase/14a-staff-records (from main at d0ff0ac).
Roadmap: docs/implementation/EXECUTION_CHECKPOINTS.md has the checkpoint plan for ALL remaining phases and the session start and
  end procedure. Follow its "Ending a session" steps every time.
Completed in 14A: `staff` table (migration 0014: name, home branch, employment status active/on_leave/left, subject expertise,
  joining and leaving dates, optional link to a membership through a composite tenant key, one record per membership, archive,
  updated_at trigger; down path in drizzle/down/0014); src/modules/staff (create, update, archive, restore, list, get, own-profile
  lookup, branch options, linkable accounts, link and unlink; audit with field names only); screens /admin/staff (list, search,
  show archived), /new, /[staffId] (edit, account link, archive), /me, and a "My staff profile" link on the dashboard; Staff
  navigation entry behind staff.read; staff.read and staff.manage descriptions widened; ADR-0015; docs/development/staff.md.
Commands/tests run and results (this session, Node 22, local PostgreSQL 16): format:check clean; lint clean; typecheck clean;
  npm test 408 passed (24 new in tests/unit/staff.test.ts: validators, action boundaries, service permission order, error
  mapping, navigation); npm run test:db 403 passed (20 new in tests/integration/staff.test.ts, migrations test updated for 0014
  and its down path); drizzle-kit check fine; npm run build compiled (4 new /admin/staff routes).
Known bugs or incomplete work: NO page smoke check and NO manual mobile or desktop check this session (no browser, dev server not
  started). No dummy staff rows in the dev seed. A branch-limited person with staff.manage can list every linkable account in
  the institute (memberships are institute-wide; staff.manage is owner-only by default). Several earlier phases still list
  manual checks as outstanding (Gate G1).
Database migration status: 0000 to 0014.
Security/tenant-isolation checks: actions take no institute, user or permission from the form (unit test); services check the
  permission first; another institute's, an out-of-scope or a malformed id gives the same not-found (database tests); the
  database refuses a home branch or membership from another institute and a second record for one membership; a teacher
  without staff.read sees only the record linked to their own membership and cannot change it.
Next smallest task: open the pull request for 14A (merge-safe: all checks green), then 14B.1 (staff_assignments and
  teacher_assignments, canTeachGroup helper). 00A can be done at any time; 00B needs the meeting with Sir before 15A.1.
Do not do yet: teacher assignments and the canTeachGroup helper (14B.1), assignment screens (14B.2), payroll, leave and HR data.
```

## Phase log

| Phase | Status                 | Commit        | Date       | Notes                                                                              |
| ----- | ---------------------- | ------------- | ---------- | ---------------------------------------------------------------------------------- |
| 00    | Not started            |               |            |                                                                                    |
| 01    | Complete               | PR #2, #3     | 2026-12-03 | Single project layout (ADR-0001), npm, Node 22. CI green, merged to main           |
| 02    | Complete (merged)      | PR #4         | 2026-12-03 | Dev role switch is temporary until Phase 06. Manual UI checks outstanding          |
| 03    | Complete               | PR #5         | 2026-12-03 | Drizzle chosen over Prisma (ADR-0002). Baseline migration only                     |
| 04    | Complete (merged)      | PR #7         | 2026-12-03 | Host-based tenancy (ADR-0003), pilot tenant seeded, branded shell                  |
| 05    | Complete (merged)      | PR #8         | 2026-12-03 | Better Auth + Drizzle (ADR-0004), no self sign-up, global users                    |
| 06    | Complete (merged)      | PR #9         | 2026-12-03 | Memberships, roles, permissions, audit log (ADR-0005). Dev role switch removed     |
| 07    | Complete (merged)      | PR #10        | 2026-12-04 | Branches, programs, branch scope (ADR-0006). Pilot arrangement is seed data only   |
| 08    | Complete (merged)      | PR #11        | 2026-12-04 | Configurable public website, everything closed by default (ADR-0007)               |
| 09    | Complete (merged)      | PR #12        | 2026-12-05 | Public enquiry and staff list, rate limits without Redis (ADR-0008)                |
| 10    | Complete (merged)      | PR #14        | 2026-12-05 | Students, guardians, verified links (ADR-0009). Access = verified and not revoked  |
| 11    | Complete (merged)      | PR #15        | 2026-12-06 | Applications, duplicate review, admission numbers, enrollments (ADR-0010)          |
| 12    | Complete (merged)      | PR #17        | 2026-12-06 | Structure and seed (ADR-0011); screens, placement, copy sections (ADR-0012)        |
| 13    | Complete (merged)      | PR #18 to #27 | 2026-12-10 | Coaching courses, batches (ADR-0013); batch assignments, seats, screens (ADR-0014) |
| 14    | In progress (14A done) | next PR       | 2026-12-10 | Staff records, home-branch scope, account link (ADR-0015)                          |
