-- Removes Phase 66 (ADR-0071). DATA LOSS: support requests and their answers, the shared library, onboarding
-- confirmations, institute profiles and presets. Institutes created from presets keep their data. Run by hand, then
-- delete the 0077 row from drizzle.__drizzle_migrations.
DROP TABLE shared_resources;
DROP TABLE support_requests;
DROP TABLE onboarding_confirmations;
DROP TABLE institute_profiles;
DROP TABLE institute_presets;
DROP FUNCTION shared_resources_guard();
DROP FUNCTION support_requests_guard();
DROP FUNCTION growth_append_only_guard();
DROP FUNCTION institute_profiles_guard();
DROP FUNCTION institute_presets_guard();
