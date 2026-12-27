import { compareClassNames } from "@/lib/text";
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { schema, type Database } from "@/lib/db";
import type { LearningItemKind, LearningItemStatus } from "@/lib/db/schema";
import type { StorageAdapter } from "@/integrations/storage/types";
import { loadAttendanceGroup } from "@/modules/attendance/sessions";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import { signedFileLink, storeFile } from "@/modules/files/files";
import {
  assertCan,
  can,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  canTeachGroup,
  institutionToday,
  listMyTeacherAssignments,
} from "@/modules/staff";
import {
  LearningGroupUnavailableError,
  LearningItemNotFoundError,
  LearningItemStateError,
  LearningSubjectUnavailableError,
} from "./errors";
import {
  idSchema,
  learningItemSchema,
  type LearningGroup,
  type LearningItemInput,
} from "./validators";

/**
 * Homework and learning resources for staff (Phase 23A.2, ADR-0030).
 *
 * Writing: `homework.manage` for classes and batches the person TEACHES today (`canTeachGroup`, any assignment kind),
 * or `homework.review` for any class or batch in their branches. Every group of one item is in one branch-program.
 * Publishing and archiving: the item's creator (with `homework.manage`) or a reviewer in its branch.
 * Reading: reviewers in the branch, the creator, and teachers of an assigned group.
 */
const item = schema.learningItems;
const asg = schema.resourceAssignments;
const file = schema.storedFiles;
const subj = schema.subjects;
const sec = schema.schoolSections;
const cls = schema.schoolClasses;
const yr = schema.academicYears;
const bat = schema.coachingBatches;
const course = schema.coachingCourses;

export const learningGroupKey = (group: LearningGroup) =>
  "sectionId" in group
    ? `section:${group.sectionId}`
    : `batch:${group.batchId}`;

export function parseLearningGroupKey(value: string): LearningGroup | null {
  const [kind, id] = value.split(":");
  const parsed = idSchema.safeParse(id);
  if (!parsed.success) return null;
  if (kind === "section") return { sectionId: parsed.data };
  if (kind === "batch") return { batchId: parsed.data };
  return null;
}

const audit = (
  db: DbExecutor,
  context: AccessContext,
  action: string,
  id: string,
  values: Record<string, unknown> = {},
) =>
  writeAuditLog(db, {
    tenantId: context.tenantId,
    actorUserId: context.userId,
    source: "app",
    action,
    resourceType: "learning_item",
    resourceId: id,
    newValues: values,
    requestId: context.requestId ?? null,
  });

/** May this person put an item on this group? */
async function mayTarget(
  db: Database,
  context: AccessContext,
  group: LearningGroup,
  branchId: string,
): Promise<boolean> {
  if (can(context, "homework.review") && canAccessBranch(context, branchId))
    return true;
  return (
    can(context, "homework.manage") && (await canTeachGroup(db, context, group))
  );
}

export type LearningGroupChoice = {
  key: string;
  label: string;
  branchProgramId: string;
};

/**
 * Classes and batches the person may give homework to: the groups they teach today (`homework.manage`), plus, for
 * reviewers, every open section and batch in their branches.
 */
