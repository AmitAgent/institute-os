import { and, asc, eq, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import { writeAuditLog, type DbTransaction } from "@/modules/audit";
import {
  assertCan,
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { PEOPLE_PAGE_SIZE } from "./constants";
import {
  DuplicateGuardianError,
  GuardianNotFoundError,
  StudentNotFoundError,
} from "./errors";
import { insertLink } from "./links";
import {
  changedFields,
  normalisePage,
  seesPeopleRecords,
  tenantNameFilter,
} from "./shared";
import {
  guardianInputSchema,
  idSchema,
  linkDetailsSchema,
  parseSearch,
  type GuardianInput,
  type LinkDetailsInput,
} from "./validators";

/**
 * Staff creating, reading and editing GUARDIAN records (Phase 10, ADR-0009). A guardian is a person with a name
 * and a phone number. The phone is only a way to reach them: it is not unique, it is never searched, and two
 * guardians who share one number stay two separate people with no link between them.
 *
 * Reading needs `guardians.read`; creating and editing need `guardians.manage` and all-branch scope. Creating a
 * guardian from a student's page also links them to that student, still UNVERIFIED, in the same transaction.
 */
export type GuardianSummary = { id: string; fullName: string; phone: string };
export type GuardianDetail = GuardianSummary & {
  email: string | null;
  createdAt: Date;
  updatedAt: Date;
};
export type GuardianList = {
  items: GuardianSummary[];
  page: number;
  hasNext: boolean;
};

/** Alphabetical. `search` matches part of the NAME only; a phone number is not a way to find a person here. */
export async function listGuardians(
  db: Database,
  context: AccessContext,
  options: { search?: string; page?: number } = {},
): Promise<GuardianList> {
  assertCan(context, "guardians.read");
  const page = normalisePage(options.page);
  if (!seesPeopleRecords(context)) return { items: [], page, hasNext: false };
  const rows = await db
    .select({
      id: schema.guardians.id,
      fullName: schema.guardians.fullName,
      phone: schema.guardians.phone,
    })
    .from(schema.guardians)
    .where(
      tenantNameFilter(
        context.tenantId,
        schema.guardians,
        parseSearch(options.search),
      ),
    )
    .orderBy(asc(schema.guardians.fullName), asc(schema.guardians.id))
    .limit(PEOPLE_PAGE_SIZE + 1)
    .offset((page - 1) * PEOPLE_PAGE_SIZE);
  return {
    items: rows.slice(0, PEOPLE_PAGE_SIZE),
    page,
    hasNext: rows.length > PEOPLE_PAGE_SIZE,
  };
}

export async function getGuardian(
  db: Database,
  context: AccessContext,
  guardianId: string,
): Promise<GuardianDetail> {
  assertCan(context, "guardians.read");
  const id = idSchema.safeParse(guardianId);
  if (!id.success || !seesPeopleRecords(context))
    throw new GuardianNotFoundError();
  const [row] = await db
    .select({
      id: schema.guardians.id,
      fullName: schema.guardians.fullName,
      phone: schema.guardians.phone,
      email: schema.guardians.email,
      createdAt: schema.guardians.createdAt,
      updatedAt: schema.guardians.updatedAt,
    })
    .from(schema.guardians)
    .where(
      and(
        eq(schema.guardians.tenantId, context.tenantId),
        eq(schema.guardians.id, id.data),
      ),
    );
  if (!row) throw new GuardianNotFoundError();
  return row;
}

/** The last 10 digits of a phone number, so "+91 98765 43210", "098765-43210" and "9876543210" compare equal. */
export function phoneKey(phone: string): string {
  return phone.replace(/\D/g, "").slice(-10);
}

/** A name compared without case or extra spaces: "  sandeep   KUMAR " and "Sandeep Kumar" are the same name. */
export function nameKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Creating a guardian is refused when the same person already exists in this institute: the same name AND the
 * same phone number. A shared phone number alone is still fine (a mother and a grandmother can share one), so
 * this only stops the same person being typed in twice. Staff should link the existing record instead.
 */
async function assertNotDuplicateGuardian(
  tx: DbTransaction,
  tenantId: string,
  data: { fullName: string; phone: string },
): Promise<void> {
  const key = phoneKey(data.phone);
  const candidates = await tx
    .select({ fullName: schema.guardians.fullName })
    .from(schema.guardians)
    .where(
      and(
        eq(schema.guardians.tenantId, tenantId),
        sql`right(regexp_replace(${schema.guardians.phone}, '[^0-9]', '', 'g'), 10) = ${key}`,
      ),
    );
  const wanted = nameKey(data.fullName);
  if (candidates.some((row) => nameKey(row.fullName) === wanted)) {
    throw new DuplicateGuardianError();
  }
}

export async function createGuardian(
  db: Database,
  context: AccessContext,
  input: GuardianInput,
  linkTo?: { studentId: string; details: LinkDetailsInput },
): Promise<{ id: string; linkId: string | null }> {
  assertCanAcrossAllBranches(context, "guardians.manage");
  const data = guardianInputSchema.parse(input);
  let link: {
    studentId: string;
    details: ReturnType<typeof linkDetailsSchema.parse>;
  } | null = null;
  if (linkTo) {
    assertCan(context, "students.read");
    const studentId = idSchema.safeParse(linkTo.studentId);
    if (!studentId.success) throw new StudentNotFoundError();
    link = {
      studentId: studentId.data,
      details: linkDetailsSchema.parse(linkTo.details),
    };
  }
  return db.transaction(async (tx) => {
    if (link) {
      const [student] = await tx
        .select({ id: schema.students.id })
        .from(schema.students)
        .where(
          and(
            eq(schema.students.tenantId, context.tenantId),
            eq(schema.students.id, link.studentId),
          ),
        );
      if (!student) throw new StudentNotFoundError();
    }
    await assertNotDuplicateGuardian(tx, context.tenantId, data);
    const [created] = await tx
      .insert(schema.guardians)
      .values({
        tenantId: context.tenantId,
        fullName: data.fullName,
        phone: data.phone,
        email: data.email ?? null,
      })
      .returning({ id: schema.guardians.id });
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "guardian.created",
      resourceType: "guardian",
      resourceId: created!.id,
      requestId: context.requestId ?? null,
    });
    const linked = link
      ? await insertLink(tx, context, {
          studentId: link.studentId,
          guardianId: created!.id,
          details: link.details,
        })
      : null;
    return { id: created!.id, linkId: linked?.id ?? null };
  });
}

