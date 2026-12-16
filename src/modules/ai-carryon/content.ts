import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "@/lib/db";
import {
  carryonContentProjects,
  carryonMetadataDrafts,
  type CarryonContentType,
  type CarryonDraftSource,
  type CarryonProjectStatus,
} from "@/lib/db/schema/carryon-content";
import type { CarryonLanguage } from "@/lib/db/schema/carryon";
import {
  carryonLiveBroadcasts,
  carryonUploads,
} from "@/lib/db/schema/carryon-publishing";
import {
  getTextProvider,
  type TextProvider,
} from "@/integrations/ai-providers";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import {
  assertCan,
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { runAiText } from "./ai";
import {
  aiDescriptionRoom,
  buildMetadataFromAi,
  metadataRequest,
  metadataSchema,
  projectSchema,
  type MetadataInput,
  type ProjectInput,
} from "./content-rules";
import { CarryonError } from "./errors";
import { auditBase } from "./shared";
import { loadBrandingProfile, loadWorkspace } from "./workspace";

/**
 * Content projects and metadata drafts (Phase 31, ADR-0038). States: draft (no metadata yet) → ai_generated (the AI
 * wrote the latest version) → needs_review (a person edited it or asked for review) → approved (a person approved one
 * exact version). Approval is a separate step from generating and editing, so nothing is ever approved by the AI. No
 * function here talks to YouTube or publishes anything.
 *
 * Reading needs `carryon.read`; every change needs `carryon.manage` across all branches. The institute always comes
 * from the access context; a project of another institute is simply "not found".
 */

export type ProjectSummary = {
  id: string;
  contentType: CarryonContentType;
  topic: string;
  classLabel: string | null;
  subject: string | null;
  status: CarryonProjectStatus;
  currentVersion: number;
  currentTitle: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type MetadataVersion = {
  id: string;
  version: number;
  source: CarryonDraftSource;
  title: string;
  description: string;
  tags: string[];
  hashtags: string[];
  playlistSuggestions: string[];
  createdByUserId: string;
  createdAt: Date;
};

export type ProjectDetail = {
  id: string;
  contentType: CarryonContentType;
  topic: string;
  classLabel: string | null;
  subject: string | null;
  chapter: string | null;
  language: CarryonLanguage;
  notes: string | null;
  status: CarryonProjectStatus;
  currentVersion: number;
  approvedVersion: number | null;
  approvedByUserId: string | null;
  approvedAt: Date | null;
  thumbnailBrief: string | null;
  createdAt: Date;
  versions: MetadataVersion[];
};

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

async function requireWorkspaceId(db: DbExecutor, tenantId: string) {
  const workspace = await loadWorkspace(db, tenantId);
  if (!workspace) throw new CarryonError("no_workspace");
  return workspace.id;
}

/** The project row, locked for the rest of the transaction. Another institute's project is "not found". */
export async function lockProject(tx: Tx, tenantId: string, projectId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(projectId))
    throw new CarryonError("project_not_found");
  const [row] = await tx
    .select()
    .from(carryonContentProjects)
    .where(
      and(
        eq(carryonContentProjects.tenantId, tenantId),
        eq(carryonContentProjects.id, projectId),
      ),
    )
    .for("update");
  if (!row) throw new CarryonError("project_not_found");
  return row;
}

export async function createProject(
  db: Database,
  context: AccessContext,
  input: ProjectInput,
): Promise<{ id: string }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const data = projectSchema.parse(input);
  return db.transaction(async (tx) => {
    const workspaceId = await requireWorkspaceId(tx, context.tenantId);
    const [row] = await tx
      .insert(carryonContentProjects)
      .values({
        tenantId: context.tenantId,
        workspaceId,
        ...data,
        createdByUserId: context.userId,
      })
      .returning({ id: carryonContentProjects.id });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.project_created",
      resourceType: "carryon_content_project",
      resourceId: row!.id,
      newValues: { contentType: data.contentType, topic: data.topic },
    });
    return row!;
  });
}

