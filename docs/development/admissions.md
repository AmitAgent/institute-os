# Admission enquiry (Phase 09)

Decisions: `docs/decisions/0008-admission-enquiry.md`.

| Where                    | What                                                                           |
| ------------------------ | ------------------------------------------------------------------------------ |
| `/admissions`            | Short intro with a button to the form                                          |
| `/admissions/enquiry`    | The public form (server action `submitEnquiryAction`)                          |
| `/admin/admissions`      | Staff list: status filter, 25 per page, newest first (needs `admissions.read`) |
| `/admin/admissions/<id>` | Detail and status change (change needs `admissions.manage`)                    |

## Code map

- `src/modules/admissions/public-submit.ts`: the only public write path. Order: honeypot, address and institute limits, validation, phone limit, interest lookup, insert.
- `rate-limit.ts` and `visitor.ts`: atomic fixed-window counters and keyed hashing. `constants.ts` holds every limit.
- `staff.ts`: list, detail, status change (permission, branch scope, audit).
- Tests: `tests/integration/admissions.test.ts` (database), `tests/unit/admissions/`, and the "public server actions" block in `permission-enforcement.test.ts`.

## Rules to keep

- Never log the error object from the public path (use `safeErrorSummary`), and never put names, phones or messages in logs or audit rows.
- Never take the institute from the form.
- Public files must not import staff, sign-in or audit code (`boundaries.test.ts`).

## Trying it locally

Publish a program and branch in `/admin/public-site`, open `/admissions/enquiry`, send one, then sign in as the owner and open `/admin/admissions`.

## Applications and enrollments (Phase 11, ADR-0010)

Flow: enquiry (or office walk-in) -> application -> duplicate review -> branch and program -> documents checklist -> submit -> approve (if required)
-> activate -> enrollment. See `docs/decisions/0010-admissions-enrollment.md` for every rule.

| Route                                 | What it is                                                                   |
| ------------------------------------- | ---------------------------------------------------------------------------- |
| `/admin/admissions/applications`      | List with status filter (needs `admissions.read`)                            |
| `/admin/admissions/applications/new`  | Start one at the office (needs `admissions.manage`)                          |
| `/admin/admissions/applications/<id>` | Details, branch and program, duplicate review, checklist, next step          |
| `/admin/admissions/<enquiryId>`       | "Start an application" copies the enquiry into a new application             |
| `/admin/students/<id>`                | Admission number and enrollments, with status changes (`enrollments.manage`) |

Code map: `applications.ts` (read, create, convert, edit, choose branch-program, withdraw), `application-duplicates.ts`, `application-documents.ts`,
`application-workflow.ts` (submit, approve, reject, activate), `scope.ts`; in `src/modules/students`: `enrollments.ts`, `admission-number.ts`.
Tests: `tests/integration/enrollment.test.ts` (database), `tests/unit/admissions/applications.test.ts`.

Rules to keep: activation is the only place a student is created from an application; never match or merge on a phone number; take admission numbers
only through `issueAdmissionNumber` inside the transaction that stores them; never move an enrollment, change its status without a history row;
keep error logging in `src/app/(admin)/admin/admissions/applications/failure.ts` (the admissions module itself must never log).

Approval policy: `tenant_settings.admission_approval_required` (default true). To switch it off for an institute (there is no screen yet):
`update tenant_settings set admission_approval_required = false where tenant_id = '<id>';`