export async function listLearningGroupChoices(
  db: Database,
  context: AccessContext,
): Promise<LearningGroupChoice[]> {
  const seen = new Map<string, LearningGroupChoice>();
  if (can(context, "homework.manage")) {
    const today = await institutionToday(db, context.tenantId);
    for (const a of await listMyTeacherAssignments(db, context, {
      on: today,
    })) {
      if (a.startsOn > today) continue;
      const group: LearningGroup = a.sectionId
        ? { sectionId: a.sectionId }
        : { batchId: a.batchId! };
      const key = learningGroupKey(group);
      if (seen.has(key)) continue;
      if (!(await canTeachGroup(db, context, group, today))) continue;
      const info = await loadAttendanceGroup(db, context.tenantId, group);
      if (info)
        seen.set(key, {
          key,
          label: info.label,
          branchProgramId: info.branchProgramId,
        });
    }
  }
  if (can(context, "homework.review")) {
    const scope = context.branchScope;
    const inBranches = (column: AnyPgColumn): SQL | undefined =>
      scope.kind === "all"
        ? undefined
        : scope.branchIds.size === 0
          ? sql`false`
          : inArray(column, [...scope.branchIds]);
    const sections = await db
      .select({
        id: sec.id,
        branchProgramId: sec.branchProgramId,
        label: sql<string>`${cls.name} || ' ' || ${sec.name} || ' (' || ${yr.name} || ')'`,
      })
      .from(sec)
      .innerJoin(
        cls,
        and(eq(cls.tenantId, sec.tenantId), eq(cls.id, sec.classId)),
      )
      .innerJoin(
        yr,
        and(eq(yr.tenantId, sec.tenantId), eq(yr.id, sec.academicYearId)),
      )
      .where(
        and(
          eq(sec.tenantId, context.tenantId),
          isNull(sec.archivedAt),
          isNull(cls.archivedAt),
          inBranches(sec.branchId),
        ),
      )
      .orderBy(asc(cls.sortOrder), asc(cls.name), asc(sec.name))
      .limit(500);
    for (const s of sections) {
      const key = `section:${s.id}`;
      if (!seen.has(key))
        seen.set(key, {
          key,
          label: s.label,
          branchProgramId: s.branchProgramId,
        });
    }
    const batches = await db
      .select({
        id: bat.id,
        branchProgramId: course.branchProgramId,
        label: sql<string>`${course.name} || ' – ' || ${bat.name}`,
      })
      .from(bat)
      .innerJoin(
        course,
        and(eq(course.tenantId, bat.tenantId), eq(course.id, bat.courseId)),
      )
      .where(
        and(
          eq(bat.tenantId, context.tenantId),
          isNull(bat.archivedAt),
          isNull(course.archivedAt),
          inBranches(course.branchId),
        ),
      )
      .orderBy(asc(course.name), asc(bat.name))
      .limit(500);
    for (const b of batches) {
      const key = `batch:${b.id}`;
      if (!seen.has(key))
        seen.set(key, {
          key,
          label: b.label,
          branchProgramId: b.branchProgramId,
        });
    }
  }
  return [...seen.values()].sort((a, b) => compareClassNames(a.label, b.label));
}

/**
 * Creates a homework or resource item for one or more classes or batches, with an optional file (required for a
 * resource), as a draft or published at once. The file is validated and stored first (ADR-0030).
 */
export async function createLearningItem(
  db: Database,
  storage: StorageAdapter,
  context: AccessContext,
  input: LearningItemInput,
  upload?: { name: string; bytes: Uint8Array } | null,
): Promise<{ id: string }> {
  if (!can(context, "homework.manage") && !can(context, "homework.review"))
    assertCan(context, "homework.manage");
  const data = learningItemSchema.parse(input);
  if (data.kind === "resource" && !upload)
    throw new LearningItemStateError("Attach the file to share.");
  if (data.kind === "homework" && !data.body && !upload)
    throw new LearningItemStateError(
      "Write the homework, or attach a file with it.",
    );
  const unique = new Map(data.groups.map((g) => [learningGroupKey(g), g]));
  let pair: { branchProgramId: string; branchId: string } | null = null;
  for (const group of unique.values()) {
    const info = await loadAttendanceGroup(db, context.tenantId, group);
    if (!info) throw new LearningGroupUnavailableError();
    if (pair && pair.branchProgramId !== info.branchProgramId)
      throw new LearningGroupUnavailableError();
    pair = { branchProgramId: info.branchProgramId, branchId: info.branchId };
    if (!(await mayTarget(db, context, group, info.branchId)))
      throw new LearningGroupUnavailableError();
  }
  if (!pair) throw new LearningGroupUnavailableError();
  if (data.subjectId) {
    const [s] = await db
      .select({ id: subj.id })
      .from(subj)
      .where(
        and(
          eq(subj.tenantId, context.tenantId),
          eq(subj.id, data.subjectId),
          eq(subj.branchProgramId, pair.branchProgramId),
          isNull(subj.archivedAt),
        ),
      );
    if (!s) throw new LearningSubjectUnavailableError();
  }
  const target = pair;
  return db.transaction(async (tx) => {
    const stored = upload
      ? await storeFile(tx, storage, context, {
          purpose: data.kind,
          name: upload.name,
          bytes: upload.bytes,
        })
      : null;
    const [row] = await tx
      .insert(item)
      .values({
        tenantId: context.tenantId,
        kind: data.kind,
        branchProgramId: target.branchProgramId,
        branchId: target.branchId,
        subjectId: data.subjectId,
        title: data.title,
        body: data.body,
        dueOn: data.kind === "homework" ? data.dueOn : null,
        fileId: stored?.id ?? null,
        createdByUserId: context.userId,
      })
      .returning({ id: item.id });
    const id = row!.id;
    await tx.insert(asg).values(
      [...unique.values()].map((g) => ({
        tenantId: context.tenantId,
        itemId: id,
        branchProgramId: target.branchProgramId,
        branchId: target.branchId,
        sectionId: "sectionId" in g ? g.sectionId : null,
        batchId: "batchId" in g ? g.batchId : null,
      })),
    );
    await audit(tx, context, "learning_item.created", id, {
      kind: data.kind,
      groups: [...unique.keys()],
      fileId: stored?.id ?? null,
    });
    if (data.publish) await publish(tx, context, id);
    return { id };
  });
}

