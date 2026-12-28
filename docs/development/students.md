# Students, guardians and links (Phase 10)

Design and reasons: `docs/decisions/0009-student-guardian-identity.md`.

## What exists

| Where                                         | What                                                                                        |
| --------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `/admin/students`, `/new`, `/<id>`            | List with name search, add, view and edit; a student's guardians with link status and forms |
| `/admin/guardians`, `/new`, `/<id>`           | List with name search, add (optionally for a student), view and edit; linked students       |
| `src/modules/students/students.ts`            | list / get / create / update student                                                        |
| `src/modules/students/guardians.ts`           | list / get / create (optionally with a link) / update guardian                              |
| `src/modules/students/links.ts`               | link, edit details, verify, revoke, list links                                              |
| `src/modules/students/access.ts`              | `linkGrantsAccess`, `listStudentsGuardianMayAccess`, `guardianMayAccess` (used by Phase 19) |
| `src/modules/students/portal-access.ts`       | Guardian parent-portal login by email (19A.1, ADR-0024): create, read, revoke               |
| `src/lib/db/schema/students.ts`, `0007_*.sql` | tables, constraints, triggers (down path in `drizzle/down/`)                                |

## Trying it locally

1. `npm run db:migrate` then `npm run db:seed` (synthetic data only). Sign in as the owner.
2. Add a student, then **Add a new guardian for this student**. The link starts _Not verified. No access yet._
3. Open the link's **Verify** section, choose how you checked, and save. Now it reads _Verified. Has access._
4. **Revoke access** needs a reason. **Verify again and restore access** brings it back.

## Rules to keep

- A phone number is never a key. Do not add a unique index on it or search by it.
- Parent access comes from `linkGrantsAccess` only. Never from a phone number or a name.
- Every service takes an `AccessContext`; the institute comes from it. Do not accept an institute id from a form.
- Audit values hold ids and **field names**, never a name, phone or date of birth.
- Do not log error objects from these paths; use `safeErrorSummary`.
- Only all-branch staff see these records until Phase 11 adds enrollments (ADR-0009 §7).

## Tests

- `tests/integration/students.test.ts` (needs PostgreSQL): shared phone, many-to-many, unverified/revoked grant nothing, cross-institute,
  permissions, audit contents, database guards.
- `tests/unit/students/*`: validators, the access rule, and source checks on the screens and actions.

## Parent-portal access (Phase 19A.1, ADR-0024)

- Guardians sign in with **email + password**. Staff with `guardians.portal` (owner, principal; every branch) enter the
  email on the guardian page. The guardian gets a one-time setup link (the password-reset link) and chooses a password.
- For many at once: `guardian-access.ts` (Phase 112, ADR-0107, `guardians.onboard`). Logins are made without an email; the
  invitation is a separate step. "Invited" is read from the activity log, there is no column for it.
- Only a guardian with a verified, active link to a student can be given access. `guardians.membership_id` is the only
  link between a signed-in person and a guardian; never take a guardian or student id from a request.
- The account gets only the `parent` role. A removed membership is never reactivated.
- Setup emails are printed to the server console in local development only; production needs an email provider first.

## Parent portal reads (Phase 19A.2, ADR-0025)

- `src/modules/parent-portal` (`listMyChildren`, `getMyChild`, `getMyChildFees`) is the ONLY way parent pages read
  student data. It finds the guardian from `context.membershipId` and the children from verified links on every
  request. Never pass a guardian id, and use a student id from the browser only to pick from that list.
- `student_enrollments.visible_to_guardians` hides an enrollment from parents (`setEnrollmentGuardianVisibility`).
- Parent receipts (19B, ADR-0026): `listMyChildReceipts` (index) and `downloadMyChildReceipt`
  (`parent-portal/receipt-download.ts`, server-only, not in the index). Only that download may call
  `loadReceiptAfterAccessCheck`, and only after the list check.
- Parent pages are mobile-first cards; wrap names with `.text-wrap-name`. Hindi wording: see ADR-0026's bundle plan.

## Phase 47: student portal (ADR-0055)

| Where                                             | What                                                     |
| ------------------------------------------------- | -------------------------------------------------------- |
| `src/modules/students/student-portal-access.ts`   | Give or remove a student's login (`students.portal`)     |
| `src/modules/student-portal/`                     | `whoAmI`, timetable, homework, results, file links       |
| `src/modules/learning/student.ts`                 | Published items for a student's groups                   |
| `src/app/(student)/student/`                      | Home, timetable, homework, results, file and card routes |
| `src/app/(parent)/parent/children/[id]/timetable` | A child's timetable for a parent (young students)        |

Rules: start every student-portal read from `whoAmI`; never read fees there; student pages import only
`@/modules/student-portal` (unit test).
