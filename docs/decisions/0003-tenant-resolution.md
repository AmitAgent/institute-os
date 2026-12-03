# ADR-0003: Tenant resolution and tenant configuration

**Status:** Accepted (Phase 04)
**Date:** 2026-12-03

## Context

Institute OS is multi-tenant (README §4). Every request must be served for exactly one institute, no institute-specific value may be hardcoded in the UI, and a browser must never be able to choose which tenant's data it sees (README §4.2, §32.5). The production domain is not purchased yet (it will come from Hostinger).

## Decision

1. **The tenant is derived on the server from the request `Host` header only.** `src/modules/tenancy/current.ts` reads nothing else: not cookies, query strings, `x-tenant-*` or `x-forwarded-host` headers. A unit test proves spoofed hints are ignored.
2. **Host -> tenant mapping:** the host is lowercased and stripped of port, trailing dot and one leading `www.`, then matched exactly against `tenants.primary_domain` (stored without `www.`; a CHECK constraint enforces the format). So `amitexample.in` and `www.amitexample.in` reach the same tenant. Malformed hosts (userinfo, paths, spaces) resolve to nothing.
3. **Development default tenant:** only when `APP_ENV` is `local` or `test`: `localhost`/`127.0.0.1`/`[::1]` serve `DEFAULT_TENANT_SLUG`, and `<slug>.localhost` serves that slug (lets you try a second tenant). The app refuses to start with `DEFAULT_TENANT_SLUG` set when `APP_ENV` is `staging` or `production`.
4. **Failures never fall back to another tenant.** Unknown host, suspended/archived tenant, or missing/invalid settings or branding all return a real HTTP 404 with no tenant data. A database outage renders the shared error page instead (it is not "not found").
5. **Configuration lives in three tables:** `tenants` (slug, official name, status, `primary_domain`), `tenant_settings` (language, time zone, currency, contact, address; one row per tenant) and `tenant_branding` (brand headline, short name, tagline, logo path, two colours; one row per tenant). The service returns a typed `TenantResult` (`ok` or a reason: `not_found`, `inactive`, `misconfigured`, `unavailable`).
6. **The `tenant_id` pattern for every later table:** `tenant_id uuid NOT NULL REFERENCES tenants(id)` (`tenantIdColumn()`), `UNIQUE (tenant_id, id)`, and child tables reference parents with composite foreign keys `(tenant_id, parent_id)`.
7. **Branding is data, validated twice.** Colours must be `#rrggbb`; logo paths must be site-relative (no `//`, no `..`, no external URLs). Both are enforced by CHECK constraints and again by Zod before they become CSS or `<img src>`. Text colour on brand backgrounds is computed for WCAG contrast.
8. **Rendering is per request.** Because the tenant depends on the host, the app is `force-dynamic`. Consequences: unknown `[section]` URLs are rejected explicitly in each section page, and the Phase 02 root `loading.tsx` was removed, because a root Suspense boundary makes Next.js stream the response and turns every not-found into HTTP 200 (soft 404).

## Row-Level Security

Not enabled in Phase 04. There is no authenticated actor yet, and the only tenant-scoped tables are read-only configuration. The plan is to decide the mechanism in Phase 06 together with permissions: a per-request transaction sets `app.tenant_id` (from the server-derived tenant, never from the browser) and policies compare `tenant_id` to it, as defence in depth behind service-layer checks (README §4.2).

## Consequences and risks

- **Host header trust.** The app reads `Host`. Behind Hostinger's proxy this must be the public host; verify on the first deployment that `Host` is not rewritten. Do not switch to `x-forwarded-host` unless the platform guarantees that clients cannot set it.
- One domain per tenant for now. Extra domains need a `tenant_domains` table (future).
- Until a domain is attached, the pilot tenant is reachable only through the development default.
- Changing a tenant's `primary_domain` or branding needs a SQL update until an admin settings screen exists.