async function publish(tx: DbExecutor, context: AccessContext, id: string) {
  await tx
    .update(item)
    .set({
      status: "published",
      publishedByUserId: context.userId,
      publishedAt: sql`now()`,
    })
    .where(and(eq(item.tenantId, context.tenantId), eq(item.id, id)));
  await audit(tx, context, "learning_item.published", id);
}

/** Locks an item for a change by its creator (`homework.manage`) or a reviewer in its branch. */
async function lockForChange(
  tx: DbExecutor,
  context: AccessContext,
  itemId: string,
) {
  const id = idSchema.safeParse(itemId);
  if (!id.success) throw new LearningItemNotFoundError();
  const [row] = await tx
    .select({
      id: item.id,
      status: item.status,
      branchId: item.branchId,
      createdByUserId: item.createdByUserId,
    })
    .from(item)
    .where(and(eq(item.tenantId, context.tenantId), eq(item.id, id.data)))
    .for("update");
  if (!row) throw new LearningItemNotFoundError();
  const mine =
    row.createdByUserId === context.userId && can(context, "homework.manage");
  const reviews =
    can(context, "homework.review") && canAccessBranch(context, row.branchId);
  if (!mine && !reviews) throw new LearningItemNotFoundError();
  return { ...row, status: row.status as LearningItemStatus };
}

export async function publishLearningItem(
  db: Database,
  context: AccessContext,
  itemId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const row = await lockForChange(tx, context, itemId);
    if (row.status !== "draft")
      throw new LearningItemStateError("Only a draft can be published.");
    await publish(tx, context, row.id);
  });
}

export async function archiveLearningItem(
  db: Database,
  context: AccessContext,
  itemId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const row = await lockForChange(tx, context, itemId);
    if (row.status === "archived") return;
    await tx
      .update(item)
      .set({
        status: "archived",
        archivedByUserId: context.userId,
        archivedAt: sql`now()`,
      })
      .where(and(eq(item.tenantId, context.tenantId), eq(item.id, row.id)));
    await audit(tx, context, "learning_item.archived", row.id);
  });
}

export type LearningItemSummary = {
  id: string;
  kind: LearningItemKind;
  title: string;
  status: LearningItemStatus;
  dueOn: string | null;
  subjectName: string | null;
  branchId: string;
  groups: string[];
  fileName: string | null;
  createdByUserId: string;
  publishedAt: Date | null;
  createdAt: Date;
};

