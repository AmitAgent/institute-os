import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import { writeAuditLog } from "@/modules/audit";
import {
  assertCan,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { AcademicsArchivedError, AcademicsNotFoundError } from "./errors";
import { auditBase } from "./shared";
import { listSubjects, type SubjectView } from "./subjects";
import { getSchoolClass } from "./classes";

const cs = schema.classSubjects;
const idsSchema = z.array(z.uuid()).max(20);

/** The subjects ticked for a class. Empty means "not set": the class studies all of its program's subjects. */
export async function listClassSubjectIds(
  db: Database,
  context: AccessContext,
  classId: string,
): Promise<string[]> {
  const klass = await getSchoolClass(db, context, classId);
  if (!klass) return [];
  const rows = await db
    .select({ id: cs.subjectId })
    .from(cs)
    .where(and(eq(cs.tenantId, context.tenantId), eq(cs.classId, klass.id)));
  return rows.map((r) => r.id);
}

/** The open subjects a class studies, in the program's order. */
export async function listSubjectsForClass(
  db: Database,
  context: AccessContext,
  classId: string,
): Promise<SubjectView[]> {
  const klass = await getSchoolClass(db, context, classId);
  if (!klass) return [];
  const all = await listSubjects(db, context, {
    branchProgramId: klass.branchProgramId,
  });
  const chosen = new Set(await listClassSubjectIds(db, context, klass.id));
  return chosen.size ? all.filter((s) => chosen.has(s.id)) : all;
}

/** Replaces a class's subject list. An empty list goes back to "all subjects". */
export async function setClassSubjects(
  db: Database,
  context: AccessContext,
  classId: string,
  subjectIds: string[],
): Promise<void> {
  assertCan(context, "academics.manage");
  const id = z.uuid().safeParse(classId);
  if (!id.success) throw new AcademicsNotFoundError("class");
  const wanted = [...new Set(idsSchema.parse(subjectIds))];
  await db.transaction(async (tx) => {
    const c = schema.schoolClasses;
    const [klass] = await tx
      .select()
      .from(c)
      .where(and(eq(c.tenantId, context.tenantId), eq(c.id, id.data)))
      .for("update");
    if (!klass || !canAccessBranch(context, klass.branchId))
      throw new AcademicsNotFoundError("class");
    if (klass.archivedAt) throw new AcademicsArchivedError("class");
    const s = schema.subjects;
    const open = await tx
      .select({ id: s.id })
      .from(s)
      .where(
        and(
          eq(s.tenantId, context.tenantId),
          eq(s.branchProgramId, klass.branchProgramId),
          isNull(s.archivedAt),
        ),
      );
    const usable = new Set(open.map((r) => r.id));
    if (wanted.some((w) => !usable.has(w)))
      throw new AcademicsNotFoundError("subject");
    await tx
      .delete(cs)
      .where(and(eq(cs.tenantId, context.tenantId), eq(cs.classId, klass.id)));
    if (wanted.length)
      await tx.insert(cs).values(
        wanted.map((subjectId) => ({
          tenantId: context.tenantId,
          classId: klass.id,
          subjectId,
          branchProgramId: klass.branchProgramId,
          branchId: klass.branchId,
        })),
      );
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "school_class.subjects_set",
      resourceType: "school_class",
      resourceId: klass.id,
      newValues: { subjectIds: wanted },
    });
  });
}
