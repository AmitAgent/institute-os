import { and, asc, eq } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type { Gender } from "@/lib/db/schema/students";
import { writeAuditLog } from "@/modules/audit";
import {
  assertCan,
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { PEOPLE_PAGE_SIZE } from "./constants";
import { StudentNotFoundError } from "./errors";
import {
  changedFields,
  normalisePage,
  studentVisibility,
  tenantNameFilter,
} from "./shared";
import {
  idSchema,
  parseSearch,
  studentInputSchema,
  type StudentInput,
} from "./validators";

/**
 * Staff creating, reading and editing STUDENT records (Phase 10, ADR-0009). A student is a person: a name and an
 * optional date of birth and gender. Program and branch live on enrollments (./enrollments); the admission number is issued when
 * the first enrollment is activated (Phase 11). There is no delete.
 *
 * Every function takes an AccessContext: the institute comes from it, never from the input, and every query
 * filters by it. Reading needs `students.read`; creating and editing need `students.manage` and all-branch
 * scope. Someone limited to some branches reads only students enrolled in those branches (`studentVisibility`).
 * A student of another institute, one that does not exist, or one outside the person's branches, gives the same
 * "not found". The activity log gets the student's id and the NAMES of changed fields, never the values.
 */
export type StudentSummary = {
  id: string;
  fullName: string;
  dateOfBirth: string | null;
  /** NULL until the student's first enrollment is activated (Phase 11). */
  admissionNumber: string | null;
};

export type StudentDetail = StudentSummary & {
  gender: Gender | null;
  createdAt: Date;
  updatedAt: Date;
};

export type StudentList = {
  items: StudentSummary[];
  page: number;
  hasNext: boolean;
};

/** Alphabetical. `search` matches part of the name; `page` starts at 1. */
export async function listStudents(
  db: Database,
  context: AccessContext,
  options: { search?: string; page?: number } = {},
): Promise<StudentList> {
  assertCan(context, "students.read");
  const page = normalisePage(options.page);
  const rows = await db
    .select({
      id: schema.students.id,
      fullName: schema.students.fullName,
      dateOfBirth: schema.students.dateOfBirth,
      admissionNumber: schema.students.admissionNumber,
    })
    .from(schema.students)
    .where(
      and(
        tenantNameFilter(
          context.tenantId,
          schema.students,
          parseSearch(options.search),
        ),
        studentVisibility(context) ?? undefined,
      ),
    )
    .orderBy(asc(schema.students.fullName), asc(schema.students.id))
    .limit(PEOPLE_PAGE_SIZE + 1)
    .offset((page - 1) * PEOPLE_PAGE_SIZE);
  return {
    items: rows.slice(0, PEOPLE_PAGE_SIZE),
    page,
    hasNext: rows.length > PEOPLE_PAGE_SIZE,
  };
}

export async function getStudent(
  db: Database,
  context: AccessContext,
  studentId: string,
): Promise<StudentDetail> {
  assertCan(context, "students.read");
  const id = idSchema.safeParse(studentId);
  if (!id.success) throw new StudentNotFoundError();
  const [row] = await db
    .select({
      id: schema.students.id,
      fullName: schema.students.fullName,
      dateOfBirth: schema.students.dateOfBirth,
      gender: schema.students.gender,
      admissionNumber: schema.students.admissionNumber,
      createdAt: schema.students.createdAt,
      updatedAt: schema.students.updatedAt,
    })
    .from(schema.students)
    .where(
      and(
        eq(schema.students.tenantId, context.tenantId),
        eq(schema.students.id, id.data),
        studentVisibility(context) ?? undefined,
      ),
    );
  if (!row) throw new StudentNotFoundError();
  return row;
}

export async function createStudent(
  db: Database,
  context: AccessContext,
  input: StudentInput,
): Promise<{ id: string }> {
  assertCanAcrossAllBranches(context, "students.manage");
  const data = studentInputSchema.parse(input);
  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(schema.students)
      .values({
        tenantId: context.tenantId,
        fullName: data.fullName,
        dateOfBirth: data.dateOfBirth,
        gender: data.gender ?? null,
      })
      .returning({ id: schema.students.id });
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "student.created",
      resourceType: "student",
      resourceId: created!.id,
      requestId: context.requestId ?? null,
    });
    return { id: created!.id };
  });
}

export async function updateStudent(
  db: Database,
  context: AccessContext,
  studentId: string,
  input: StudentInput,
): Promise<{ changed: boolean }> {
  assertCanAcrossAllBranches(context, "students.manage");
  const data = studentInputSchema.parse(input);
  const id = idSchema.safeParse(studentId);
  if (!id.success) throw new StudentNotFoundError();
  return db.transaction(async (tx) => {
    const [before] = await tx
      .select({
        id: schema.students.id,
        fullName: schema.students.fullName,
        dateOfBirth: schema.students.dateOfBirth,
        gender: schema.students.gender,
      })
      .from(schema.students)
      .where(
        and(
          eq(schema.students.tenantId, context.tenantId),
          eq(schema.students.id, id.data),
        ),
      )
      .for("update");
    if (!before) throw new StudentNotFoundError();
    const next = {
      fullName: data.fullName,
      dateOfBirth: data.dateOfBirth,
      gender: data.gender === undefined ? before.gender : data.gender,
    };
    const fields = changedFields(
      {
        fullName: before.fullName,
        dateOfBirth: before.dateOfBirth,
        gender: before.gender,
      },
      next,
    );
    if (fields.length === 0) return { changed: false };
    await tx
      .update(schema.students)
      .set(next)
      .where(eq(schema.students.id, before.id));
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "student.updated",
      resourceType: "student",
      resourceId: before.id,
      newValues: { changedFields: fields },
      requestId: context.requestId ?? null,
    });
    return { changed: true };
  });
}