/** The groups each item is for, as labels. */
async function groupLabels(
  db: DbExecutor,
  tenantId: string,
  itemIds: string[],
): Promise<Map<string, { keys: string[]; labels: string[] }>> {
  const result = new Map<string, { keys: string[]; labels: string[] }>();
  if (itemIds.length === 0) return result;
  const rows = await db
    .select({
      itemId: asg.itemId,
      sectionId: asg.sectionId,
      batchId: asg.batchId,
      label: sql<string>`coalesce(${cls.name} || ' ' || ${sec.name}, ${course.name} || ' – ' || ${bat.name})`,
    })
    .from(asg)
    .leftJoin(
      sec,
      and(eq(sec.tenantId, asg.tenantId), eq(sec.id, asg.sectionId)),
    )
    .leftJoin(cls, and(eq(cls.tenantId, sec.tenantId), eq(cls.id, sec.classId)))
    .leftJoin(bat, and(eq(bat.tenantId, asg.tenantId), eq(bat.id, asg.batchId)))
    .leftJoin(
      course,
      and(eq(course.tenantId, bat.tenantId), eq(course.id, bat.courseId)),
    )
    .where(and(eq(asg.tenantId, tenantId), inArray(asg.itemId, itemIds)))
    .orderBy(asc(asg.createdAt));
  for (const r of rows) {
    const entry = result.get(r.itemId) ?? { keys: [], labels: [] };
    entry.keys.push(
      r.sectionId ? `section:${r.sectionId}` : `batch:${r.batchId}`,
    );
    entry.labels.push(r.label);
    result.set(r.itemId, entry);
  }
  return result;
}

const summaryColumns = {
  id: item.id,
  kind: item.kind,
  title: item.title,
  status: item.status,
  dueOn: item.dueOn,
  subjectName: subj.name,
  branchId: item.branchId,
  fileName: file.fileName,
  createdByUserId: item.createdByUserId,
  publishedAt: item.publishedAt,
  createdAt: item.createdAt,
};

function summaryQuery(db: DbExecutor) {
  return db
    .select(summaryColumns)
    .from(item)
    .leftJoin(
      subj,
      and(eq(subj.tenantId, item.tenantId), eq(subj.id, item.subjectId)),
    )
    .leftJoin(
      file,
      and(eq(file.tenantId, item.tenantId), eq(file.id, item.fileId)),
    );
}

/** The group keys this person teaches today (any assignment kind). */
async function taughtGroupKeys(
  db: Database,
  context: AccessContext,
): Promise<{ sectionIds: string[]; batchIds: string[] }> {
  const sectionIds: string[] = [];
  const batchIds: string[] = [];
  if (!can(context, "homework.read")) return { sectionIds, batchIds };
  const today = await institutionToday(db, context.tenantId);
  for (const a of await listMyTeacherAssignments(db, context, { on: today })) {
    if (a.startsOn > today) continue;
    const group: LearningGroup = a.sectionId
      ? { sectionId: a.sectionId }
      : { batchId: a.batchId! };
    if (!(await canTeachGroup(db, context, group, today))) continue;
    if (a.sectionId) sectionIds.push(a.sectionId);
    else batchIds.push(a.batchId!);
  }
  return { sectionIds, batchIds };
}

/** SQL: may this person read the item row? */
async function readableFilter(
  db: Database,
  context: AccessContext,
): Promise<SQL> {
  const parts: SQL[] = [eq(item.createdByUserId, context.userId)];
  if (can(context, "homework.review")) {
    const scope = context.branchScope;
    parts.push(
      scope.kind === "all"
        ? sql`true`
        : scope.branchIds.size === 0
          ? sql`false`
          : inArray(item.branchId, [...scope.branchIds]),
    );
  }
  const taught = await taughtGroupKeys(db, context);
  const groupMatch = or(
    taught.sectionIds.length
      ? inArray(asg.sectionId, taught.sectionIds)
      : sql`false`,
    taught.batchIds.length ? inArray(asg.batchId, taught.batchIds) : sql`false`,
  )!;
  parts.push(
    sql`exists (select 1 from ${asg} where ${asg.tenantId} = ${item.tenantId} and ${asg.itemId} = ${item.id} and ${groupMatch})`,
  );
  return or(...parts)!;
}

