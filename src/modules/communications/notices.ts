import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type { NoticeAudienceScope, NoticeStatus } from "@/lib/db/schema";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import {
  assertCan,
  canAccessBranch,
  hasAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  NoticeAudienceUnavailableError,
  NoticeExpiryError,
  NoticeNeedsAudienceError,
  NoticeNotDraftError,
  NoticeNotFoundError,
  NoticeNotPublishedError,
} from "./errors";
import {
  idSchema,
  noticeDraftSchema,
  publishSchema,
  type AudienceInput,
  type NoticeDraftInput,
  type PublishInput,
} from "./validators";

/**
 * Staff side of notices (Phase 21A.1, ADR-0028). `notices.manage` writes drafts, chooses audiences, publishes and
 * expires; `notices.read` lists. Branch-limited staff may only target their own branches, classes, sections and
 * batches, and only see notices whose every audience is in their branches. The whole institute, a program (which
 * spans branches) and named guardians need access to every branch.
 */
const n = schema.notices;
const a = schema.noticeAudiences;

export async function institutionTimeZone(db: DbExecutor, tenantId: string) {
  const [row] = await db
    .select({ timezone: schema.tenantSettings.timezone })
    .from(schema.tenantSettings)
    .where(eq(schema.tenantSettings.tenantId, tenantId));
  return row?.timezone ?? "Asia/Kolkata";
}

/** A `datetime-local` value as a timestamp in the institute's time zone (converted by PostgreSQL). */
const localToTimestamp = (value: string, timeZone: string) =>
  sql`(${value}::timestamp at time zone ${timeZone})`;

type AudienceColumns = {
  scope: NoticeAudienceScope;
  branchId: string | null;
  programId: string | null;
  classId: string | null;
  sectionId: string | null;
  batchId: string | null;
  guardianId: string | null;
};

/** Checks one audience against the institute and the person's branches, and returns its row columns. */
async function resolveAudience(
  tx: DbExecutor,
  context: AccessContext,
  input: AudienceInput,
): Promise<AudienceColumns> {
  const base: AudienceColumns = {
    scope: input.scope,
    branchId: null,
    programId: null,
    classId: null,
    sectionId: null,
    batchId: null,
    guardianId: null,
  };
  const t = context.tenantId;
  const id = input.targetId ?? "";
  const branchOf = async (): Promise<string | null> => {
    switch (input.scope) {
      case "branch": {
        const [row] = await tx
          .select({ id: schema.branches.id })
          .from(schema.branches)
          .where(
            and(eq(schema.branches.tenantId, t), eq(schema.branches.id, id)),
          );
        return row?.id ?? null;
      }
      case "class": {
        const [row] = await tx
          .select({ branchId: schema.schoolClasses.branchId })
          .from(schema.schoolClasses)
          .where(
            and(
              eq(schema.schoolClasses.tenantId, t),
              eq(schema.schoolClasses.id, id),
            ),
          );
        return row?.branchId ?? null;
      }
      case "section": {
        const [row] = await tx
          .select({ branchId: schema.schoolSections.branchId })
          .from(schema.schoolSections)
          .where(
            and(
              eq(schema.schoolSections.tenantId, t),
              eq(schema.schoolSections.id, id),
            ),
          );
        return row?.branchId ?? null;
      }
      case "batch": {
        const bat = schema.coachingBatches;
        const course = schema.coachingCourses;
        const [row] = await tx
          .select({ branchId: course.branchId })
          .from(bat)
          .innerJoin(
            course,
            and(eq(course.tenantId, bat.tenantId), eq(course.id, bat.courseId)),
          )
          .where(and(eq(bat.tenantId, t), eq(bat.id, id)));
        return row?.branchId ?? null;
      }
      default:
        return null;
    }
  };
  switch (input.scope) {
    case "institute":
      if (!hasAllBranches(context)) throw new NoticeAudienceUnavailableError();
      return base;
    case "program": {
      if (!hasAllBranches(context)) throw new NoticeAudienceUnavailableError();
      const [row] = await tx
        .select({ id: schema.programs.id })
        .from(schema.programs)
        .where(
          and(eq(schema.programs.tenantId, t), eq(schema.programs.id, id)),
        );
      if (!row) throw new NoticeAudienceUnavailableError();
      return { ...base, programId: id };
    }
    case "guardian": {
      if (!hasAllBranches(context)) throw new NoticeAudienceUnavailableError();
      const [row] = await tx
        .select({ id: schema.guardians.id })
        .from(schema.guardians)
        .where(
          and(eq(schema.guardians.tenantId, t), eq(schema.guardians.id, id)),
        );
      if (!row) throw new NoticeAudienceUnavailableError();
      return { ...base, guardianId: id };
    }
    default: {
      const branchId = await branchOf();
      if (!branchId || !canAccessBranch(context, branchId)) {
        throw new NoticeAudienceUnavailableError();
      }
      const column = `${input.scope}Id` as
        "branchId" | "classId" | "sectionId" | "batchId";
      return { ...base, [column]: id };
    }
  }
}

