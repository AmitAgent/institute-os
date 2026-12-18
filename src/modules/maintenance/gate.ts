import type { PermissionKey } from "@/modules/identity-access/permissions";
import type { MaintenanceState } from "./index";

/**
 * Phase 57.1 (ADR-0062, amended): once the maintenance recharge has ended and the 7 days of grace are over, the admin site is
 * blocked until the next recharge. These stay open: the parent and student portals (families are not punished for
 * the institute's bill) and the owner's maintenance page (so they can see how to recharge). Data is never touched.
 */
export const OPEN_WHEN_BLOCKED: ReadonlySet<PermissionKey> =
  new Set<PermissionKey>([
    "portal.parent.access",
    "portal.student.access",
    "maintenance.view",
  ]);

export const MAINTENANCE_PATH = "/admin/maintenance";

/** Pure: does the recharge state refuse a request that needs `permission`? */
export const maintenanceBlocks = (
  state: MaintenanceState | null | undefined,
  permission: PermissionKey,
) => state === "blocked" && !OPEN_WHEN_BLOCKED.has(permission);
