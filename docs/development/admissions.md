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
