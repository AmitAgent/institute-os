import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type { LearningItemKind } from "@/lib/db/schema";
import type { StorageAdapter } from "@/integrations/storage/types";
import { signedFileLink } from "@/modules/files/files";
import { groupLabels } from "./items";
import { idSchema } from "./validators";

/**
 * Homework and resources for ONE student's own groups (Phase 47, ADR-0055): published items assigned to the
 * student's current sections or open batches, the same rule as a guardian's (ADR-0030) without the guardian's links.
 * Notes and quizzes from live classes reach students this way too, once staff publish them in the library.
 */
export type StudentGroups = { sectionIds: string[]; batchIds: string[] };

export type StudentLearningItem = {
  id: string;
  kind: LearningItemKind;
  title: string;
  body: string;
  dueOn: string | null;
  subjectName: string | null;
  fileName: string | null;
  hasFile: boolean;
  publishedAt: Date;
  groups: string[];
};

export const STUDENT_LEARNING_LIMIT = 200;

export async function listLearningForGroups(
  db: Database,
  tenantId: string,
  groups: StudentGroups,
  options: { itemId?: string } = {},
): Promise<StudentLearningItem[]> {
  if (groups.sectionIds.length === 0 && groups.batchIds.length === 0) return [];
  const item = schema.learningItems;
  const asg = schema.resourceAssignments;
  const subj = schema.subjects;
  const file = schema.storedFiles;
  const match = or(
    groups.sectionIds.length
      ? inArray(asg.sectionId, groups.sectionIds)
      : sql`false`,
    groups.batchIds.length ? inArray(asg.batchId, groups.batchIds) : sql`false`,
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
    .limit(STUDENT_LEARNING_LIMIT);
  const labels = await groupLabels(
    db,
    tenantId,
    rows.map((r) => r.id),
  );
  return rows.map((r) => ({
    ...r,
    kind: r.kind as LearningItemKind,
    hasFile: r.fileName !== null,
    publishedAt: r.publishedAt!,
    groups: labels.get(r.id)?.labels ?? [],
  }));
}

/** A five-minute link to the file of an item the student may see now, or null. Audited as the student's download. */
export async function studentLearningFileLink(
  db: Database,
  storage: StorageAdapter,
  scope: {
    tenantId: string;
    studentId: string;
    userId: string;
    requestId?: string | null;
  },
  groups: StudentGroups,
  itemId: string,
): Promise<string | null> {
  const id = idSchema.safeParse(itemId);
  if (!id.success) return null;
  const [visible] = await listLearningForGroups(db, scope.tenantId, groups, {
    itemId: id.data,
  });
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
    `student:${scope.studentId}:${id.data}`,
  );
}