export async function updateGuardian(
  db: Database,
  context: AccessContext,
  guardianId: string,
  input: GuardianInput,
): Promise<{ changed: boolean }> {
  assertCanAcrossAllBranches(context, "guardians.manage");
  const data = guardianInputSchema.parse(input);
  const id = idSchema.safeParse(guardianId);
  if (!id.success) throw new GuardianNotFoundError();
  return db.transaction(async (tx) => {
    const [before] = await tx
      .select({
        id: schema.guardians.id,
        fullName: schema.guardians.fullName,
        phone: schema.guardians.phone,
        email: schema.guardians.email,
      })
      .from(schema.guardians)
      .where(
        and(
          eq(schema.guardians.tenantId, context.tenantId),
          eq(schema.guardians.id, id.data),
        ),
      )
      .for("update");
    if (!before) throw new GuardianNotFoundError();
    const next = {
      fullName: data.fullName,
      phone: data.phone,
      email: data.email === undefined ? before.email : data.email,
    };
    const fields = changedFields(
      { fullName: before.fullName, phone: before.phone, email: before.email },
      next,
    );
    if (fields.length === 0) return { changed: false };
    await tx
      .update(schema.guardians)
      .set(next)
      .where(eq(schema.guardians.id, before.id));
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "guardian.updated",
      resourceType: "guardian",
      resourceId: before.id,
      newValues: { changedFields: fields },
      requestId: context.requestId ?? null,
    });
    return { changed: true };
  });
}
