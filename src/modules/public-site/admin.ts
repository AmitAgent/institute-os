import { and, asc, eq } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import { writeAuditLog } from "@/modules/audit";
import {
  OrganisationArchivedError,
  OrganisationNotFoundError,
} from "@/modules/organisation/errors";
import {
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  branchPublicSchema,
  instituteContactSchema,
  type InstituteContactInput,
  programPublicSchema,
  updatePublicSiteSchema,
  type BranchPublicInput,
  type ProgramPublicInput,
  type UpdatePublicSiteInput,
} from "./validators";

/**
 * Editing what the public website shows (Phase 08, ADR-0007). Publishing is an institute-wide decision, so
 * every operation needs `public_site.manage` AND an unlimited branch scope. Each change is audited in the same
 * transaction. The audit row records booleans as they were and the LENGTH of changed text, not the text itself.
 */
const PERMISSION = "public_site.manage" as const;

const auditBase = (context: AccessContext) => ({
  tenantId: context.tenantId,
  actorUserId: context.userId,
  source: "app" as const,
  requestId: context.requestId ?? null,
});

const len = (value: string | null) => (value === null ? null : value.length);

export type PublicSiteSettings = {
  intro: string | null;
  about: string | null;
  contactApproved: boolean;
};

export async function getPublicSiteSettings(
  db: Database,
  context: AccessContext,
): Promise<PublicSiteSettings> {
  assertCanAcrossAllBranches(context, PERMISSION);
  const [row] = await db
    .select({
      intro: schema.tenantSettings.publicIntro,
      about: schema.tenantSettings.publicAbout,
      contactApproved: schema.tenantSettings.publicContactApproved,
    })
    .from(schema.tenantSettings)
    .where(eq(schema.tenantSettings.tenantId, context.tenantId));
  return row ?? { intro: null, about: null, contactApproved: false };
}

export async function updatePublicSite(
  db: Database,
  context: AccessContext,
  input: UpdatePublicSiteInput,
): Promise<{ changed: boolean }> {
  assertCanAcrossAllBranches(context, PERMISSION);
  const data = updatePublicSiteSchema.parse(input);
  return db.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(schema.tenantSettings)
      .where(eq(schema.tenantSettings.tenantId, context.tenantId))
      .for("update");
    if (!before) throw new Error("Institute settings are missing.");
    const previous: Record<string, unknown> = {};
    const next: Record<string, unknown> = {};
    if (before.publicIntro !== data.publicIntro) {
      previous.publicIntroLength = len(before.publicIntro);
      next.publicIntroLength = len(data.publicIntro);
    }
    if (before.publicAbout !== data.publicAbout) {
      previous.publicAboutLength = len(before.publicAbout);
      next.publicAboutLength = len(data.publicAbout);
    }
    if (before.publicContactApproved !== data.contactApproved) {
      previous.contactApproved = before.publicContactApproved;
      next.contactApproved = data.contactApproved;
    }
    if (Object.keys(next).length === 0) return { changed: false };
    await tx
      .update(schema.tenantSettings)
      .set({
        publicIntro: data.publicIntro,
        publicAbout: data.publicAbout,
        publicContactApproved: data.contactApproved,
      })
      .where(eq(schema.tenantSettings.id, before.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "public_site.updated",
      resourceType: "tenant_settings",
      resourceId: before.id,
      previousValues: previous,
      newValues: next,
    });
    return { changed: true };
  });
}

// ---------------------------------------------------------------- institute contact

export type InstituteContact = {
  contactPhone: string | null;
  contactEmail: string | null;
  addressLine: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
};

const CONTACT_FIELDS = [
  "contactPhone",
  "contactEmail",
  "addressLine",
  "city",
  "state",
  "postalCode",
] as const;

export async function getInstituteContact(
  db: Database,
  context: AccessContext,
): Promise<InstituteContact> {
  assertCanAcrossAllBranches(context, PERMISSION);
  const [row] = await db
    .select({
      contactPhone: schema.tenantSettings.contactPhone,
      contactEmail: schema.tenantSettings.contactEmail,
      addressLine: schema.tenantSettings.addressLine,
      city: schema.tenantSettings.city,
      state: schema.tenantSettings.state,
      postalCode: schema.tenantSettings.postalCode,
    })
    .from(schema.tenantSettings)
    .where(eq(schema.tenantSettings.tenantId, context.tenantId));
  return (
    row ?? {
      contactPhone: null,
      contactEmail: null,
      addressLine: null,
      city: null,
      state: null,
      postalCode: null,
    }
  );
}

/**
 * Saves the institute's contact details. They are shown on the public website only while the contact approval
 * is on. The audit row names the fields that changed but never their values (phone numbers and addresses).
 */
export async function updateInstituteContact(
  db: Database,
  context: AccessContext,
  input: InstituteContactInput,
): Promise<{ changed: boolean }> {
  assertCanAcrossAllBranches(context, PERMISSION);
  const data = instituteContactSchema.parse(input);
  return db.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(schema.tenantSettings)
      .where(eq(schema.tenantSettings.tenantId, context.tenantId))
      .for("update");
    if (!before) throw new Error("Institute settings are missing.");
    const changed = CONTACT_FIELDS.filter((key) => before[key] !== data[key]);
    if (changed.length === 0) return { changed: false };
    await tx
      .update(schema.tenantSettings)
      .set(data)
      .where(eq(schema.tenantSettings.id, before.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "institute.contact_updated",
      resourceType: "tenant_settings",
      resourceId: before.id,
      newValues: { changedFields: changed },
    });
    return { changed: true };
  });
}

// ---------------------------------------------------------------- programs

