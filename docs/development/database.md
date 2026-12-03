# Database workflow (Phase 03)

PostgreSQL 16, Drizzle ORM, SQL migrations in `drizzle/`. Conventions: `docs/decisions/0002-database-conventions.md`.
**Synthetic data only.** Never load real student, parent, staff or payment data into any development database.

## 1. Get a local database (pick one)

**Docker (recommended):**

```bash
docker compose up -d db
```

**Local install:** install PostgreSQL 16, then:

```sql
CREATE USER institute WITH PASSWORD 'institute_local' CREATEDB;
CREATE DATABASE institute_os OWNER institute;
```

**Shared managed dev database (optional):** a free-tier managed PostgreSQL project used only for synthetic data.
Free tiers can pause, delete inactive projects, limit connections and backups, so they are for development only,
not a production guarantee. Use a connection string with `sslmode=require`, set `APP_ENV=staging`, and set
`SEED_ALLOW_NON_LOCAL=true` if you want to seed it. `db:reset` never runs against a non-local database.

## 2. Configure

```bash
cp .env.example .env.local     # defaults match docker-compose.yml
npm ci
npm run db:migrate             # apply migrations
npm run db:seed                # synthetic seed, safe to repeat
```

## 3. Commands

| Command                                | What it does                                                                                                     |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `npm run db:generate -- --name=<name>` | Generate a migration from schema changes (no database needed). Review the SQL.                                   |
| `npm run db:migrate`                   | Apply pending migrations, then sync permission keys and role templates (add-only). Idempotent; never drops data. |
| `npm run db:seed`                      | Upsert synthetic seed rows. Refuses production and (by default) non-local databases.                             |
| `npm run db:reset`                     | **Destructive.** Empties the local DB, re-migrates, re-seeds. Local only.                                        |
| `npm run db:check`                     | Verify the migration history is consistent.                                                                      |
| `DATABASE_URL=... npm run test:db`     | Integration tests: builds a throwaway database from migrations, seeds twice, etc.                                |

## 4. Making a schema change

1. Edit `src/lib/db/schema/` (use helpers from `conventions.ts`).
2. `npm run db:generate -- --name=add_example`.
3. Review the generated SQL in `drizzle/`; add triggers/RLS/checks by hand if needed.
4. Write `drizzle/down/<same-name>.down.sql` with the reverse steps and a data-loss note.
5. `npm run db:migrate`, run the app, run `npm run test:db`.
6. Commit schema, migration, `drizzle/meta/*` and the down file together.

## 5. Rollback notes

- **Local:** `npm run db:reset` rebuilds from scratch.
- **Shared/production:** prefer a new corrective migration. To undo the latest migration by hand: run its
  `drizzle/down/*.down.sql`, then delete its row from `drizzle.__drizzle_migrations` so it can be re-applied.
  Take a backup first and read the data-loss note at the top of the down file.
- The baseline down path (`0000`) is tested in `tests/integration/migrations.test.ts`.

## 6. Production deployment note (not exercised yet)

Run `npm run db:migrate` as a deploy step before starting the new app version. `tsx` and the scripts are dev
dependencies today; when a production Postgres host is chosen (README §36.2, ADR-011) decide where migrations run
(CI deploy job or a one-off command) and record it in `docs/operations/`.

## Tenants in development (Phase 04)

`npm run db:seed` creates the pilot tenant `amit-coaching-hansi` (name, branding, settings; no contact details). `.env.example` sets `DEFAULT_TENANT_SLUG` so `http://localhost:3000` shows it. To try another tenant locally, insert one (`tenants` + `tenant_settings` + `tenant_branding`) and open `http://<slug>.localhost:3000`. See `docs/decisions/0003-tenant-resolution.md`.
