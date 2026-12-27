import { and, eq, sql } from "drizzle-orm";
import {
  carryonContentProjects,
  carryonMetadataDrafts,
} from "@/lib/db/schema/carryon-content";
import type { DbExecutor, DbTransaction } from "@/modules/audit";
import type { AccessContext } from "@/modules/identity-access/policy";

/**
 * Content projects (Phase 31), narrowed by ADR-0101: a project is now only the approved title and description of one
 * promo Short, made in the same transaction as the approval. Uploads hang off it. Older projects are read-only.
 */
export async function createApprovedProject(
  tx: DbTransaction,
  context: AccessContext,
  input: {
    workspaceId: string;
    language: "hi" | "en";
    title: string;
    description: string;
    tags: string[];
    hashtags: string[];
  },
): Promise<string> {
  const [project] = await tx
    .insert(carryonContentProjects)
    .values({
      tenantId: context.tenantId,
      workspaceId: input.workspaceId,
      contentType: "short",
      topic: input.title,
      language: input.language,
      status: "approved",
      currentVersion: 1,
      approvedVersion: 1,
      approvedByUserId: context.userId,
      approvedAt: new Date(),
      createdByUserId: context.userId,
    })
    .returning({ id: carryonContentProjects.id });
  await tx.insert(carryonMetadataDrafts).values({
    tenantId: context.tenantId,
    projectId: project!.id,
    version: 1,
    source: "edit",
    title: input.title,
    description: input.description,
    tags: input.tags,
    hashtags: input.hashtags,
    createdByUserId: context.userId,
  });
  return project!.id;
}

/** The approved title, description and tags of a project, or null when it is not approved. */
export async function loadApprovedMetadata(
  db: DbExecutor,
  tenantId: string,
  projectId: string,
) {
  const [row] = await db
    .select({
      projectId: carryonContentProjects.id,
      version: carryonMetadataDrafts.version,
      title: carryonMetadataDrafts.title,
      description: carryonMetadataDrafts.description,
      tags: carryonMetadataDrafts.tags,
    })
    .from(carryonContentProjects)
    .innerJoin(
      carryonMetadataDrafts,
      and(
        eq(carryonMetadataDrafts.tenantId, carryonContentProjects.tenantId),
        eq(carryonMetadataDrafts.projectId, carryonContentProjects.id),
        eq(
          carryonMetadataDrafts.version,
          sql`${carryonContentProjects.approvedVersion}`,
        ),
      ),
    )
    .where(
      and(
        eq(carryonContentProjects.tenantId, tenantId),
        eq(carryonContentProjects.id, projectId),
        eq(carryonContentProjects.status, "approved"),
      ),
    );
  return row ?? null;
}