/** Changes the lesson details. Not once approved: reopen first, so approved metadata never drifts from its project. */
export async function updateProject(
  db: Database,
  context: AccessContext,
  projectId: string,
  input: Omit<ProjectInput, "contentType">,
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const data = projectSchema.omit({ contentType: true }).parse(input);
  await db.transaction(async (tx) => {
    const project = await lockProject(tx, context.tenantId, projectId);
    if (project.status === "approved")
      throw new CarryonError("project_approved");
    await tx
      .update(carryonContentProjects)
      .set(data)
      .where(
        and(
          eq(carryonContentProjects.tenantId, context.tenantId),
          eq(carryonContentProjects.id, project.id),
        ),
      );
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.project_updated",
      resourceType: "carryon_content_project",
      resourceId: project.id,
      previousValues: { topic: project.topic },
      newValues: { topic: data.topic },
    });
  });
}

export async function listProjects(
  db: Database,
  context: AccessContext,
  options: { limit?: number } = {},
): Promise<ProjectSummary[]> {
  assertCan(context, "carryon.read");
  const workspace = await loadWorkspace(db, context.tenantId);
  if (!workspace) return [];
  return db
    .select({
      id: carryonContentProjects.id,
      contentType: carryonContentProjects.contentType,
      topic: carryonContentProjects.topic,
      classLabel: carryonContentProjects.classLabel,
      subject: carryonContentProjects.subject,
      status: carryonContentProjects.status,
      currentVersion: carryonContentProjects.currentVersion,
      currentTitle: carryonMetadataDrafts.title,
      createdAt: carryonContentProjects.createdAt,
      updatedAt: carryonContentProjects.updatedAt,
    })
    .from(carryonContentProjects)
    .leftJoin(
      carryonMetadataDrafts,
      and(
        eq(carryonMetadataDrafts.tenantId, carryonContentProjects.tenantId),
        eq(carryonMetadataDrafts.projectId, carryonContentProjects.id),
        eq(
          carryonMetadataDrafts.version,
          carryonContentProjects.currentVersion,
        ),
      ),
    )
    .where(
      and(
        eq(carryonContentProjects.tenantId, context.tenantId),
        eq(carryonContentProjects.workspaceId, workspace.id),
      ),
    )
    .orderBy(desc(carryonContentProjects.updatedAt))
    .limit(Math.min(Math.max(options.limit ?? 100, 1), 200));
}

/** A project with every metadata version, newest first, or null when it is not this institute's. */
export async function getProject(
  db: Database,
  context: AccessContext,
  projectId: string,
): Promise<ProjectDetail | null> {
  assertCan(context, "carryon.read");
  if (!/^[0-9a-f-]{36}$/i.test(projectId)) return null;
  const [project] = await db
    .select()
    .from(carryonContentProjects)
    .where(
      and(
        eq(carryonContentProjects.tenantId, context.tenantId),
        eq(carryonContentProjects.id, projectId),
      ),
    );
  if (!project) return null;
  const versions = await db
    .select({
      id: carryonMetadataDrafts.id,
      version: carryonMetadataDrafts.version,
      source: carryonMetadataDrafts.source,
      title: carryonMetadataDrafts.title,
      description: carryonMetadataDrafts.description,
      tags: carryonMetadataDrafts.tags,
      hashtags: carryonMetadataDrafts.hashtags,
      playlistSuggestions: carryonMetadataDrafts.playlistSuggestions,
      createdByUserId: carryonMetadataDrafts.createdByUserId,
      createdAt: carryonMetadataDrafts.createdAt,
    })
    .from(carryonMetadataDrafts)
    .where(
      and(
        eq(carryonMetadataDrafts.tenantId, context.tenantId),
        eq(carryonMetadataDrafts.projectId, project.id),
      ),
    )
    .orderBy(desc(carryonMetadataDrafts.version));
  return {
    id: project.id,
    contentType: project.contentType,
    topic: project.topic,
    classLabel: project.classLabel,
    subject: project.subject,
    chapter: project.chapter,
    language: project.language as CarryonLanguage,
    notes: project.notes,
    status: project.status,
    currentVersion: project.currentVersion,
    approvedVersion: project.approvedVersion,
    approvedByUserId: project.approvedByUserId,
    approvedAt: project.approvedAt,
    thumbnailBrief: project.thumbnailBrief,
    createdAt: project.createdAt,
    versions,
  };
}

