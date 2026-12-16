import "server-only";
import { and, eq } from "drizzle-orm";
import type { Database } from "@/lib/db";
import {
  carryonAutopilotRuns,
  carryonAutopilotSettings,
} from "@/lib/db/schema/carryon-autopilot";
import { CarryonError } from "./errors";

/** Kept apart from autopilot.ts so Phase 32 can use it without importing the AutoPilot stages. */
/**
 * For Phase 32: an AutoPilot project may be uploaded only once its run is approved. Projects AutoPilot did not make
 * are unaffected.
 */
export async function assertAutopilotUploadAllowed(
  db: Pick<Database, "select">,
  tenantId: string,
  projectId: string,
): Promise<void> {
  const [run] = await db
    .select({ state: carryonAutopilotRuns.state })
    .from(carryonAutopilotRuns)
    .where(
      and(
        eq(carryonAutopilotRuns.tenantId, tenantId),
        eq(carryonAutopilotRuns.projectId, projectId),
      ),
    );
  if (run && run.state !== "approved")
    throw new CarryonError("autopilot_not_approved");
}

/** The visibility AutoPilot settings ask for, when the project is AutoPilot's; null otherwise. */
export async function autopilotVisibility(
  db: Pick<Database, "select">,
  tenantId: string,
  projectId: string,
): Promise<"private" | "unlisted" | null> {
  const [row] = await db
    .select({ visibility: carryonAutopilotSettings.visibility })
    .from(carryonAutopilotRuns)
    .innerJoin(
      carryonAutopilotSettings,
      and(
        eq(carryonAutopilotSettings.tenantId, carryonAutopilotRuns.tenantId),
        eq(
          carryonAutopilotSettings.workspaceId,
          carryonAutopilotRuns.workspaceId,
        ),
      ),
    )
    .where(
      and(
        eq(carryonAutopilotRuns.tenantId, tenantId),
        eq(carryonAutopilotRuns.projectId, projectId),
      ),
    );
  return row?.visibility ?? null;
}