/** Items the person may read, newest first: their own, their groups', and (reviewers) their branches'. */
export async function listStaffLearningItems(
  db: Database,
  context: AccessContext,
  options: { includeArchived?: boolean } = {},
): Promise<LearningItemSummary[]> {
  assertCan(context, "homework.read");
  const rows = await summaryQuery(db)
    .where(
      and(
        eq(item.tenantId, context.tenantId),
        await readableFilter(db, context),
        options.includeArchived ? undefined : sql`${item.status} <> 'archived'`,
      ),
    )
    .orderBy(desc(item.createdAt), desc(item.id))
    .limit(200);
  const labels = await groupLabels(
    db,
    context.tenantId,
    rows.map((r) => r.id),
  );
  return rows.map((r) => ({
    ...r,
    kind: r.kind as LearningItemKind,
    status: r.status as LearningItemStatus,
    groups: labels.get(r.id)?.labels ?? [],
  }));
}

export type LearningItemDetail = LearningItemSummary & {
  body: string;
  fileId: string | null;
  createdByName: string;
  canChange: boolean;
};

/** One item for staff who may read it, or null. */
export async function getStaffLearningItem(
  db: Database,
  context: AccessContext,
  itemId: string,
): Promise<LearningItemDetail | null> {
  if (!can(context, "homework.read")) return null;
  const id = idSchema.safeParse(itemId);
  if (!id.success) return null;
  const users = schema.users;
  const [row] = await db
    .select({
      ...summaryColumns,
      body: item.body,
      fileId: item.fileId,
      createdByName: users.name,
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
    .innerJoin(users, eq(users.id, item.createdByUserId))
    .where(
      and(
        eq(item.tenantId, context.tenantId),
        eq(item.id, id.data),
        await readableFilter(db, context),
      ),
    );
  if (!row) return null;
  const labels = await groupLabels(db, context.tenantId, [row.id]);
  const canChange =
    row.status !== "archived" &&
    ((row.createdByUserId === context.userId &&
      can(context, "homework.manage")) ||
      (can(context, "homework.review") &&
        canAccessBranch(context, row.branchId)));
  return {
    ...row,
    kind: row.kind as LearningItemKind,
    status: row.status as LearningItemStatus,
    groups: labels.get(row.id)?.labels ?? [],
    canChange,
  };
}

/** A five-minute link to an item's file for staff who may read the item, or null. Audited. */
export async function staffLearningFileLink(
  db: Database,
  storage: StorageAdapter,
  context: AccessContext,
  itemId: string,
): Promise<string | null> {
  const detail = await getStaffLearningItem(db, context, itemId);
  if (!detail?.fileId) return null;
  return signedFileLink(
    db,
    storage,
    context,
    detail.fileId,
    `staff:${detail.id}`,
  );
}

export { groupLabels };

/** Open subjects in the given branch-programs, for the item form. */
export async function listLearningSubjectChoices(
  db: Database,
  context: AccessContext,
  branchProgramIds: string[],
): Promise<{ value: string; label: string; branchProgramId: string }[]> {
  assertCan(context, "homework.read");
  if (branchProgramIds.length === 0) return [];
  const prog = schema.programs;
  const bp = schema.branchPrograms;
  const br = schema.branches;
  return db
    .select({
      value: subj.id,
      label: sql<string>`${subj.name} || ' (' || ${prog.name} || ', ' || ${br.name} || ')'`,
      branchProgramId: subj.branchProgramId,
    })
    .from(subj)
    .innerJoin(
      bp,
      and(eq(bp.tenantId, subj.tenantId), eq(bp.id, subj.branchProgramId)),
    )
    .innerJoin(
      prog,
      and(eq(prog.tenantId, bp.tenantId), eq(prog.id, bp.programId)),
    )
    .innerJoin(br, and(eq(br.tenantId, bp.tenantId), eq(br.id, bp.branchId)))
    .where(
      and(
        eq(subj.tenantId, context.tenantId),
        inArray(subj.branchProgramId, branchProgramIds),
        isNull(subj.archivedAt),
      ),
    )
    .orderBy(asc(subj.sortOrder), asc(subj.name))
    .limit(300);
}
