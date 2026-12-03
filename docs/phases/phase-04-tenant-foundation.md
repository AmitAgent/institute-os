# Phase 04: Tenant and institute foundation

**Branch:** `phase/04-tenant-foundation`  
**Status:** [ ] Not started  [ ] In progress  [x] Complete (pending merge)  
**Depends on:** Phase 03.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** App with shells, CI, database workflow and migrations. No domain tables.

## Goal and user value
The platform knows which institute it serves, and no institute-specific value is hardcoded.

## Included scope
- Tables `tenants`, `tenant_settings`, `tenant_branding`.
- Seed Amit Coaching Institute Hansi as a development tenant.
- Tenant configuration service with a typed result; UI reads name, logo and contact from it.
- Tenant resolution for public routes decided in an ADR (recommendation: map the request host to a tenant on the server; dev default tenant).
- Foundations of the `tenant_id` rule: composite uniqueness and foreign-key pattern used by every later table.

## Excluded scope
- Users, login, memberships (Phases 05-06).
- Branches and programs (Phase 07).
- Tenant onboarding self-service (future).
- Subscription and billing fields (README §40.4: do not build before discovery).

## Specification references
README §3.1, §4.1-4.3, §32.5, ADR on tenancy

## Database changes
- `tenants`, `tenant_settings`, `tenant_branding`. Unique slug and domain. Every setting row keyed by `tenant_id`.

## Modules and files expected to change
- `src/modules/tenancy` (service, repository, validators), shell components read tenant config

## Security and tenant isolation
- Tenant is derived on the server. A browser-supplied tenant ID is never trusted.
- Unknown host returns a safe not-found, never another tenant's data.

## Test plan
- Config loads for the seeded tenant.
- A second seeded test tenant returns different branding.
- Test or lint rule: no hardcoded institute name in components.

## Acceptance criteria
- [x] Application can load tenant configuration without hardcoding institute-specific values in UI components.
- [x] Tenant resolution ADR accepted (ADR-0003).
- [~] Common checks pass (all automated checks done; manual device check and push/PR are the owner's) (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
None.

## Git
`feat: add tenant and institute configuration foundation` on `phase/04-tenant-foundation`

## Questions and blockers
- Production domain and tenant-to-host mapping. Exact institute name text and branding assets.

## Handoff to the next phase
Phase 05 adds users. Tenant context utilities exist but memberships do not.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
