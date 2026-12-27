import { createHash, randomUUID } from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import { messages } from "@/lib/messages";
import { lockBatchesInOrder } from "@/modules/academics-coaching/seats";
import {
  auditBase,
  isUniqueViolation,
} from "@/modules/academics-school/shared";
import {
  writeAuditLog,
  writeAuditLogs,
  type AuditEntry,
  type DbTransaction,
} from "@/modules/audit";
import {
  assertCan,
  assertCanAcrossAllBranches,
  can,
  hasAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { issueAdmissionNumbers } from "@/modules/students/admission-number";
import { insertActiveEnrollments } from "@/modules/students/enrollments";
import { groupKey, loadGroups, type ImportGroup } from "./groups";
import {
  ownNumber,
  planImport,
  type ImportPlan,
  type PlannedGuardian,
} from "./plan";
import { readRows, type RowProblem } from "./rows";
import { readSheet, SheetError } from "./spreadsheet";

/**
 * Bringing in a school's student list from Excel or CSV (Phase 104, ADR-0104): student, guardian, the unverified link
 * between them, an active enrollment with its fee account, and the class or batch. It does what staff would do by hand,
 * child by child, so it needs the same permissions and writes the same activity-log rows, plus one for the import.
 *
 *  - `previewImport` saves nothing, not even the file. `importStudents` gets the same file again and checks it again.
 *  - All or nothing: with one wrong row nothing is imported, and everything is written in one transaction.
 *  - No sign-ins are made, no messages are sent, no fees are charged and nobody is marked as a verified guardian.
 */
export type ImportSummary = {
  students: number;
  newGuardians: number;
  knownGuardians: number;
  groups: { label: string; students: number }[];
};
export type ImportPreview =
  | { status: "refused"; problem: string }
  | {
      status: "problems";
      total: number;
      problems: RowProblem[];
    }
  | {
      status: "ready";
      /** Names the exact file that was checked. */
      fingerprint: string;
      summary: ImportSummary;
      /** The first few, so people can see that the columns were understood. */
      sample: {
        number: number;
        studentName: string;
        dateOfBirth: string;
        group: string;
        guardianName: string;
        phone: string;
      }[];
    };
export type ImportResult =
  ImportPreview | { status: "done"; summary: ImportSummary };

const SAMPLE_ROWS = 5;
const CHUNK = 500;

/** Everything the import does, a person could do by hand with these. */
export const canImportStudents = (context: AccessContext): boolean =>
  hasAllBranches(context) &&
  can(context, "students.manage") &&
  can(context, "students.read") &&
  can(context, "guardians.manage") &&
  can(context, "enrollments.manage") &&
  can(context, "academics.read");

function assertMayImport(context: AccessContext) {
  assertCanAcrossAllBranches(context, "students.manage");
  assertCanAcrossAllBranches(context, "guardians.manage");
  assertCan(context, "students.read");
  assertCan(context, "enrollments.manage");
  assertCan(context, "academics.read");
}

async function timeZoneOf(db: Database, tenantId: string): Promise<string> {
  const [row] = await db
    .select({ timeZone: schema.tenantSettings.timezone })
    .from(schema.tenantSettings)
    .where(eq(schema.tenantSettings.tenantId, tenantId));
  return row?.timeZone ?? "Asia/Kolkata";
}

/** The classes and batches a file may name, for the page and the template. */
export async function listImportGroups(
  db: Database,
  context: AccessContext,
): Promise<{ yearName: string | null; labels: string[] }> {
  assertMayImport(context);
  const { yearName, groups } = await loadGroups(
    db,
    context.tenantId,
    await timeZoneOf(db, context.tenantId),
  );
  return { yearName, labels: groups.map((g) => g.label) };
}

function readFile(bytes: Buffer) {
  try {
    return readRows(readSheet(bytes));
  } catch (error) {
    if (error instanceof SheetError)
      return {
        ok: false as const,
        problem: messages.studentImport.fileProblems[error.problem],
      };
    throw error;
  }
}
const fingerprintOf = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

const summaryOf = ({ students }: ImportPlan): ImportSummary => {
  const guardians = new Set(students.map((s) => s.guardian));
  const known = [...guardians].filter((g) => g.existingId).length;
  const groups = new Map<ImportGroup, number>();
  for (const { group } of students)
    groups.set(group, (groups.get(group) ?? 0) + 1);
  return {
    students: students.length,
    newGuardians: guardians.size - known,
    knownGuardians: known,
    groups: [...groups].map(([group, n]) => ({
      label: group.label,
      students: n,
    })),
  };
};

export async function previewImport(
  db: Database,
  context: AccessContext,
  bytes: Buffer,
): Promise<ImportPreview> {
  assertMayImport(context);
  const read = readFile(bytes);
  if (!read.ok) return { status: "refused", problem: read.problem };
  const { groups } = await loadGroups(
    db,
    context.tenantId,
    await timeZoneOf(db, context.tenantId),
  );
  const plan = await planImport(db, context.tenantId, read.rows, groups);
  const problems = [...read.problems, ...plan.problems].sort(
    (a, b) => a.number - b.number,
  );
  if (problems.length)
    return { status: "problems", total: read.total, problems };
  return {
    status: "ready",
    fingerprint: fingerprintOf(bytes),
    summary: summaryOf(plan),
    sample: plan.students.slice(0, SAMPLE_ROWS).map(({ row, group }) => ({
      number: row.number,
      studentName: row.studentName,
      dateOfBirth: row.dateOfBirth,
      group: group.label,
      guardianName: row.guardianName,
      phone: row.phone,
    })),
  };
}

/** Imports the file that `previewImport` found ready. Anything that changed since then is found and shown again. */
export async function importStudents(
  db: Database,
  context: AccessContext,
  bytes: Buffer,
  fingerprint: string,
): Promise<ImportResult> {
  assertMayImport(context);
  if (fingerprintOf(bytes) !== fingerprint)
    return previewImport(db, context, bytes);
  const read = readFile(bytes);
  if (!read.ok) return { status: "refused", problem: read.problem };
  if (read.problems.length) return previewImport(db, context, bytes);
  const timeZone = await timeZoneOf(db, context.tenantId);
  try {
    return await db.transaction(async (tx) => {
      // One import at a time: a second click waits here, and then finds the students already there.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`student_import:${context.tenantId}`}, 0))`,
      );
      const named = new Set(read.rows.map((r) => groupKey(r.group)));
      const before = await loadGroups(tx, context.tenantId, timeZone);
      await lockGroups(
        tx,
        context.tenantId,
        before.groups.filter((g) => [...g.keys].some((k) => named.has(k))),
      );
      // Read again now that nobody else can archive a class or take a seat.
      const { groups } = await loadGroups(tx, context.tenantId, timeZone);
      const plan = await planImport(tx, context.tenantId, read.rows, groups);
      if (plan.problems.length)
        return {
          status: "problems" as const,
          total: read.total,
          problems: plan.problems,
        };
      await write(tx, context, plan);
      const summary = summaryOf(plan);
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "students.imported",
        resourceType: "student_import",
        resourceId: randomUUID(),
        newValues: {
          students: summary.students,
          newGuardians: summary.newGuardians,
          knownGuardians: summary.knownGuardians,
          groups: summary.groups.length,
          file: fingerprint,
        },
      });
      return { status: "done" as const, summary };
    });
  } catch (error) {
    // Somebody typed the same admission number by hand in the same moment.
    if (isUniqueViolation(error, "students_tenant_admission_number_key"))
      return previewImport(db, context, bytes);
    throw error;
  }
}

