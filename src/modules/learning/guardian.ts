import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type { LearningItemKind } from "@/lib/db/schema";
import type { StorageAdapter } from "@/integrations/storage/types";
import { guardianAudienceFacts } from "@/modules/communications/audience";
import { signedFileLink } from "@/modules/files/files";
import { listStudentsGuardianMayAccess } from "@/modules/students/access";
import { groupLabels } from "./items";
import { idSchema } from "./validators";

/**
 * Homework and resources ONE guardian may see (Phase 23A.2 and 23B.2, ADR-0030). Worked out on the server on every
 * call with the notice resolver (21A.1), but through links that allow "homework": for each such child, the child's
 * visible active enrollments, current section and open batch assignments. An item is visible when it is PUBLISHED
 * (not draft, not archived) and assigned to one of those sections or batches.
 */
export type GuardianLearningItem = {
  id: string;
  kind: LearningItemKind;
  title: string;
  body: string;
  dueOn: string | null;
  subjectName: string | null;
  fileName: string | null;
  hasFile: boolean;
  publishedAt: Date;
  /** The guardian's children it is for (first names as stored). */
  children: string[];
  groups: string[];
};

export const GUARDIAN_LEARNING_LIMIT = 100;

export async function listLearningForGuardian(
  db: Database,
  tenantId: string,
  guardianId: string,
  options: { itemId?: string } = {},
): Promise<GuardianLearningItem[]> {
  const grants = (
    await listStudentsGuardianMayAccess(db, { tenantId, guardianId })
  ).filter((g) => g.permittedAccess.includes("homework"));
  if (grants.length === 0) return [];
  const stu = schema.students;
  const names = new Map(
    (
      await db
        .select({ id: stu.id, name: stu.fullName })
        .from(stu)
        .where(
          and(
            eq(stu.tenantId, tenantId),
            inArray(
              stu.id,
              grants.map((g) => g.studentId),
            ),
          ),
        )
    ).map((s) => [s.id, s.name]),
  );
  const item = schema.learningItems;
  const asg = schema.resourceAssignments;
  const subj = schema.subjects;
  const file = schema.storedFiles;
  const found = new Map<
    string,
    Omit<GuardianLearningItem, "groups"> & { children: string[] }
  >();
  for (const grant of grants) {
    const facts = await guardianAudienceFacts(db, tenantId, guardianId, {
      area: "homework",
      studentId: grant.studentId,
    });
    if (
      !facts ||
      (facts.sectionIds.length === 0 && facts.batchIds.length === 0)
    )
      continue;
    const match = or(
      facts.sectionIds.length
        ? inArray(asg.sectionId, facts.sectionIds)
        : sql`false`,
      facts.batchIds.length ? inArray(asg.batchId, facts.batchIds) : sql`false`,
    )!;
    const rows = await db
      .select({
        id: item.id,
        kind: item.kind,
        title: item.title,
        body: item.body,
        dueOn: item.dueOn,
        subjectName: subj.name,
        fileName: file.fileName,
        publishedAt: item.publishedAt,
      })
      .from(item)
      .leftJoin(
        subj,
        and(eq(subj.tenantId, item.tenantId), eq(subj.id, item.subjectId)),
      )
      .leftJoin(
        file,
        and(eq(file.tenantId, item.tenantId), eq(file.id, item.fileId)),
      )
      .where(
        and(
          eq(item.tenantId, tenantId),
          eq(item.status, "published"),
          options.itemId ? eq(item.id, options.itemId) : undefined,
          sql`exists (select 1 from ${asg} where ${asg.tenantId} = ${item.tenantId} and ${asg.itemId} = ${item.id} and ${match})`,
        ),
      )
      .orderBy(desc(item.publishedAt), desc(item.id))
      .limit(GUARDIAN_LEARNING_LIMIT);
    const child = names.get(grant.studentId) ?? "";
    for (const r of rows) {
      const existing = found.get(r.id);
      if (existing) {
        if (!existing.children.includes(child)) existing.children.push(child);
        continue;
      }
      found.set(r.id, {
        ...r,
        kind: r.kind as LearningItemKind,
        hasFile: r.fileName !== null,
        publishedAt: r.publishedAt!,
        children: [child],
      });
    }
  }
  const items = [...found.values()]
    .sort(
      (a, b) =>
        b.publishedAt.getTime() - a.publishedAt.getTime() ||
        b.id.localeCompare(a.id),
    )
    .slice(0, GUARDIAN_LEARNING_LIMIT);
  const labels = await groupLabels(
    db,
    tenantId,
    items.map((i) => i.id),
  );
  return items.map((i) => ({ ...i, groups: labels.get(i.id)?.labels ?? [] }));
}

/**
 * A five-minute link to the file of an item this guardian may see now, or null (not visible, no file, foreign or
 * malformed id). Audited as a download by the parent's account.
 */
export async function guardianLearningFileLink(
  db: Database,
  storage: StorageAdapter,
  scope: {
    tenantId: string;
    guardianId: string;
    userId: string;
    requestId?: string | null;
  },
  itemId: string,
): Promise<string | null> {
  const id = idSchema.safeParse(itemId);
  if (!id.success) return null;
  const [visible] = await listLearningForGuardian(
    db,
    scope.tenantId,
    scope.guardianId,
    { itemId: id.data },
  );
  if (!visible?.hasFile) return null;
  const item = schema.learningItems;
  const [row] = await db
    .select({ fileId: item.fileId })
    .from(item)
    .where(and(eq(item.tenantId, scope.tenantId), eq(item.id, id.data)));
  if (!row?.fileId) return null;
  return signedFileLink(
    db,
    storage,
    scope,
    row.fileId,
    `guardian:${scope.guardianId}:${id.data}`,
  );
}