async function replaceAudiences(
  tx: DbExecutor,
  context: AccessContext,
  noticeId: string,
  audiences: AudienceInput[],
) {
  const rows: AudienceColumns[] = [];
  const seen = new Set<string>();
  for (const audience of audiences) {
    const key = `${audience.scope}:${audience.targetId ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(await resolveAudience(tx, context, audience));
  }
  await tx
    .delete(a)
    .where(and(eq(a.tenantId, context.tenantId), eq(a.noticeId, noticeId)));
  if (rows.length) {
    await tx
      .insert(a)
      .values(
        rows.map((row) => ({ ...row, tenantId: context.tenantId, noticeId })),
      );
  }
}

/** The notice row, locked, if it exists and every one of its audiences is within the person's branches. */
async function lockNotice(
  tx: DbExecutor,
  context: AccessContext,
  noticeId: string,
) {
  const id = idSchema.safeParse(noticeId);
  if (!id.success) throw new NoticeNotFoundError();
  const [row] = await tx
    .select({ id: n.id, status: n.status, expiresAt: n.expiresAt })
    .from(n)
    .where(and(eq(n.tenantId, context.tenantId), eq(n.id, id.data)))
    .for("update");
  if (!row) throw new NoticeNotFoundError();
  const rows =
    (await audienceRows(tx, context.tenantId, [row.id])).get(row.id) ?? [];
  const branches = hasAllBranches(context)
    ? new Map<string, string>()
    : await audienceBranches(tx, context.tenantId, rows);
  if (!withinBranches(context, rows, branches)) {
    throw new NoticeNotFoundError();
  }
  return { ...row, status: row.status as NoticeStatus };
}

export async function createNoticeDraft(
  db: Database,
  context: AccessContext,
  input: NoticeDraftInput,
): Promise<{ id: string }> {
  assertCan(context, "notices.manage");
  const data = noticeDraftSchema.parse(input);
  return db.transaction(async (tx) => {
    const tz = await institutionTimeZone(tx, context.tenantId);
    const [created] = await tx
      .insert(n)
      .values({
        tenantId: context.tenantId,
        title: data.title,
        body: data.body,
        expiresAt: data.expiresAt ? localToTimestamp(data.expiresAt, tz) : null,
        createdByUserId: context.userId,
      })
      .returning({ id: n.id });
    await replaceAudiences(tx, context, created!.id, data.audiences);
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "notice.created",
      resourceType: "notice",
      resourceId: created!.id,
      newValues: { audiences: data.audiences.length },
      requestId: context.requestId ?? null,
    });
    return { id: created!.id };
  });
}

export async function updateNoticeDraft(
  db: Database,
  context: AccessContext,
  noticeId: string,
  input: NoticeDraftInput,
): Promise<void> {
  assertCan(context, "notices.manage");
  const data = noticeDraftSchema.parse(input);
  await db.transaction(async (tx) => {
    const notice = await lockNotice(tx, context, noticeId);
    if (notice.status !== "draft") throw new NoticeNotDraftError();
    const tz = await institutionTimeZone(tx, context.tenantId);
    await tx
      .update(n)
      .set({
        title: data.title,
        body: data.body,
        expiresAt: data.expiresAt ? localToTimestamp(data.expiresAt, tz) : null,
      })
      .where(and(eq(n.tenantId, context.tenantId), eq(n.id, notice.id)));
    await replaceAudiences(tx, context, notice.id, data.audiences);
  });
}

/**
 * Publishes a draft now, or from a later time (`publishAt`, local time in the institute's zone). Needs at least one
 * audience, and an end (if any) after the start. After this nothing but expiring can change it.
 */
export async function publishNotice(
  db: Database,
  context: AccessContext,
  noticeId: string,
  input: PublishInput = {},
): Promise<void> {
  assertCan(context, "notices.manage");
  const data = publishSchema.parse(input);
  await db.transaction(async (tx) => {
    const notice = await lockNotice(tx, context, noticeId);
    if (notice.status !== "draft") throw new NoticeNotDraftError();
    const [audience] = await tx
      .select({ id: a.id })
      .from(a)
      .where(and(eq(a.tenantId, context.tenantId), eq(a.noticeId, notice.id)))
      .limit(1);
    if (!audience) throw new NoticeNeedsAudienceError();
    const tz = await institutionTimeZone(tx, context.tenantId);
    const start = data.publishAt
      ? sql`greatest(now(), ${localToTimestamp(data.publishAt, tz)})`
      : sql`now()`;
    const [check] = await tx
      .select({
        ok: sql<boolean>`${n.expiresAt} is null or ${n.expiresAt} > ${start}`,
      })
      .from(n)
      .where(and(eq(n.tenantId, context.tenantId), eq(n.id, notice.id)));
    if (!check?.ok) throw new NoticeExpiryError();
    await tx
      .update(n)
      .set({
        status: "published",
        visibleFrom: start,
        publishedByUserId: context.userId,
        publishedAt: sql`now()`,
      })
      .where(and(eq(n.tenantId, context.tenantId), eq(n.id, notice.id)));
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "notice.published",
      resourceType: "notice",
      resourceId: notice.id,
      newValues: { scheduled: Boolean(data.publishAt) },
      requestId: context.requestId ?? null,
    });
  });
}

/** Takes a published notice down for good. Guardians stop seeing it at once. */
export async function expireNotice(
  db: Database,
  context: AccessContext,
  noticeId: string,
): Promise<void> {
  assertCan(context, "notices.manage");
  await db.transaction(async (tx) => {
    const notice = await lockNotice(tx, context, noticeId);
    if (notice.status !== "published") throw new NoticeNotPublishedError();
    await tx
      .update(n)
      .set({
        status: "expired",
        expiredByUserId: context.userId,
        expiredAt: sql`now()`,
      })
      .where(and(eq(n.tenantId, context.tenantId), eq(n.id, notice.id)));
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "notice.expired",
      resourceType: "notice",
      resourceId: notice.id,
      requestId: context.requestId ?? null,
    });
  });
}

type AudienceRow = AudienceColumns & { id: string; noticeId: string };

async function audienceRows(
  db: DbExecutor,
  tenantId: string,
  noticeIds: string[],
): Promise<Map<string, AudienceRow[]>> {
  const map = new Map<string, AudienceRow[]>();
  if (noticeIds.length === 0) return map;
  const rows = await db
    .select({
      id: a.id,
      noticeId: a.noticeId,
      scope: a.scope,
      branchId: a.branchId,
      programId: a.programId,
      classId: a.classId,
      sectionId: a.sectionId,
      batchId: a.batchId,
      guardianId: a.guardianId,
    })
    .from(a)
    .where(and(eq(a.tenantId, tenantId), inArray(a.noticeId, noticeIds)))
    .orderBy(asc(a.createdAt), asc(a.id));
  for (const row of rows) {
    const list = map.get(row.noticeId) ?? [];
    list.push({ ...row, scope: row.scope as NoticeAudienceScope });
    map.set(row.noticeId, list);
  }
  return map;
}

/** Branch of each class, section and batch audience, so branch scope can be checked without one query per row. */
async function audienceBranches(
  db: DbExecutor,
  tenantId: string,
  rows: AudienceRow[],
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const ids = (
    scope: NoticeAudienceScope,
    pick: (r: AudienceRow) => string | null,
  ) =>
    rows
      .filter((r) => r.scope === scope)
      .map(pick)
      .filter((v): v is string => v !== null);
  const classIds = ids("class", (r) => r.classId);
  const sectionIds = ids("section", (r) => r.sectionId);
  const batchIds = ids("batch", (r) => r.batchId);
  if (classIds.length) {
    const c = schema.schoolClasses;
    for (const row of await db
      .select({ id: c.id, branchId: c.branchId })
      .from(c)
      .where(and(eq(c.tenantId, tenantId), inArray(c.id, classIds)))) {
      map.set(row.id, row.branchId);
    }
  }
  if (sectionIds.length) {
    const s = schema.schoolSections;
    for (const row of await db
      .select({ id: s.id, branchId: s.branchId })
      .from(s)
      .where(and(eq(s.tenantId, tenantId), inArray(s.id, sectionIds)))) {
      map.set(row.id, row.branchId);
    }
  }
  if (batchIds.length) {
    const b = schema.coachingBatches;
    const course = schema.coachingCourses;
    for (const row of await db
      .select({ id: b.id, branchId: course.branchId })
      .from(b)
      .innerJoin(
        course,
        and(eq(course.tenantId, b.tenantId), eq(course.id, b.courseId)),
      )
      .where(and(eq(b.tenantId, tenantId), inArray(b.id, batchIds)))) {
      map.set(row.id, row.branchId);
    }
  }
  return map;
}

/** True when every audience is in the person's branches (always true with all-branch access). */
function withinBranches(
  context: AccessContext,
  rows: AudienceRow[],
  branches: Map<string, string>,
): boolean {
  if (hasAllBranches(context)) return true;
  return rows.every((row) => {
    if (row.scope === "branch") return canAccessBranch(context, row.branchId!);
    const target = row.classId ?? row.sectionId ?? row.batchId;
    if (
      row.scope === "class" ||
      row.scope === "section" ||
      row.scope === "batch"
    ) {
      const branchId = branches.get(target!);
      return branchId !== undefined && canAccessBranch(context, branchId);
    }
    return false;
  });
}

export type AudienceView = {
  scope: NoticeAudienceScope;
  targetId: string | null;
  label: string;
};

export type NoticeView = {
  id: string;
  title: string;
  body: string;
  status: NoticeStatus;
  /** Published but its start is still ahead. */
  scheduled: boolean;
  /** Published but its end has passed. */
  ended: boolean;
  visibleFrom: Date | null;
  expiresAt: Date | null;
  createdAt: Date;
  publishedAt: Date | null;
  expiredAt: Date | null;
  audiences: AudienceView[];
};

async function labelAudiences(
  db: DbExecutor,
  tenantId: string,
  rows: AudienceRow[],
): Promise<Map<string, string>> {
  const labels = new Map<string, string>();
  const pick = (
    scope: NoticeAudienceScope,
    f: (r: AudienceRow) => string | null,
  ) => [
    ...new Set(
      rows
        .filter((r) => r.scope === scope)
        .map(f)
        .filter((v): v is string => v !== null),
    ),
  ];
  const t = tenantId;
  const br = schema.branches;
  const branchIds = pick("branch", (r) => r.branchId);
  if (branchIds.length) {
    for (const row of await db
      .select({ id: br.id, name: br.name })
      .from(br)
      .where(and(eq(br.tenantId, t), inArray(br.id, branchIds)))) {
      labels.set(row.id, row.name);
    }
  }
  const programIds = pick("program", (r) => r.programId);
  if (programIds.length) {
    const p = schema.programs;
    for (const row of await db
      .select({ id: p.id, name: p.name })
      .from(p)
      .where(and(eq(p.tenantId, t), inArray(p.id, programIds)))) {
      labels.set(row.id, row.name);
    }
  }
  const classIds = pick("class", (r) => r.classId);
  if (classIds.length) {
    const c = schema.schoolClasses;
    for (const row of await db
      .select({ id: c.id, name: c.name, branch: br.name })
      .from(c)
      .innerJoin(br, and(eq(br.tenantId, c.tenantId), eq(br.id, c.branchId)))
      .where(and(eq(c.tenantId, t), inArray(c.id, classIds)))) {
      labels.set(row.id, `${row.name} (${row.branch})`);
    }
  }
  const sectionIds = pick("section", (r) => r.sectionId);
  if (sectionIds.length) {
    const s = schema.schoolSections;
    const c = schema.schoolClasses;
    const y = schema.academicYears;
    for (const row of await db
      .select({
        id: s.id,
        name: s.name,
        cls: c.name,
        year: y.name,
        branch: br.name,
      })
      .from(s)
      .innerJoin(c, and(eq(c.tenantId, s.tenantId), eq(c.id, s.classId)))
      .innerJoin(y, and(eq(y.tenantId, s.tenantId), eq(y.id, s.academicYearId)))
      .innerJoin(br, and(eq(br.tenantId, s.tenantId), eq(br.id, s.branchId)))
      .where(and(eq(s.tenantId, t), inArray(s.id, sectionIds)))) {
      labels.set(row.id, `${row.cls} ${row.name} ${row.year} (${row.branch})`);
    }
  }
  const batchIds = pick("batch", (r) => r.batchId);
  if (batchIds.length) {
    const b = schema.coachingBatches;
    const course = schema.coachingCourses;
    for (const row of await db
      .select({ id: b.id, name: b.name, course: course.name, branch: br.name })
      .from(b)
      .innerJoin(
        course,
        and(eq(course.tenantId, b.tenantId), eq(course.id, b.courseId)),
      )
      .innerJoin(
        br,
        and(eq(br.tenantId, course.tenantId), eq(br.id, course.branchId)),
      )
      .where(and(eq(b.tenantId, t), inArray(b.id, batchIds)))) {
      labels.set(row.id, `${row.course} – ${row.name} (${row.branch})`);
    }
  }
  const guardianIds = pick("guardian", (r) => r.guardianId);
  if (guardianIds.length) {
    const g = schema.guardians;
    for (const row of await db
      .select({ id: g.id, name: g.fullName })
      .from(g)
      .where(and(eq(g.tenantId, t), inArray(g.id, guardianIds)))) {
      labels.set(row.id, row.name);
    }
  }
  return labels;
}

export const NOTICE_LIST_LIMIT = 200;

/** Notices the person may see, newest first. Limited staff see only notices whose every audience is in their branches. */
export async function listNotices(
  db: Database,
  context: AccessContext,
  filters: { status?: NoticeStatus } = {},
): Promise<NoticeView[]> {
  assertCan(context, "notices.read");
  return queryNotices(db, context, filters);
}

async function queryNotices(
  db: Database,
  context: AccessContext,
  filters: { status?: NoticeStatus; id?: string },
): Promise<NoticeView[]> {
  const rows = await db
    .select({
      id: n.id,
      title: n.title,
      body: n.body,
      status: n.status,
      scheduled: sql<boolean>`${n.status} = 'published' and ${n.visibleFrom} > now()`,
      ended: sql<boolean>`${n.status} = 'published' and ${n.expiresAt} is not null and ${n.expiresAt} <= now()`,
      visibleFrom: n.visibleFrom,
      expiresAt: n.expiresAt,
      createdAt: n.createdAt,
      publishedAt: n.publishedAt,
      expiredAt: n.expiredAt,
    })
    .from(n)
    .where(
      and(
        eq(n.tenantId, context.tenantId),
        filters.status ? eq(n.status, filters.status) : undefined,
        filters.id ? eq(n.id, filters.id) : undefined,
      ),
    )
    .orderBy(desc(n.createdAt), desc(n.id))
    .limit(NOTICE_LIST_LIMIT);
  const audiences = await audienceRows(
    db,
    context.tenantId,
    rows.map((r) => r.id),
  );
  const all = [...audiences.values()].flat();
  const [branches, labels] = await Promise.all([
    hasAllBranches(context)
      ? Promise.resolve(new Map<string, string>())
      : audienceBranches(db, context.tenantId, all),
    labelAudiences(db, context.tenantId, all),
  ]);
  return rows
    .filter((row) =>
      withinBranches(context, audiences.get(row.id) ?? [], branches),
    )
    .map((row) => ({
      ...row,
      status: row.status as NoticeStatus,
      audiences: (audiences.get(row.id) ?? []).map((aud) => {
        const targetId =
          aud.branchId ??
          aud.programId ??
          aud.classId ??
          aud.sectionId ??
          aud.batchId ??
          aud.guardianId;
        return {
          scope: aud.scope,
          targetId,
          label: targetId ? (labels.get(targetId) ?? "—") : "",
        };
      }),
    }));
}

/** One notice, or null when it is missing or not visible to the person. */
export async function getNotice(
  db: Database,
  context: AccessContext,
  noticeId: string,
): Promise<NoticeView | null> {
  assertCan(context, "notices.read");
  const id = idSchema.safeParse(noticeId);
  if (!id.success) return null;
  const [notice] = await queryNotices(db, context, { id: id.data });
  return notice ?? null;
}
