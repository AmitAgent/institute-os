import { and, desc, eq, ilike, isNotNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import type { ShareableKind, ShareableUse } from "@/lib/db/schema/growth";
import { SHAREABLE_KINDS, SHAREABLE_USES } from "@/lib/db/schema/growth";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import {
  assertCan,
  can,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  assertFeature,
  isFeatureEnabled,
} from "@/modules/operations/feature-flags";
import { findPersonalData, type PersonalDataFinding } from "./sharing-rules";

/**
 * The shared library (Phase 66, ADR-0071). A teacher shares their own published worksheet, video link or note
 * (authorised as their own work or under an open licence) with teachers at other institutes, and may withdraw it. A
 * copy of the material is kept, never the file, the teacher's name or the institute; text holding personal data of
 * the institute is refused. Teachers anywhere (with the switch on) may copy an item into their own references as a
 * draft. Behind `education.sharing` for both sides.
 */
const SHARING = "education.sharing" as const;
const rr = schema.resourceReferences;
const sh = schema.sharedResources;

export class SharingError extends Error {
  constructor(
    readonly code:
      | "not_found"
      | "not_yours"
      | "not_published"
      | "kind"
      | "use"
      | "empty"
      | "personal_data"
      | "already",
    readonly findings: PersonalDataFinding[] = [],
  ) {
    super(
      code === "personal_data"
        ? "This material holds personal data and cannot be shared."
        : "This material cannot be shared.",
    );
    this.name = "SharingError";
  }
}

async function audit(
  db: DbExecutor,
  context: AccessContext,
  action: string,
  id: string,
  values: Record<string, unknown> = {},
) {
  await writeAuditLog(db, {
    tenantId: context.tenantId,
    actorUserId: context.userId,
    source: "app",
    action,
    resourceType: "shared_resource",
    resourceId: id,
    newValues: values,
    requestId: context.requestId ?? null,
  });
}

/** Names and admission numbers this institute holds, to keep them out of anything shared. */
async function knownPersonalData(db: DbExecutor, tenantId: string) {
  const rows = await db.execute<{ v: string; k: string }>(sql`
    select full_name as v, 'n' as k from students where tenant_id = ${tenantId}
    union all select full_name, 'n' from guardians where tenant_id = ${tenantId}
    union all select full_name, 'n' from staff where tenant_id = ${tenantId}
    union all select u.name, 'n' from users u
      join tenant_memberships m on m.user_id = u.id where m.tenant_id = ${tenantId}
    union all select admission_number, 'a' from students where tenant_id = ${tenantId} and admission_number is not null`);
  return {
    names: rows.rows.filter((r) => r.k === "n").map((r) => r.v),
    admissionNumbers: rows.rows.filter((r) => r.k === "a").map((r) => r.v),
  };
}

export type ShareCheck =
  | { shareable: true; sharedId: string | null }
  | { shareable: false; reason: SharingError["code"]; sharedId: string | null };

/** Whether this reference can be shared by this person, and the live shared copy if there is one. */
export async function shareState(
  db: Database,
  context: AccessContext,
  referenceId: string,
): Promise<ShareCheck | null> {
  if (!can(context, "resources.share")) return null;
  if (!(await isFeatureEnabled(db, context.tenantId, SHARING))) return null;
  if (!z.uuid().safeParse(referenceId).success) return null;
  const [ref] = await db
    .select()
    .from(rr)
    .where(and(eq(rr.tenantId, context.tenantId), eq(rr.id, referenceId)));
  if (!ref || ref.createdByUserId !== context.userId) return null;
  const [live] = await db
    .select({ id: sh.id })
    .from(sh)
    .where(
      and(
        eq(sh.sourceTenantId, context.tenantId),
        eq(sh.sourceReferenceId, referenceId),
        eq(sh.withdrawn, false),
      ),
    );
  const reason = checkReference(ref);
  return reason
    ? { shareable: false, reason, sharedId: live?.id ?? null }
    : { shareable: true, sharedId: live?.id ?? null };
}

function checkReference(
  ref: typeof rr.$inferSelect,
): SharingError["code"] | null {
  if (ref.status !== "published") return "not_published";
  if (!(SHAREABLE_KINDS as readonly string[]).includes(ref.kind)) return "kind";
  if (
    !ref.authorisedUse ||
    !(SHAREABLE_USES as readonly string[]).includes(ref.authorisedUse)
  )
    return "use";
  if (!ref.excerpt && !ref.url) return "empty";
  return null;
}

export async function shareReference(
  db: Database,
  context: AccessContext,
  referenceId: string,
): Promise<{ id: string }> {
  assertCan(context, "resources.share");
  await assertFeature(db, context.tenantId, SHARING);
  if (!z.uuid().safeParse(referenceId).success)
    throw new SharingError("not_found");
  return db.transaction(async (tx) => {
    const [ref] = await tx
      .select()
      .from(rr)
      .where(and(eq(rr.tenantId, context.tenantId), eq(rr.id, referenceId)))
      .for("update");
    if (!ref) throw new SharingError("not_found");
    if (ref.createdByUserId !== context.userId)
      throw new SharingError("not_yours");
    const problem = checkReference(ref);
    if (problem) throw new SharingError(problem);
    const [live] = await tx
      .select({ id: sh.id })
      .from(sh)
      .where(
        and(
          eq(sh.sourceTenantId, context.tenantId),
          eq(sh.sourceReferenceId, referenceId),
          eq(sh.withdrawn, false),
        ),
      );
    if (live) throw new SharingError("already");
    let subjectName = "";
    if (ref.subjectId) {
      const [subject] = await tx
        .select({ name: schema.subjects.name })
        .from(schema.subjects)
        .where(
          and(
            eq(schema.subjects.tenantId, context.tenantId),
            eq(schema.subjects.id, ref.subjectId),
          ),
        );
      subjectName = subject?.name ?? "";
    }
    const findings = findPersonalData(
      [ref.title, ref.board, ref.excerpt, ref.url ?? ""].join("\n"),
      await knownPersonalData(tx, context.tenantId),
    );
    if (findings.length) throw new SharingError("personal_data", findings);
    const [row] = await tx
      .insert(sh)
      .values({
        sourceTenantId: context.tenantId,
        sourceReferenceId: referenceId,
        kind: ref.kind as ShareableKind,
        title: ref.title,
        board: ref.board,
        subjectName: subjectName.slice(0, 80),
        excerpt: ref.excerpt,
        url: ref.url,
        authorisedUse: ref.authorisedUse as ShareableUse,
        sharedByUserId: context.userId,
      })
      .returning({ id: sh.id });
    await audit(tx, context, "resource.shared", row!.id, {
      referenceId,
      authorisedUse: ref.authorisedUse,
    });
    return { id: row!.id };
  });
}

/** The teacher who shared it, or someone who authorises references, withdraws it; others stop seeing it at once. */
export async function withdrawShared(
  db: Database,
  context: AccessContext,
  sharedId: string,
): Promise<void> {
  assertCan(context, "resources.share");
  if (!z.uuid().safeParse(sharedId).success)
    throw new SharingError("not_found");
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: sh.id, by: sh.sharedByUserId, withdrawn: sh.withdrawn })
      .from(sh)
      .where(and(eq(sh.id, sharedId), eq(sh.sourceTenantId, context.tenantId)))
      .for("update");
    if (!row) throw new SharingError("not_found");
    if (row.by !== context.userId && !can(context, "references.authorise"))
      throw new SharingError("not_yours");
    if (row.withdrawn) return;
    await tx
      .update(sh)
      .set({ withdrawn: true, withdrawnAt: new Date() })
      .where(eq(sh.id, sharedId));
    await audit(tx, context, "resource.share_withdrawn", sharedId);
  });
}