async function addVersion(
  tx: Tx,
  context: AccessContext,
  project: { id: string; currentVersion: number },
  values: {
    source: CarryonDraftSource;
    metadata: ReturnType<typeof metadataSchema.parse>;
    usageId: string | null;
    status: Extract<CarryonProjectStatus, "ai_generated" | "needs_review">;
  },
): Promise<number> {
  const version = project.currentVersion + 1;
  await tx.insert(carryonMetadataDrafts).values({
    tenantId: context.tenantId,
    projectId: project.id,
    version,
    source: values.source,
    ...values.metadata,
    usageId: values.usageId,
    createdByUserId: context.userId,
  });
  await tx
    .update(carryonContentProjects)
    .set({ currentVersion: version, status: values.status })
    .where(
      and(
        eq(carryonContentProjects.tenantId, context.tenantId),
        eq(carryonContentProjects.id, project.id),
      ),
    );
  return version;
}

/**
 * Asks the text provider for metadata (Phase 31A). Goes through the budget guard like every AI call. The answer is
 * checked (`buildMetadataFromAi`); an unusable answer is refused with `ai_output_invalid` and nothing is stored (its
 * cost is still counted, because the provider billed it). Branding is this institute's, read inside the same
 * transaction that stores the version.
 */
export async function generateMetadata(
  db: Database,
  context: AccessContext,
  projectId: string,
  provider: TextProvider = getTextProvider(),
): Promise<{ version: number }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const before = await db.transaction(async (tx) => {
    const project = await lockProject(tx, context.tenantId, projectId);
    if (project.status === "approved")
      throw new CarryonError("project_approved");
    const branding = await loadBrandingProfile(
      tx,
      context.tenantId,
      project.workspaceId,
    );
    return { project, branding };
  });
  const { project, branding } = before;
  const data = projectSchema.parse({
    contentType: project.contentType,
    topic: project.topic,
    classLabel: project.classLabel,
    subject: project.subject,
    chapter: project.chapter,
    language: project.language,
    notes: project.notes,
  });
  if (aiDescriptionRoom(branding) < 200)
    throw new CarryonError("branding_too_long");
  const answer = await runAiText(
    db,
    context,
    {
      purpose: "metadata",
      request: metadataRequest(data, aiDescriptionRoom(branding)),
    },
    provider,
  );
  const metadata = buildMetadataFromAi(answer.text, branding);
  if (!metadata) {
    await writeAuditLog(db, {
      ...auditBase(context),
      action: "carryon.metadata_rejected",
      resourceType: "carryon_content_project",
      resourceId: project.id,
      newValues: { usageId: answer.usageId },
    });
    throw new CarryonError("ai_output_invalid");
  }
  return db.transaction(async (tx) => {
    const current = await lockProject(tx, context.tenantId, projectId);
    if (current.status === "approved")
      throw new CarryonError("project_approved");
    const version = await addVersion(tx, context, current, {
      source: "ai",
      metadata,
      usageId: answer.usageId,
      status: "ai_generated",
    });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.metadata_generated",
      resourceType: "carryon_content_project",
      resourceId: current.id,
      newValues: { version, usageId: answer.usageId },
    });
    return { version };
  });
}

/**
 * A person's edit becomes a new version in needs_review (Phase 31B). `baseVersion` is the version the person was
 * looking at: if someone else saved or generated in between, the edit is refused rather than silently overwriting.
 */
export async function saveMetadataEdit(
  db: Database,
  context: AccessContext,
  projectId: string,
  input: MetadataInput & { baseVersion: number },
): Promise<{ version: number }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const metadata = metadataSchema.parse(input);
  return db.transaction(async (tx) => {
    const project = await lockProject(tx, context.tenantId, projectId);
    if (project.status === "approved")
      throw new CarryonError("project_approved");
    if (project.currentVersion !== input.baseVersion)
      throw new CarryonError("stale_version");
    const version = await addVersion(tx, context, project, {
      source: "edit",
      metadata,
      usageId: null,
      status: "needs_review",
    });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.metadata_edited",
      resourceType: "carryon_content_project",
      resourceId: project.id,
      newValues: { version },
    });
    return { version };
  });
}

