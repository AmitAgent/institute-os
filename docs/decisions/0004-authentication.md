# ADR-0004: Authentication and identity model

> **Update (Phase 06):** memberships and permission checks are now in place. See ADR-0005. `create-owner` now also
> attaches the owner membership and role, and `requirePermission()` replaced `requireSession()` on portal pages.

> **Update (ADR-0099, 2026-12-25):** every institute works on its own domain, reset links open on that domain, and Resend
> sends the email. This replaces the open points about the email provider and “One public URL per deployment” below.

**Status:** Accepted (Phase 05)
**Date:** 2026-12-03

## Context

Staff must sign in and out securely and anonymous visitors must be turned away from `/admin`, `/parent`,
`/student` and private `/api/*` (README §31, §32.6, §33.2). The brief asks for a short proof of concept,
then a choice between Better Auth and an equivalent maintained library.

## Decision

1. **Library: Better Auth 1.7.29 with the Drizzle adapter** (email + password only). Proof of concept result:
   it runs on the existing Next.js 15 / Drizzle / PostgreSQL stack without a second runtime, its tables map onto
   ADR-0002 conventions (uuid ids, `timestamptz`, `set_updated_at` triggers), and every Phase 05 requirement is
   covered by configuration and verified by tests: scrypt password hashing, HTTP-only cookies, origin/CSRF checks,
   single-use expiring reset tokens, database-backed rate limits. Alternatives (Auth.js, Lucia-style hand-rolled
   sessions) would have meant writing more security-sensitive code ourselves.
2. **Identity model: global `users` + per-tenant memberships** (README §33.2). `users`, `sessions`, `accounts`,
   `verifications`, `rate_limits` carry **no `tenant_id`**. One person has one login. Which institute(s) a user
   may act in is decided by `tenant_memberships`, added in Phase 06.
   - **Until Phase 06 a signed-in user has no tenant authority.** "Signed in" only means "may open the
     placeholder portals". No page or endpoint may expose tenant data on the strength of a session alone.
     Phase 06 must attach membership to the session and check it in `requireSession()` / `requireApiSession()`.
3. **No self sign-up.** `emailAndPassword.disableSignUp` is on. The only way to create an account is
   `npm run create-owner` (password from a hidden prompt or `OWNER_PASSWORD` for one run, never an argument, never
   in code). The script refuses an existing email and does not change existing accounts. Staff invitations are Phase 06.
4. **Email is normalised** (trimmed, lowercase) before storage; a CHECK constraint and a unique index make the
   database enforce it, independent of the library.
5. **Password policy:** 10 to 128 characters, no composition rules (`password-policy.ts`, shared by the library
   config, the reset form and the setup script).
6. **Sessions:** random opaque token in an HTTP-only, `SameSite=Lax` cookie, `Secure` whenever `AUTH_BASE_URL` is https.
   Lifetime 7 days, refreshed at most daily. Sessions are server-side rows, so sign-out and password reset
   really end them (reset revokes all sessions of the user).
7. **CSRF:** the library's origin check is switched on explicitly (`disableCSRFCheck: false`,
   `disableOriginCheck: false`), because it silently defaults to off under test runners. State-changing requests
   must come from a trusted origin: `AUTH_BASE_URL` plus `https://<domain>` and `https://www.<domain>` for every
   active tenant (`tenants.primary_domain`, read from the database, never from the browser). `localhost` origins are
   trusted only when `APP_ENV` is `local` or `test`.
8. **Password reset:** token valid for 1 hour, single use, requests and answers identical for known and unknown
   addresses (no enumeration), sessions revoked on success. Email goes through a `Mailer` interface. Phase 05 ships a
   **development mailer that prints the link to the server console in `local`/`test` only**. In staging/production
   without a provider the unconfigured mailer sends nothing and logs no address or token. **Choosing a real email
   provider is an open decision** (free tier vs paid); until then password reset cannot deliver mail in production.
9. **Rate limiting** (counters in PostgreSQL, shared by all processes, no Redis): sign-in 10 per 5 minutes, reset request
   5 per hour, reset submit 10 per 15 minutes, 100 per minute overall, per client IP.
10. **Route protection in three layers** (`routes.ts` is the single source of truth):
    - _Middleware_ (edge): cookie **presence** only. Portal pages redirect to `/sign-in?next=...`; any `/api/*` that is
      not on `PUBLIC_API_PREFIXES` (today only `/api/auth`) gets `401`. New API routes are therefore private by default.
    - _Layouts and pages_ call `requireSession()` (database-validated). Layouts do not re-run on client-side
      navigation, so every page does too; `tests/unit/identity-access/protected-pages.test.ts` fails if one forgets.
    - _Route handlers_ call `requireApiSession(request)`. `/api/session` is the reference example.
11. **Open redirects:** the post-sign-in `next` value must be a same-site relative path (`safeNextPath`).

## Consequences and risks

- **Client IP trust.** Rate limiting keys on `X-Forwarded-For`. That is correct only if Hostinger's proxy sets it and
  clients cannot spoof it. Verify on the first deployment (same class of check as the `Host` header in ADR-0003).
  Staff sharing one office network also share a limit; 10 sign-ins per 5 minutes was chosen with that in mind.
- **No per-account lockout** yet, only per-IP throttling. A slow distributed guessing attack is not stopped. Add
  per-account throttling or MFA before the first real deployment of finance features (README §31.1).
- **One public URL per deployment.** `AUTH_BASE_URL` is a single value, so password reset links point at it. A second
  tenant with its own domain needs per-host base URLs (Better Auth supports an allowed-hosts list) before launch.
- **Cookies are per host.** Each tenant domain has its own session; signing in on one institute does not sign you in on another.
- **Edge bundle:** `better-auth/cookies` pulls a JWT library into the edge runtime and warns on build, so the middleware
  checks the two known cookie names itself (`SESSION_COOKIE_NAMES`). If the library changes its cookie names, the
  middleware tests and the end-to-end check will show it.
- Library upgrades touch security behaviour. Pin the exact version (done) and re-run `npm run test:db` when upgrading.

## Future (recorded, not built)

MFA, social login, parent phone/OTP login (decided in Phase 19), a production email provider, account lockout,
a "your sessions" screen, `RLS` together with Phase 06.
