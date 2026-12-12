import { and, eq } from "drizzle-orm";
import type { Database } from "@/lib/db";
import {
  aiBudgets,
  carryonBrandingProfiles,
  carryonChannelSettings,
  carryonWorkspaces,
  type CarryonLanguage,
  type CarryonVisibility,
  type CarryonWorkspaceStatus,
} from "@/lib/db/schema/carryon";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import {
  assertCan,
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { CarryonError } from "./errors";
import { auditBase } from "./shared";
import {
  brandingSchema,
  budgetSchema,
  channelSettingsSchema,
  workspaceSchema,
  type BrandingInput,
  type BudgetInput,
  type ChannelSettingsInput,
  type WorkspaceInput,
} from "./validators";

/**
 * The CarryON workspace and its settings (Phase 29A, ADR-0036). One workspace per institute for now (kind
 * "institute"). Reading needs `carryon.read`; every change needs `carryon.manage` and all branches, because CarryON is
 * institute-wide. The institute always comes from the access context.
 */

export type Workspace = {
  id: string;
  name: string;
  status: CarryonWorkspaceStatus;
  createdAt: Date;
};

export type ChannelSettings = {
  shortsEnabled: boolean;
  longFormEnabled: boolean;
  liveEnabled: boolean;
  defaultVisibility: CarryonVisibility;
  topics: string | null;
  saved: boolean;
};

export type BrandingProfile = {
  displayName: string;
  teacherName: string | null;
  address: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  websiteUrl: string | null;
  socialLinks: string[];
  standardDescription: string | null;
  disclaimer: string | null;
  defaultLanguage: CarryonLanguage;
  defaultHashtags: string[];
  playlistPreferences: string | null;
  saved: boolean;
};

export const DEFAULT_CHANNEL_SETTINGS: ChannelSettings = {
  shortsEnabled: true,
  longFormEnabled: true,
  liveEnabled: true,
  defaultVisibility: "private",
  topics: null,
  saved: false,
};

/** The institute's workspace, or null. No permission check: callers below and the AI guard check first. */
export async function loadWorkspace(
  db: DbExecutor,
  tenantId: string,
): Promise<Workspace | null> {
  const [row] = await db
    .select({
      id: carryonWorkspaces.id,
      name: carryonWorkspaces.name,
      status: carryonWorkspaces.status,
      createdAt: carryonWorkspaces.createdAt,
    })
    .from(carryonWorkspaces)
    .where(
      and(
        eq(carryonWorkspaces.tenantId, tenantId),
        eq(carryonWorkspaces.kind, "institute"),
      ),
    );
  return row ?? null;
}

async function requireWorkspace(
  db: DbExecutor,
  tenantId: string,
): Promise<Workspace> {
  const workspace = await loadWorkspace(db, tenantId);
  if (!workspace) throw new CarryonError("no_workspace");
  return workspace;
}

export async function getWorkspace(
  db: Database,
  context: AccessContext,
): Promise<Workspace | null> {
  assertCan(context, "carryon.read");
  return loadWorkspace(db, context.tenantId);
}

/** Sets up the institute's workspace with a zero AI budget (no AI call is possible until the owner sets one). */
export async function createWorkspace(
  db: Database,
  context: AccessContext,
  input: WorkspaceInput,
): Promise<{ id: string }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const data = workspaceSchema.parse(input);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(carryonWorkspaces)
      .values({
        tenantId: context.tenantId,
        kind: "institute",
        name: data.name,
        createdByUserId: context.userId,
      })
      .onConflictDoNothing()
      .returning({ id: carryonWorkspaces.id });
    if (!row) throw new CarryonError("workspace_exists");
    await tx.insert(aiBudgets).values({
      tenantId: context.tenantId,
      workspaceId: row.id,
      monthlyLimitMicroUsd: 0,
      updatedByUserId: context.userId,
    });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.workspace_created",
      resourceType: "carryon_workspace",
      resourceId: row.id,
      newValues: { name: data.name, kind: "institute" },
    });
    return row;
  });
}

