# Authentication (Phase 05)

Decisions and limits: `docs/decisions/0004-authentication.md`.

## Set up locally

```bash
# .env.local needs a throwaway secret of 32+ characters:
#   AUTH_SECRET="$(openssl rand -base64 32)"
npm run db:migrate
npm run create-owner -- --email owner@example.test --name "Test Owner" --tenant amit-coaching-hansi   # asks for the password (hidden)
npm run dev                                                              # open http://localhost:3000/sign-in
```

For a non-interactive run set `OWNER_PASSWORD` for that command only. Never put a real password in a file, a
script or a command-line argument. Use synthetic addresses in development.

**Password reset locally:** open `/forgot-password`, submit the owner's email, and copy the link printed in the
`npm run dev` console (the development mailer). It works once and expires after an hour.

## Commands and tests

| What                                                | How                                                                                   |
| --------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Unit tests (middleware, redirects, env, mailers)    | `npm test`                                                                            |
| Sign-in, rate limit, reset, CSRF against PostgreSQL | `DATABASE_URL=... npm run test:db` (needs `AUTH_SECRET` unset: tests bring their own) |

## Adding a protected page or endpoint

Since Phase 06 a session is **not** enough. Use `requirePermission()` and friends from
`src/modules/identity-access/context.ts`. See `docs/development/access-control.md`.

- A deliberately public endpoint must be added to `PUBLIC_API_PREFIXES` in
  `src/modules/identity-access/routes.ts` and needs its own rate limit.
- `requireSession()` / `requireApiSession()` remain for session-only needs (for example the `/no-access` page).
