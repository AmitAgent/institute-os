# Operations: feature switches and monitoring

Phase 58, ADR-0063. Runbooks for people are in `docs/operations/`.

## Feature switches

- Table `institute_feature_flags`; module `src/modules/operations/feature-flags.ts`.
- Add a key: append it to `FEATURE_FLAG_KEYS` (`src/lib/db/schema/operations.ts`) with its base in
  `FEATURE_REQUIRES` if it builds on another, and its name and description in `messages.features.flags`.
- In a service: `await assertFeature(db, context.tenantId, "education.x")` before every write (throws
  `FeatureOffError`, shown by `screenFailureState`). In a page: `isFeatureEnabled` to show a “switched off” note
  instead of entry forms. Never delete or hide existing records because a switch is off.
- Owner screen: `/admin/features` (`features.manage`).

## Monitoring

- `recordHeartbeat(db, "cron.jobs" | "worker.render", counts)` — never throws. Add a key in `HEARTBEAT_KEYS` and
  the table's CHECK (new migration) for a new background process.
- `checkSystemHealth(db)` for the provider (`npm run ops:check`, `/api/health` with the bearer);
  `getInstituteHealth(db, context)` for the owner. Limits in `HEALTH_LIMITS`.
- `src/instrumentation.ts` logs one scrubbed JSON line per server error. Never log an error object: database errors
  carry SQL parameters.

## Tests

`tests/integration/phase58.test.ts`: off by default, owner only, dependency rules, actual member and audit, tenant
isolation, malformed key refused by the database, heartbeat alerts, queue counts per institute without content.