export type ProgramPublicState = { listed: boolean; summary: string | null };

export async function getProgramPublicState(
  db: Database,
  context: AccessContext,
  programId: string,
): Promise<ProgramPublicState | null> {
  assertCanAcrossAllBranches(context, PERMISSION);
  const [row] = await db
    .select({
      listed: schema.programs.publicListed,
      summary: schema.programs.publicSummary,
    })
    .from(schema.programs)
    .where(
      and(
        eq(schema.programs.tenantId, context.tenantId),
        eq(schema.programs.id, programId),
      ),
    );
  return row ?? null;
}

export async function setProgramPublic(
  db: Database,
  context: AccessContext,
  programId: string,
  input: ProgramPublicInput,
): Promise<{ changed: boolean }> {
  assertCanAcrossAllBranches(context, PERMISSION);
  const data = programPublicSchema.parse(input);
  return db.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(schema.programs)
      .where(
        and(
          eq(schema.programs.tenantId, context.tenantId),
          eq(schema.programs.id, programId),
        ),
      )
      .for("update");
    if (!before) throw new OrganisationNotFoundError("program");
    if (before.archivedAt) throw new OrganisationArchivedError("program");
    const previous: Record<string, unknown> = {};
    const next: Record<string, unknown> = {};
    if (before.publicListed !== data.listed) {
      previous.listed = before.publicListed;
      next.listed = data.listed;
    }
    if (before.publicSummary !== data.summary) {
      previous.summaryLength = len(before.publicSummary);
      next.summaryLength = len(data.summary);
    }
    if (Object.keys(next).length === 0) return { changed: false };
    await tx
      .update(schema.programs)
      .set({ publicListed: data.listed, publicSummary: data.summary })
      .where(eq(schema.programs.id, before.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "program.public_updated",
      resourceType: "program",
      resourceId: before.id,
      previousValues: previous,
      newValues: next,
    });
    return { changed: true };
  });
}

// ---------------------------------------------------------------- branches

export type BranchPublicState = { listed: boolean; contactApproved: boolean };

export async function getBranchPublicState(
  db: Database,
  context: AccessContext,
  branchId: string,
): Promise<BranchPublicState | null> {
  assertCanAcrossAllBranches(context, PERMISSION);
  const [row] = await db
    .select({
      listed: schema.branches.publicListed,
      contactApproved: schema.branches.publicContactApproved,
    })
    .from(schema.branches)
    .where(
      and(
        eq(schema.branches.tenantId, context.tenantId),
        eq(schema.branches.id, branchId),
      ),
    );
  return row ?? null;
}

/** Unlisting a branch also withdraws its contact approval, so listing it again starts closed. */
export async function setBranchPublic(
  db: Database,
  context: AccessContext,
  branchId: string,
  input: BranchPublicInput,
): Promise<{ changed: boolean }> {
  assertCanAcrossAllBranches(context, PERMISSION);
  const data = branchPublicSchema.parse(input);
  return db.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(schema.branches)
      .where(
        and(
          eq(schema.branches.tenantId, context.tenantId),
          eq(schema.branches.id, branchId),
        ),
      )
      .for("update");
    if (!before) throw new OrganisationNotFoundError("branch");
    if (before.archivedAt) throw new OrganisationArchivedError("branch");
    const previous: Record<string, unknown> = {};
    const next: Record<string, unknown> = {};
    if (before.publicListed !== data.listed) {
      previous.listed = before.publicListed;
      next.listed = data.listed;
    }
    if (before.publicContactApproved !== data.contactApproved) {
      previous.contactApproved = before.publicContactApproved;
      next.contactApproved = data.contactApproved;
    }
    if (Object.keys(next).length === 0) return { changed: false };
    await tx
      .update(schema.branches)
      .set({
        publicListed: data.listed,
        publicContactApproved: data.contactApproved,
      })
      .where(eq(schema.branches.id, before.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "branch.public_updated",
      resourceType: "branch",
      resourceId: before.id,
      previousValues: previous,
      newValues: next,
    });
    return { changed: true };
  });
}

// ---------------------------------------------------------------- overview for the admin screen

export type PublicOverview = {
  programs: {
    id: string;
    code: string;
    name: string;
    listed: boolean;
    archived: boolean;
  }[];
  branches: {
    id: string;
    code: string;
    name: string;
    listed: boolean;
    contactApproved: boolean;
    archived: boolean;
  }[];
};

export async function getPublicOverview(
  db: Database,
  context: AccessContext,
): Promise<PublicOverview> {
  assertCanAcrossAllBranches(context, PERMISSION);
  const programs = await db
    .select({
      id: schema.programs.id,
      code: schema.programs.code,
      name: schema.programs.name,
      listed: schema.programs.publicListed,
      archivedAt: schema.programs.archivedAt,
    })
    .from(schema.programs)
    .where(eq(schema.programs.tenantId, context.tenantId))
    .orderBy(asc(schema.programs.name), asc(schema.programs.code));
  const branches = await db
    .select({
      id: schema.branches.id,
      code: schema.branches.code,
      name: schema.branches.name,
      listed: schema.branches.publicListed,
      contactApproved: schema.branches.publicContactApproved,
      archivedAt: schema.branches.archivedAt,
    })
    .from(schema.branches)
    .where(eq(schema.branches.tenantId, context.tenantId))
    .orderBy(asc(schema.branches.name), asc(schema.branches.code));
  return {
    programs: programs.map(({ archivedAt, ...p }) => ({
      ...p,
      archived: archivedAt !== null,
    })),
    branches: branches.map(({ archivedAt, ...b }) => ({
      ...b,
      archived: archivedAt !== null,
    })),
  };
}
