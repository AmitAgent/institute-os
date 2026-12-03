# Phase 05: Authentication

**Branch:** `phase/05-authentication`  
**Status:** [ ] Not started  [x] In progress  [ ] Complete  
**Depends on:** Phases 03 and 04.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Tenant config loads. Database workflow exists. Routes are not protected.

## Goal and user value
Staff can sign in and out securely, and protected routes reject anonymous visitors.

## Included scope
- Short proof of concept, then choose Better Auth or an equivalent maintained library. Record an ADR.
- Sign-in, sign-out, password hashing, session handling, password reset path.
- Initial owner created by a secure setup script (password from prompt or environment at run time, never in code).
- Route protection for `/admin`, `/parent`, `/student` and `/api/*` private endpoints.
- Rate limiting on sign-in and password reset.
- Identity model ADR: global `users` with per-tenant memberships (recommended, matches README §33.2).

## Excluded scope
- Roles and permissions (Phase 06).
- Parent OTP or phone login (decide in Phase 19).
- Social login, MFA (record as future).
- Production email provider. Use a development mailer that logs locally (assumption).

## Specification references
README §31, §32.1, §32.6, §33.2

## Database changes
- `users`, `sessions` and any tables required by the chosen auth library. Uniqueness on normalised email.

## Modules and files expected to change
- `src/modules/identity-access` (auth adapters), middleware, `scripts/create-owner`, sign-in pages

## Security and tenant isolation
- HTTP-only, same-site, secure cookies. CSRF protection for state-changing requests.
- No account enumeration in reset or sign-in messages.
- Do not log passwords or tokens.

## Test plan
- Anonymous access to every protected route returns redirect or 401.
- Wrong-password and rate-limit tests.
- Expired and signed-out session tests.
- Password reset token single-use and expiring.

## Acceptance criteria
- [x] Unauthenticated users cannot access protected routes.
- [x] Owner account exists only through the setup script.
- [x] Auth ADR accepted (ADR-0004).
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed. **Outstanding:** mobile and desktop visual check of /sign-in, /forgot-password, /reset-password, and the push/PR (done by the owner).

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
None. Production email sending may need a provider (free tier or paid).

## Git
`feat: add authentication and protected routes` on `phase/05-authentication`

## Questions and blockers
- Auth library choice. Email provider for password reset in production. Whether guardians use passwords or phone OTP.

## Handoff to the next phase
Phase 06 attaches tenant membership and permissions to the session.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
