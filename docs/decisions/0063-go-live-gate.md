# ADR-0063: Go-live gate — feature switches, monitoring and the operations runbooks

- **Status:** Accepted (code); the gate itself is **not signed** (see `docs/implementation/STATUS.md`, “Go-live gate”)
- **Date:** 2026-12-19
- **Builds on:** ADR-0005 (permissions), ADR-0032 (background jobs), ADR-0061 (data safety), ADR-0062 (maintenance)
- **Vision:** `docs/vision/education-impact.md`, Phase A (trustworthy foundation)

## Context

The education layer (Phases 59 to 66) works with what children learn. Before any of it touches real student data the
institute must be able to run safely: know when something breaks, know what to do when it does, know who owns the
data, and switch any new feature off without losing records. Much of the gate is people's work (a phone in hand, a
restore drill, two signatures); this ADR covers what the code provides and records what stays open.

## Decision

1. **Feature switches.** Table `institute_feature_flags` (migration 0068): institute, key, enabled, the actual member
   who changed it and when; primary key (institute, key); the key's shape is checked by the database. No row means
   off. Keys today: `education.lessons`, `education.ai`, `education.concepts`, `education.resource_processing`,
   `education.activities`. A feature that builds on another (`FEATURE_REQUIRES`) cannot be switched on before it, and
   switching a base off switches its dependants off in the same transaction (an advisory lock per institute stops two
   owners racing). Every change is audit-logged. Services call `assertFeature` before writes (`FeatureOffError`) and
   pages hide entry points with `isFeatureEnabled`. Switching off never deletes or hides recorded history from people
   who may already read it.
2. **Owner screen `/admin/features`** needs the new owner-only permission `features.manage` across all branches. It
   shows each switch with who changed it, and the institute's own system health.
3. **Monitoring.**
   - `GET /api/health`: anonymous callers get `{"status":"ok"}` without touching the database (uptime monitors call it
     every minute, so it needs no rate limit); with the `CRON_SECRET` bearer it pings the database and returns
     heartbeats, queue counts and alert codes, 503 on any alert.
   - Table `ops_heartbeats` (one row per process, not per institute): the cron job runner and the render worker's
     claim route write their heartbeat; a heartbeat write never breaks the work.
   - `npm run ops:check` (provider): prints heartbeats, overdue and failed messages, abandoned renders; exits 1 on any
     alert so cron can mail the provider and the owner. Limits in `HEALTH_LIMITS`.
   - Error tracking: `src/instrumentation.ts` `onRequestError` writes one JSON line per server error with the route,
     error kind, PostgreSQL code and digest only, never the message or values (database errors carry SQL parameters).
     The host's log alert counts `"kind":"request_error"` lines. A hosted error tracker may replace this later, only
     with the same scrubbing.
4. **Runbooks** in `docs/operations/`: `incident-response.md`, `data-ownership.md`, `institute-onboarding.md`,
   `monitoring.md`, `baseline-measurements.md`; the manual check list in `docs/manual-tests/go-live-checklist.md`.

## Open items consciously deferred (to be accepted or closed by the owner and provider when signing)

| Item (roadmap phase)                                        | State on 2026-12-19                         | Proposed handling                                                                              |
| ----------------------------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Restore drill repeated monthly (53)                         | First drill passed 2026-12-18, local only   | Repeat on the real server before go-live; then monthly                                         |
| Backup key, off-site bucket, cron (53)                      | Not set up                                  | Must be done before go-live: not deferrable                                                    |
| Database roles `app_rw` / `migrator` / `backup_reader` (54) | Built (`db:roles`, ADR-0083); not on server | Must be done before go-live (checklist S3)                                                     |
| Firewall, TLS, secrets rotation runbook (54)                | Runbook written; TLS enforced in code       | Must be done before go-live (checklist S7–S9)                                                  |
| One database per institute (55)                             | Not built                                   | Defer while there is one institute; required before the second                                 |
| Row-level security (56)                                     | Not built                                   | Defer for the single-institute pilot; `tenant_id` checks in every service and tests remain     |
| Two-factor login for owner and admin (56)                   | Not built                                   | Defer for the pilot; owner uses a strong unique password; required before the second institute |
| Manual checks on phone and desktop, Phases 16 to 57         | Not run                                     | Run with `docs/manual-tests/go-live-checklist.md`; not deferrable                              |
| Baseline measurements                                       | Not taken                                   | Take before switching any education feature on; not deferrable                                 |

## Release gate (vision §20) for this phase

- [x] Intended user completes the workflow: owner switches features (integration test); provider runs `ops:check`.
- [x] Allowed and forbidden roles tested (owner yes, principal no); tenant isolation tested.
- [ ] Mobile and low-bandwidth checked on a real phone (manual, open).
- [x] Accessibility considered: plain buttons with text labels, status as text not colour alone.
- [x] Monitoring and support steps written (`monitoring.md`, `incident-response.md`).
- [x] No AI in this phase. No cost to the institute.

## Consequences

- Phases 59 to 66 build behind switches that are off; building them does not put them in front of real students.
- The gate is signed in `STATUS.md` by the owner and the provider, not by code. Until then, switches stay off on the
  production server.
- Adding a feature key is a code change (the list and its text); the database only checks the shape.
