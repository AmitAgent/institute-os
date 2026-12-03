// Public surface of the tenancy module. Server-only pieces live in ./current (import it directly).
export { createDrizzleTenantRepository } from "./repository";
export { createTenantService, type TenantService } from "./service";
export { normalizeHost, planTenantLookup } from "./host";
export { brandCssVars, readableTextOn, contrastRatio } from "./theme";
export type {
  TenantConfig,
  TenantFailureReason,
  TenantRecord,
  TenantRepository,
  TenantResult,
} from "./types";