export type LibraryItem = {
  id: string;
  kind: ShareableKind;
  title: string;
  board: string;
  subjectName: string;
  excerpt: string;
  url: string | null;
  authorisedUse: ShareableUse;
  sharedOn: Date;
  /** Shared from this institute (it cannot be copied here; it can be withdrawn). */
  fromHere: boolean;
};

/**
 * The library as any reader sees it. Only the copied material: never which institute or teacher it came from.
 */
export async function listSharedLibrary(
  db: Database,
  context: AccessContext,
  filter: { q?: string; board?: string } = {},
): Promise<LibraryItem[]> {
  if (!can(context, "concepts.read") && !can(context, "references.manage"))
    return [];
  if (!(await isFeatureEnabled(db, context.tenantId, SHARING))) return [];
  const q = filter.q?.trim().slice(0, 80) ?? "";
  const board = filter.board?.trim().slice(0, 80) ?? "";
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await db
    .select({
      id: sh.id,
      kind: sh.kind,
      title: sh.title,
      board: sh.board,
      subjectName: sh.subjectName,
      excerpt: sh.excerpt,
      url: sh.url,
      authorisedUse: sh.authorisedUse,
      sharedOn: sh.createdAt,
      fromHere: sql<boolean>`${sh.sourceTenantId} = ${context.tenantId}`,
    })
    .from(sh)
    .where(
      and(
        eq(sh.withdrawn, false),
        q
          ? or(
              ilike(sh.title, like),
              ilike(sh.subjectName, like),
              ilike(sh.excerpt, like),
            )
          : undefined,
        board ? eq(sh.board, board) : undefined,
      ),
    )
    .orderBy(desc(sh.createdAt))
    .limit(100);
  return rows;
}

export async function libraryBoards(db: Database): Promise<string[]> {
  const rows = await db
    .selectDistinct({ board: sh.board })
    .from(sh)
    .where(
      and(eq(sh.withdrawn, false), isNotNull(sh.board), sql`${sh.board} <> ''`),
    )
    .orderBy(sh.board)
    .limit(50);
  return rows.map((r) => r.board);
}

/** Copies a library item into this institute's references as a draft, for the teacher to check and publish. */
export async function copySharedResource(
  db: Database,
  context: AccessContext,
  sharedId: string,
): Promise<{ referenceId: string }> {
  assertCan(context, "references.manage");
  await assertFeature(db, context.tenantId, SHARING);
  await assertFeature(db, context.tenantId, "education.concepts");
  if (!z.uuid().safeParse(sharedId).success)
    throw new SharingError("not_found");
  return db.transaction(async (tx) => {
    const [item] = await tx
      .select()
      .from(sh)
      .where(and(eq(sh.id, sharedId), eq(sh.withdrawn, false)));
    if (!item) throw new SharingError("not_found");
    if (item.sourceTenantId === context.tenantId)
      throw new SharingError("already");
    const useLabel =
      item.authorisedUse === "open_licence"
        ? "open licence"
        : "the author's own work, shared for reuse";
    const [ref] = await tx
      .insert(rr)
      .values({
        tenantId: context.tenantId,
        kind: item.kind,
        title: item.title,
        board: item.board,
        excerpt: item.excerpt,
        url: item.url,
        note: `From the shared library (${useLabel}). Check it before publishing.`.slice(
          0,
          1000,
        ),
        createdByUserId: context.userId,
      })
      .returning({ id: rr.id });
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "resource_reference.copied_from_library",
      resourceType: "resource_reference",
      resourceId: ref!.id,
      newValues: { sharedId, authorisedUse: item.authorisedUse },
      requestId: context.requestId ?? null,
    });
    return { referenceId: ref!.id };
  });
}
