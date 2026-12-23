# Repeatability and growth (Phase 66, ADR-0071)

- Presets: `config/institute-presets/*.json` → `npm run institute:presets` → table `institute_presets`; rules in
  `src/modules/tenancy/presets.ts`.
- New institute: `npm run institute:create` (`scripts/institute-create.ts`, `scripts/lib/provision-institute.ts`).
- Services in `src/modules/growth/`: `onboarding.ts` (Getting started), `costs.ts` (Running costs and the provider's
  report), `support.ts`, `sharing.ts` with the pure check `sharing-rules.ts`, `notices.ts`.
- Screens: `/admin/onboarding`, `/admin/costs`, `/admin/support` (+ `/[requestId]`), `/admin/concepts/library`, and
  the share box on `/admin/concepts/references/[referenceId]`.
- Provider commands: `npm run support`, `npm run costs`.
- Database rules (migration 0077): `institute_presets_guard`, `institute_profiles_guard`,
  `onboarding_confirmations_append_only`, `support_requests_guard`, `shared_resources_guard`.
- Tests: `tests/unit/growth.test.ts`, `tests/integration/phase66.test.ts`.
