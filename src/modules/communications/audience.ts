import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { schema, type Database } from "@/lib/db";
import type { GuardianAccessArea } from "@/lib/db/schema";
import { listStudentsGuardianMayAccess } from "@/modules/students/access";

/**
 * Which notices ONE guardian may see (Phase 21A.1, ADR-0028). Worked out on the server on every call, from nothing
 * but the institute and the guardian id that the session resolved:
 *
 * 1. the guardian's VERIFIED, ACTIVE links that allow "notices" (no such link: nothing at all, not even notices
 *    addressed to the guardian by name);
 * 2. those children's ACTIVE enrollments that staff left visible to guardians: their branches and programs;
 * 3. those enrollments' CURRENT section placements (and so classes) and OPEN batch assignments.
 *
 * A notice is visible when it is published, its start has come, its end has not passed, and ANY of its audiences
 * matches: the whole institute, one of those branches, programs, classes, sections or batches, or this guardian.
 * Drafts and expired notices never match.
 */
export type GuardianAudienceFacts = {
  guardianId: string;
  branchIds: string[];
  programIds: string[];
  classIds: string[];
  sectionIds: string[];
  batchIds: string[];
};

/**
 * Also used by homework and resources (Phase 23A.2): `area` names the link permission that must allow it, and
 * `studentId` narrows the facts to one child (so the portal can say which child an item is for).
 */
export async function guardianAudienceFacts(
  db: Database,
  tenantId: string,
  guardianId: string,
  options: { area?: GuardianAccessArea; studentId?: string } = {},
): Promise<GuardianAudienceFacts | null> {
  const area = options.area ?? "notices";
  const grants = (
    await listStudentsGuardianMayAccess(db, { tenantId, guardianId })
  ).filter(
    (g) =>
      g.permittedAccess.includes(area) &&
      (options.studentId === undefined || g.studentId === options.studentId),
  );
  if (grants.length === 0) return null;
  const en = schema.studentEnrollments;
  const bp = schema.branchPrograms;
  const enrollments = await db
    .select({ id: en.id, branchId: en.branchId, programId: bp.programId })
    .from(en)
    .innerJoin(
      bp,
      and(eq(bp.tenantId, en.tenantId), eq(bp.id, en.branchProgramId)),
    )
    .where(
      and(
        eq(en.tenantId, tenantId),
        inArray(
          en.studentId,
          grants.map((g) => g.studentId),
        ),
        eq(en.status, "active"),
        eq(en.visibleToGuardians, true),
      ),
    );
  const enrollmentIds = enrollments.map((e) => e.id);
  const pl = schema.enrollmentPlacements;
  const eba = schema.enrollmentBatchAssignments;
  const placements = enrollmentIds.length
    ? await db
        .select({ sectionId: pl.sectionId, classId: pl.classId })
        .from(pl)
        .where(
          and(
            eq(pl.tenantId, tenantId),
            inArray(pl.enrollmentId, enrollmentIds),
            isNull(pl.endedAt),
          ),
        )
    : [];
  const batches = enrollmentIds.length
    ? await db
        .select({ batchId: eba.batchId })
        .from(eba)
        .where(
          and(
            eq(eba.tenantId, tenantId),
            inArray(eba.enrollmentId, enrollmentIds),
            isNull(eba.endedAt),
          ),
        )
    : [];
  const unique = (values: string[]) => [...new Set(values)];
  return {
    guardianId,
    branchIds: unique(enrollments.map((e) => e.branchId)),
    programIds: unique(enrollments.map((e) => e.programId)),
    classIds: unique(placements.map((p) => p.classId)),
    sectionIds: unique(placements.map((p) => p.sectionId)),
    batchIds: unique(batches.map((b) => b.batchId)),
  };
}

export type GuardianNotice = {
  id: string;
  title: string;
  body: string;
  visibleFrom: Date;
  expiresAt: Date | null;
};

export const GUARDIAN_NOTICE_LIMIT = 50;

/** The visible notices for this guardian, newest first. Empty for anyone without a notices-permitting link. */
export async function listNoticesForGuardian(
  db: Database,
  tenantId: string,
  guardianId: string,
): Promise<GuardianNotice[]> {
  const facts = await guardianAudienceFacts(db, tenantId, guardianId);
  if (!facts) return [];
  const n = schema.notices;
  const a = schema.noticeAudiences;
  const among = (column: AnyPgColumn, ids: string[]): SQL =>
    ids.length ? inArray(column, ids) : sql`false`;
  const matches = or(
    eq(a.scope, "institute"),
    and(eq(a.scope, "guardian"), eq(a.guardianId, facts.guardianId)),
    and(eq(a.scope, "branch"), among(a.branchId, facts.branchIds)),
    and(eq(a.scope, "program"), among(a.programId, facts.programIds)),
    and(eq(a.scope, "class"), among(a.classId, facts.classIds)),
    and(eq(a.scope, "section"), among(a.sectionId, facts.sectionIds)),
    and(eq(a.scope, "batch"), among(a.batchId, facts.batchIds)),
  )!;
  const rows = await db
    .select({
      id: n.id,
      title: n.title,
      body: n.body,
      visibleFrom: n.visibleFrom,
      expiresAt: n.expiresAt,
    })
    .from(n)
    .where(
      and(
        eq(n.tenantId, tenantId),
        eq(n.status, "published"),
        lte(n.visibleFrom, sql`now()`),
        or(isNull(n.expiresAt), gt(n.expiresAt, sql`now()`)),
        sql`exists (select 1 from ${a} where ${a.tenantId} = ${n.tenantId} and ${a.noticeId} = ${n.id} and ${matches})`,
      ),
    )
    .orderBy(desc(n.visibleFrom), desc(n.id))
    .limit(GUARDIAN_NOTICE_LIMIT);
  return rows.map((row) => ({ ...row, visibleFrom: row.visibleFrom! }));
}