async function setStatus(
  db: Database,
  context: AccessContext,
  projectId: string,
  rule: {
    from: CarryonProjectStatus[];
    to: CarryonProjectStatus;
    action: string;
    version?: number;
    check?: (tx: Tx, projectId: string) => Promise<void>;
  },
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  await db.transaction(async (tx) => {
    const project = await lockProject(tx, context.tenantId, projectId);
    if (!rule.from.includes(project.status))
      throw new CarryonError("wrong_state");
    if (rule.version !== undefined && rule.version !== project.currentVersion)
      throw new CarryonError("stale_version");
    await rule.check?.(tx, project.id);
    const approving = rule.to === "approved";
    await tx
      .update(carryonContentProjects)
      .set({
        status: rule.to,
        approvedVersion: approving ? project.currentVersion : null,
        approvedByUserId: approving ? context.userId : null,
        approvedAt: approving ? new Date() : null,
      })
      .where(
        and(
          eq(carryonContentProjects.tenantId, context.tenantId),
          eq(carryonContentProjects.id, project.id),
        ),
      );
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: rule.action,
      resourceType: "carryon_content_project",
      resourceId: project.id,
      previousValues: { status: project.status },
      newValues: { status: rule.to, version: project.currentVersion },
    });
  });
}

/** AI-generated metadata goes to a person for review. */
export function submitForReview(
  db: Database,
  context: AccessContext,
  projectId: string,
) {
  return setStatus(db, context, projectId, {
    from: ["ai_generated"],
    to: "needs_review",
    action: "carryon.metadata_submitted",
  });
}

/**
 * A person approves exactly the version they saw (`version` must still be the latest). Only from needs_review: the
 * AI's own output is never approved without passing through review. Approving publishes nothing.
 */
export function approveMetadata(
  db: Database,
  context: AccessContext,
  projectId: string,
  version: number,
) {
  return setStatus(db, context, projectId, {
    from: ["needs_review"],
    to: "approved",
    action: "carryon.metadata_approved",
    version,
  });
}

/**
 * Takes an approval back so the metadata can change again. Later phases refuse this once the approved metadata is in
 * use (an upload or a scheduled live class).
 */
export function reopenProject(
  db: Database,
  context: AccessContext,
  projectId: string,
) {
  return setStatus(db, context, projectId, {
    from: ["approved"],
    to: "needs_review",
    action: "carryon.metadata_reopened",
    check: async (tx, id) => {
      // An upload in flight or done carries the approved details: they may no longer change.
      const [inUse] = await tx
        .select({ id: carryonUploads.id })
        .from(carryonUploads)
        .where(
          and(
            eq(carryonUploads.tenantId, context.tenantId),
            eq(carryonUploads.projectId, id),
            inArray(carryonUploads.state, ["uploading", "processing", "ready"]),
          ),
        )
        .limit(1);
      if (inUse) throw new CarryonError("project_in_use");
      // So does a live class being created or scheduled.
      const [live] = await tx
        .select({ id: carryonLiveBroadcasts.id })
        .from(carryonLiveBroadcasts)
        .where(
          and(
            eq(carryonLiveBroadcasts.tenantId, context.tenantId),
            eq(carryonLiveBroadcasts.projectId, id),
            inArray(carryonLiveBroadcasts.state, ["creating", "scheduled"]),
          ),
        )
        .limit(1);
      if (live) throw new CarryonError("project_in_use");
    },
  });
}

/** The approved metadata of a project, for later phases (upload, live). Null when not approved. */
export async function loadApprovedMetadata(
  db: DbExecutor,
  tenantId: string,
  projectId: string,
) {
  const [row] = await db
    .select({
      projectId: carryonContentProjects.id,
      contentType: carryonContentProjects.contentType,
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