/** Renames the workspace and pauses or resumes it. A paused workspace makes no AI call. */
export async function updateWorkspace(
  db: Database,
  context: AccessContext,
  input: WorkspaceInput & { status: CarryonWorkspaceStatus },
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const data = workspaceSchema.parse(input);
  const status = input.status === "paused" ? "paused" : "active";
  await db.transaction(async (tx) => {
    const before = await requireWorkspace(tx, context.tenantId);
    await tx
      .update(carryonWorkspaces)
      .set({ name: data.name, status })
      .where(
        and(
          eq(carryonWorkspaces.tenantId, context.tenantId),
          eq(carryonWorkspaces.id, before.id),
        ),
      );
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.workspace_updated",
      resourceType: "carryon_workspace",
      resourceId: before.id,
      previousValues: { name: before.name, status: before.status },
      newValues: { name: data.name, status },
    });
  });
}

// ------------------------------------------------------------ channel settings

export async function loadChannelSettings(
  db: DbExecutor,
  tenantId: string,
  workspaceId: string,
): Promise<ChannelSettings> {
  const [row] = await db
    .select()
    .from(carryonChannelSettings)
    .where(
      and(
        eq(carryonChannelSettings.tenantId, tenantId),
        eq(carryonChannelSettings.workspaceId, workspaceId),
      ),
    );
  if (!row) return { ...DEFAULT_CHANNEL_SETTINGS };
  return {
    shortsEnabled: row.shortsEnabled,
    longFormEnabled: row.longFormEnabled,
    liveEnabled: row.liveEnabled,
    defaultVisibility: row.defaultVisibility,
    topics: row.topics,
    saved: true,
  };
}

export async function getChannelSettings(
  db: Database,
  context: AccessContext,
): Promise<ChannelSettings> {
  assertCan(context, "carryon.read");
  const workspace = await requireWorkspace(db, context.tenantId);
  return loadChannelSettings(db, context.tenantId, workspace.id);
}

export async function saveChannelSettings(
  db: Database,
  context: AccessContext,
  input: ChannelSettingsInput,
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const data = channelSettingsSchema.parse(input);
  await db.transaction(async (tx) => {
    const workspace = await requireWorkspace(tx, context.tenantId);
    const values = {
      shortsEnabled: data.shortsEnabled,
      longFormEnabled: data.longFormEnabled,
      liveEnabled: data.liveEnabled,
      defaultVisibility: data.defaultVisibility,
      topics: data.topics,
      updatedByUserId: context.userId,
    };
    await tx
      .insert(carryonChannelSettings)
      .values({
        tenantId: context.tenantId,
        workspaceId: workspace.id,
        ...values,
      })
      .onConflictDoUpdate({
        target: [
          carryonChannelSettings.tenantId,
          carryonChannelSettings.workspaceId,
        ],
        set: { ...values, updatedAt: new Date() },
      });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.channel_settings_saved",
      resourceType: "carryon_workspace",
      resourceId: workspace.id,
      newValues: {
        shorts: data.shortsEnabled,
        longForm: data.longFormEnabled,
        live: data.liveEnabled,
        visibility: data.defaultVisibility,
        topicsSet: data.topics !== null,
      },
    });
  });
}

// ------------------------------------------------------------ branding profile

/**
 * The branding profile of THIS institute's workspace. Later phases append it to generated text, so it takes the
 * institute id and never anything else: a draft can only ever carry its own institute's branding.
 */