/** The order every other write uses: batches, then sections, then the branch-program pairs. */
async function lockGroups(
  tx: DbTransaction,
  tenantId: string,
  groups: ImportGroup[],
) {
  const ids = (kind: ImportGroup["kind"]) =>
    groups.filter((g) => g.kind === kind).map((g) => g.id);
  await lockBatchesInOrder(tx, tenantId, ids("batch"));
  const sec = schema.schoolSections;
  const sections = ids("section");
  if (sections.length)
    await tx
      .select({ id: sec.id })
      .from(sec)
      .where(and(eq(sec.tenantId, tenantId), inArray(sec.id, sections)))
      .orderBy(asc(sec.id))
      .for("share");
  const bp = schema.branchPrograms;
  const pairs = [...new Set(groups.map((g) => g.branchProgramId))];
  if (pairs.length)
    await tx
      .select({ id: bp.id })
      .from(bp)
      .where(and(eq(bp.tenantId, tenantId), inArray(bp.id, pairs)))
      .orderBy(asc(bp.id))
      .for("share");
}

async function write(
  tx: DbTransaction,
  context: AccessContext,
  plan: ImportPlan,
) {
  const { tenantId, userId } = context;
  const audit: AuditEntry[] = [];
  const log = (
    action: string,
    resourceType: string,
    resourceId: string,
    newValues: Record<string, unknown> | null = null,
  ) =>
    audit.push({
      ...auditBase(context),
      action,
      resourceType,
      resourceId,
      newValues,
    });
  const inChunks = async <T>(rows: T[], insert: (part: T[]) => unknown) => {
    for (let i = 0; i < rows.length; i += CHUNK)
      await insert(rows.slice(i, i + CHUNK));
  };

  const without = plan.students.filter((s) => !s.row.admissionNumber).length;
  const highest = Math.max(
    0,
    ...plan.students.map((s) => ownNumber(s.row.admissionNumber) ?? 0),
  );
  const numbers =
    without || highest
      ? await issueAdmissionNumbers(tx, tenantId, without, highest)
      : [];
  const guardianIds = new Map<PlannedGuardian, string>();
  for (const { guardian } of plan.students)
    if (!guardianIds.has(guardian))
      guardianIds.set(guardian, guardian.existingId ?? randomUUID());
  let next = 0;
  const all = plan.students.map((s) => ({
    ...s,
    studentId: randomUUID(),
    enrollmentId: randomUUID(),
    guardianId: guardianIds.get(s.guardian)!,
    admissionNumber: s.row.admissionNumber ?? numbers[next++]!,
  }));

  await inChunks(all, (part) =>
    tx.insert(schema.students).values(
      part.map((s) => ({
        id: s.studentId,
        tenantId,
        fullName: s.row.studentName,
        dateOfBirth: s.row.dateOfBirth,
        gender: s.row.gender,
        admissionNumber: s.admissionNumber,
      })),
    ),
  );
  const newGuardians = [...guardianIds].filter(([g]) => !g.existingId);
  await inChunks(newGuardians, (part) =>
    tx.insert(schema.guardians).values(
      part.map(([g, id]) => ({
        id,
        tenantId,
        fullName: g.fullName,
        phone: g.phone,
        email: g.email,
      })),
    ),
  );
  // Unverified, no messages, nothing to see: the same start as a link made by hand (ADR-0009).
  const links = all.map((s) => ({
    id: randomUUID(),
    tenantId,
    studentId: s.studentId,
    guardianId: s.guardianId,
    relationshipType: s.row.relation,
    isPrimaryContact: true,
  }));
  await inChunks(links, (part) =>
    tx.insert(schema.studentGuardians).values(part),
  );
  await insertActiveEnrollments(
    tx,
    context,
    all.map((s) => ({
      id: s.enrollmentId,
      studentId: s.studentId,
      branchProgramId: s.group.branchProgramId,
      branchId: s.group.branchId,
    })),
  );
  const placed = (kind: ImportGroup["kind"]) =>
    all
      .filter((s) => s.group.kind === kind)
      .map((s) => ({ ...s, id: randomUUID() }));
  const sections = placed("section");
  await inChunks(sections, (part) =>
    tx.insert(schema.enrollmentPlacements).values(
      part.map((s) => ({
        id: s.id,
        tenantId,
        enrollmentId: s.enrollmentId,
        branchProgramId: s.group.branchProgramId,
        branchId: s.group.branchId,
        academicYearId: s.group.academicYearId!,
        classId: s.group.classId!,
        sectionId: s.group.id,
        placedByUserId: userId,
      })),
    ),
  );
  const batches = placed("batch");
  await inChunks(batches, (part) =>
    tx.insert(schema.enrollmentBatchAssignments).values(
      part.map((s) => ({
        id: s.id,
        tenantId,
        enrollmentId: s.enrollmentId,
        batchId: s.group.id,
        courseId: s.group.courseId!,
        branchProgramId: s.group.branchProgramId,
        branchId: s.group.branchId,
        assignedByUserId: userId,
      })),
    ),
  );

  for (const s of all) {
    log("student.created", "student", s.studentId, { source: "import" });
    if (!s.row.admissionNumber)
      log("student.admission_number_issued", "student", s.studentId);
  }
  for (const [, id] of newGuardians)
    log("guardian.created", "guardian", id, { source: "import" });
  for (const l of links)
    log("student_guardian.linked", "student_guardian", l.id, {
      studentId: l.studentId,
      guardianId: l.guardianId,
      relationshipType: l.relationshipType,
      verificationStatus: "unverified",
    });
  for (const s of sections)
    log("enrollment_placement.placed", "enrollment_placement", s.id, {
      enrollmentId: s.enrollmentId,
      academicYearId: s.group.academicYearId,
      classId: s.group.classId,
      sectionId: s.group.id,
    });
  for (const s of batches)
    log(
      "enrollment_batch_assignment.assigned",
      "enrollment_batch_assignment",
      s.id,
      {
        enrollmentId: s.enrollmentId,
        batchId: s.group.id,
        courseId: s.group.courseId,
      },
    );
  await writeAuditLogs(tx, audit);
}