export async function loadBrandingProfile(
  db: DbExecutor,
  tenantId: string,
  workspaceId: string,
): Promise<BrandingProfile | null> {
  const [row] = await db
    .select()
    .from(carryonBrandingProfiles)
    .where(
      and(
        eq(carryonBrandingProfiles.tenantId, tenantId),
        eq(carryonBrandingProfiles.workspaceId, workspaceId),
      ),
    );
  if (!row) return null;
  return {
    displayName: row.displayName,
    teacherName: row.teacherName,
    address: row.address,
    contactPhone: row.contactPhone,
    contactEmail: row.contactEmail,
    websiteUrl: row.websiteUrl,
    socialLinks: row.socialLinks,
    standardDescription: row.standardDescription,
    disclaimer: row.disclaimer,
    defaultLanguage: row.defaultLanguage,
    defaultHashtags: row.defaultHashtags,
    playlistPreferences: row.playlistPreferences,
    saved: true,
  };
}

export async function getBrandingProfile(
  db: Database,
  context: AccessContext,
): Promise<BrandingProfile | null> {
  assertCan(context, "carryon.read");
  const workspace = await requireWorkspace(db, context.tenantId);
  return loadBrandingProfile(db, context.tenantId, workspace.id);
}

export async function saveBrandingProfile(
  db: Database,
  context: AccessContext,
  input: BrandingInput,
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const data = brandingSchema.parse(input);
  await db.transaction(async (tx) => {
    const workspace = await requireWorkspace(tx, context.tenantId);
    const values = { ...data, updatedByUserId: context.userId };
    await tx
      .insert(carryonBrandingProfiles)
      .values({
        tenantId: context.tenantId,
        workspaceId: workspace.id,
        ...values,
      })
      .onConflictDoUpdate({
        target: [
          carryonBrandingProfiles.tenantId,
          carryonBrandingProfiles.workspaceId,
        ],
        set: { ...values, updatedAt: new Date() },
      });
    // Branding is public text, but the audit keeps only which fields are filled in, not the text itself.
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.branding_saved",
      resourceType: "carryon_workspace",
      resourceId: workspace.id,
      newValues: {
        filled: Object.entries(data)
          .filter(([, v]) => (Array.isArray(v) ? v.length > 0 : v !== null))
          .map(([k]) => k),
      },
    });
  });
}

// ------------------------------------------------------------ AI budget

export async function loadBudgetLimit(
  db: DbExecutor,
  tenantId: string,
  workspaceId: string,
): Promise<number> {
  const [row] = await db
    .select({ limit: aiBudgets.monthlyLimitMicroUsd })
    .from(aiBudgets)
    .where(
      and(
        eq(aiBudgets.tenantId, tenantId),
        eq(aiBudgets.workspaceId, workspaceId),
      ),
    );
  return row?.limit ?? 0;
}

/** Sets the monthly AI limit. Lowering it below what is already spent simply blocks further calls this month. */
export async function saveBudget(
  db: Database,
  context: AccessContext,
  input: BudgetInput,
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const data = budgetSchema.parse(input);
  await db.transaction(async (tx) => {
    const workspace = await requireWorkspace(tx, context.tenantId);
    const before = await loadBudgetLimit(tx, context.tenantId, workspace.id);
    await tx
      .insert(aiBudgets)
      .values({
        tenantId: context.tenantId,
        workspaceId: workspace.id,
        monthlyLimitMicroUsd: data.monthlyLimitUsd,
        updatedByUserId: context.userId,
      })
      .onConflictDoUpdate({
        target: [aiBudgets.tenantId, aiBudgets.workspaceId],
        set: {
          monthlyLimitMicroUsd: data.monthlyLimitUsd,
          updatedByUserId: context.userId,
          updatedAt: new Date(),
        },
      });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.budget_saved",
      resourceType: "carryon_workspace",
      resourceId: workspace.id,
      previousValues: { monthlyLimitMicroUsd: before },
      newValues: { monthlyLimitMicroUsd: data.monthlyLimitUsd },
    });
  });
}

export async function getBudgetLimit(
  db: Database,
  context: AccessContext,
): Promise<number> {
  assertCan(context, "carryon.read");
  const workspace = await requireWorkspace(db, context.tenantId);
  return loadBudgetLimit(db, context.tenantId, workspace.id);
}
