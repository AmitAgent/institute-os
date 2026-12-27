import { createHash } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import {
  getStorage,
  storageKey,
  type StorageAdapter,
} from "@/integrations/storage";
import { schema, type Database } from "@/lib/db";
import { PROMO_PHOTO_SUBJECTS } from "@/lib/db/schema/promo-sources";
import {
  writeAuditLog,
  type DbExecutor,
  type DbTransaction,
} from "@/modules/audit";
import {
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { assertFeature } from "@/modules/operations/feature-flags";
import { jpegSize } from "@/modules/tenancy/logo";
import { cleanJpeg } from "@/modules/tenancy/photo";
import {
  guardianAgrees,
  instituteToday,
  namesStudent,
  openingUsable,
  photoUsable,
} from "./allowed";

/**
 * The owner's own promo material (Phase 92, ADR-0101): photos, admission openings, fee lines and toppers. Needs
 * `carryon.manage` over every branch, and the Promo Shorts switch for anything new. Removing always works.
 */
const PERMISSION = "carryon.manage" as const;
const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
const PHOTO_MAX_SIDE = 6000;
const PHOTO_LIMIT = 200;

export type PromoSourceFailure =
  | "not_found"
  | "photo_type"
  | "photo_size"
  | "photo_limit"
  | "children_unanswered"
  | "consent_missing"
  | "names_student"
  | "opening_not_listed";

export class PromoSourceError extends Error {
  constructor(readonly reason: PromoSourceFailure) {
    super(`promo source: ${reason}`);
    this.name = "PromoSourceError";
  }
}

const auditOf = (
  context: AccessContext,
  action: string,
  resourceType: string,
  resourceId: string,
  newValues?: Record<string, unknown>,
) => ({
  tenantId: context.tenantId,
  actorUserId: context.userId,
  source: "app" as const,
  action,
  resourceType,
  resourceId,
  newValues: newValues ?? null,
  requestId: context.requestId ?? null,
});

const text = (min: number, max: number, empty: string) =>
  z
    .string()
    .transform((v) => v.replace(/\s+/g, " ").trim())
    .pipe(
      z
        .string()
        .min(min, empty)
        .max(max, `Use at most ${max} characters.`)
        .refine((v) => !/[<>]/.test(v), "Do not use < or > here."),
    );
const optionalDate = z.preprocess(
  (v) => (v === "" || v === undefined ? null : v),
  z.iso.date("Enter a date.").nullable(),
);

/** Every one of these students must be agreed now, or nothing is saved. */
async function requireAgreed(
  db: DbExecutor,
  tenantId: string,
  studentIds: string[],
) {
  for (const id of studentIds) {
    const result = await db.execute<{ ok: boolean }>(
      sql`select ${guardianAgrees(tenantId, sql`${id}::uuid`)} as ok`,
    );
    if (!result.rows[0]!.ok) throw new PromoSourceError("consent_missing");
  }
}

async function start(tx: DbTransaction, context: AccessContext) {
  await assertFeature(tx, context.tenantId, "carryon.promo_shorts");
}

// ------------------------------------------------------------ photos

export const promoPhotoSchema = z.object({
  subject: z.enum(PROMO_PHOTO_SUBJECTS, "Choose what the photo shows."),
  description: text(3, 120, "Say in a few words what the photo shows."),
  /** "none": no recognisable child; "named": every recognisable child is in `studentIds`. */
  children: z.enum(
    ["none", "named"],
    "Say whether a child can be recognised in it.",
  ),
  studentIds: z.array(z.uuid()).max(60).default([]),
});

export async function addPromoPhoto(
  db: Database,
  context: AccessContext,
  input: z.input<typeof promoPhotoSchema> & { bytes: Uint8Array },
  storage: StorageAdapter = getStorage(),
): Promise<{ id: string }> {
  assertCanAcrossAllBranches(context, PERMISSION);
  const data = promoPhotoSchema.parse(input);
  const studentIds = [...new Set(data.studentIds)];
  // Named children with the "no child" answer, or the other way round, is not an answer.
  if ((data.children === "named") !== studentIds.length > 0)
    throw new PromoSourceError("children_unanswered");
  if (input.bytes.length > PHOTO_MAX_BYTES)
    throw new PromoSourceError("photo_size");
  // The camera's place, time and phone model never reach the storage.
  const bytes = cleanJpeg(Buffer.from(input.bytes));
  const size = bytes && jpegSize(bytes);
  if (!bytes || !size) throw new PromoSourceError("photo_type");
  const [width, height] = size;
  if (Math.min(width, height) < 480 || Math.max(width, height) > PHOTO_MAX_SIDE)
    throw new PromoSourceError("photo_size");
  const pp = schema.promoPhotos;
  const key = storageKey(context.tenantId, "promo_photo", "jpg");
  // Stored first: a row never points at a missing file. A refusal below takes the file away again.
  await storage.put(key, bytes, "image/jpeg");
  try {
    return await db.transaction(async (tx) => {
      await start(tx, context);
      const count = await tx.$count(
        pp,
        and(eq(pp.tenantId, context.tenantId), isNull(pp.removedAt)),
      );
      if (count >= PHOTO_LIMIT) throw new PromoSourceError("photo_limit");
      await requireAgreed(tx, context.tenantId, studentIds);
      // The description goes to the AI, so it never names a child, agreed or not.
      if (await namesStudent(tx, context.tenantId, data.description, []))
        throw new PromoSourceError("names_student");
      const [row] = await tx
        .insert(pp)
        .values({
          tenantId: context.tenantId,
          subject: data.subject,
          description: data.description,
          showsChildren: data.children === "named",
          storageKey: key,
          sha256: createHash("sha256").update(bytes).digest("hex"),
          sizeBytes: bytes.length,
          width,
          height,
          createdByUserId: context.userId,
        })
        .returning({ id: pp.id });
      if (studentIds.length)
        await tx.insert(schema.promoPhotoStudents).values(
          studentIds.map((studentId) => ({
            tenantId: context.tenantId,
            photoId: row!.id,
            studentId,
          })),
        );
      await writeAuditLog(
        tx,
        auditOf(context, "promo_photo.added", "promo_photo", row!.id, {
          subject: data.subject,
          children: data.children,
          students: studentIds.length,
        }),
      );
      return row!;
    });
  } catch (error) {
    await storage.delete(key).catch(() => undefined);
    throw error;
  }
}

// ------------------------------------------------------------ openings, fees, toppers

export const promoOpeningSchema = z
  .object({
    /** "<program id>:<branch id>", one choice of the list. */
    place: z
      .string()
      .regex(/^[0-9a-f-]{36}:[0-9a-f-]{36}$/i, "Choose a program."),
    batchId: z.preprocess((v) => v || null, z.uuid().nullable()),
    opensOn: optionalDate,
    closesOn: z.iso.date("Enter the last date for admission."),
    startsOn: optionalDate,
  })
  .refine((v) => !v.opensOn || v.opensOn <= v.closesOn, {
    path: ["closesOn"],
    message: "The last date is before the first.",
  });

export async function addPromoOpening(
  db: Database,
  context: AccessContext,
  input: z.input<typeof promoOpeningSchema>,
): Promise<{ id: string }> {
  assertCanAcrossAllBranches(context, PERMISSION);
  const { place, ...data } = promoOpeningSchema.parse(input);
  const [programId, branchId] = place.split(":") as [string, string];
  return db.transaction(async (tx) => {
    await start(tx, context);
    const listed = await tx.execute<{ ok: boolean }>(sql`
      select exists (
        select 1 from branch_programs bp
        join programs pr on pr.tenant_id = bp.tenant_id and pr.id = bp.program_id
        join branches b on b.tenant_id = bp.tenant_id and b.id = bp.branch_id
        where bp.tenant_id = ${context.tenantId} and bp.program_id = ${programId}::uuid and bp.branch_id = ${branchId}::uuid
          and bp.archived_at is null and pr.public_listed and pr.archived_at is null and b.public_listed and b.archived_at is null
          and ${data.closesOn}::date >= ${instituteToday(context.tenantId)}
          and (${data.batchId}::uuid is null or exists (
            select 1 from coaching_batches cb
            join coaching_courses cc on cc.tenant_id = cb.tenant_id and cc.id = cb.course_id
            where cb.tenant_id = bp.tenant_id and cb.id = ${data.batchId}::uuid and cb.archived_at is null
              and cc.branch_program_id = bp.id))
      ) as ok`);
    if (!listed.rows[0]!.ok) throw new PromoSourceError("opening_not_listed");
    const [row] = await tx
      .insert(schema.promoOpenings)
      .values({
        tenantId: context.tenantId,
        programId,
        branchId,
        ...data,
        createdByUserId: context.userId,
      })
      .returning({ id: schema.promoOpenings.id });
    await writeAuditLog(
      tx,
      auditOf(context, "promo_opening.added", "promo_opening", row!.id, {
        programId,
        branchId,
        ...data,
      }),
    );
    return row!;
  });
}

export const promoFeeSchema = z.object({
  text: text(3, 120, "Write one line about fees."),
  isPublic: z.boolean(),
});

export async function addPromoFee(
  db: Database,
  context: AccessContext,
  input: z.input<typeof promoFeeSchema>,
): Promise<{ id: string }> {
  assertCanAcrossAllBranches(context, PERMISSION);
  const data = promoFeeSchema.parse(input);
  return db.transaction(async (tx) => {
    await start(tx, context);
    if (await namesStudent(tx, context.tenantId, data.text, []))
      throw new PromoSourceError("names_student");
    const [row] = await tx
      .insert(schema.promoFeeHighlights)
      .values({
        tenantId: context.tenantId,
        ...data,
        createdByUserId: context.userId,
      })
      .returning({ id: schema.promoFeeHighlights.id });
    await writeAuditLog(
      tx,
      auditOf(context, "promo_fee.added", "promo_fee_highlight", row!.id, data),
    );
    return row!;
  });
}

/** Marks a fee line public, or takes that back. */
export async function setPromoFeePublic(
  db: Database,
  context: AccessContext,
  id: string,
  isPublic: boolean,
): Promise<void> {
  assertCanAcrossAllBranches(context, PERMISSION);
  const f = schema.promoFeeHighlights;
  await db.transaction(async (tx) => {
    if (isPublic) await start(tx, context);
    const [row] = z.uuid().safeParse(id).success
      ? await tx
          .update(f)
          .set({ isPublic })
          .where(
            and(
              eq(f.tenantId, context.tenantId),
              eq(f.id, id),
              isNull(f.removedAt),
            ),
          )
          .returning({ id: f.id })
      : [];
    if (!row) throw new PromoSourceError("not_found");
    await writeAuditLog(
      tx,
      auditOf(
        context,
        "promo_fee.visibility_changed",
        "promo_fee_highlight",
        id,
        { isPublic },
      ),
    );
  });
}

export const promoTopperSchema = z.object({
  studentId: z.uuid("Choose a student."),
  achievement: text(3, 80, "Write the result in one line."),
});

export async function addPromoTopper(
  db: Database,
  context: AccessContext,
  input: z.input<typeof promoTopperSchema>,
): Promise<{ id: string }> {
  assertCanAcrossAllBranches(context, PERMISSION);
  const data = promoTopperSchema.parse(input);
  return db.transaction(async (tx) => {
    await start(tx, context);
    await requireAgreed(tx, context.tenantId, [data.studentId]);
    if (await namesStudent(tx, context.tenantId, data.achievement, []))
      throw new PromoSourceError("names_student");
    const [row] = await tx
      .insert(schema.promoToppers)
      .values({
        tenantId: context.tenantId,
        ...data,
        createdByUserId: context.userId,
      })
      .returning({ id: schema.promoToppers.id });
    await writeAuditLog(
      tx,
      auditOf(context, "promo_topper.added", "promo_topper", row!.id, {
        studentId: data.studentId,
      }),
    );
    return row!;
  });
}

const TABLES = {
  photo: "promo_photos",
  opening: "promo_openings",
  fee: "promo_fee_highlights",
  topper: "promo_toppers",
} as const;
export type PromoSourceKind = keyof typeof TABLES;

/** Takes a source away for good. Every Short that rests on it is blocked from this moment. */
export async function removePromoSource(
  db: Database,
  context: AccessContext,
  kind: string,
  id: string,
  storage: StorageAdapter = getStorage(),
): Promise<void> {
  assertCanAcrossAllBranches(context, PERMISSION);
  if (!Object.hasOwn(TABLES, kind) || !z.uuid().safeParse(id).success)
    throw new PromoSourceError("not_found");
  const table = TABLES[kind as PromoSourceKind];
  const file = await db.transaction(async (tx) => {
    const result = await tx.execute<{ key: string | null }>(sql`
      update ${sql.identifier(table)} set removed_at = now()
      where tenant_id = ${context.tenantId} and id = ${id}::uuid and removed_at is null
      returning ${kind === "photo" ? sql`storage_key` : sql`null::text`} as key`);
    if (!result.rows[0]) throw new PromoSourceError("not_found");
    await writeAuditLog(
      tx,
      auditOf(
        context,
        `${table.replace(/s$/, "")}.removed`,
        table.replace(/s$/, ""),
        id,
      ),
    );
    return result.rows[0].key;
  });
  if (file) await storage.delete(file).catch(() => undefined);
}

// ------------------------------------------------------------ the screen

export type PromoSourcesView = {
  photos: {
    id: string;
    subject: string;
    description: string;
    students: string[];
    usable: boolean;
    url: string;
  }[];
  openings: {
    id: string;
    program: string;
    branch: string;
    batch: string | null;
    opensOn: string | null;
    closesOn: string;
    startsOn: string | null;
    usable: boolean;
  }[];
  fees: { id: string; text: string; isPublic: boolean }[];
  toppers: { id: string; name: string; achievement: string; usable: boolean }[];
  options: {
    places: { value: string; label: string }[];
    batches: { value: string; label: string }[];
    students: { value: string; label: string }[];
  };
};

/** Everything on the sources page. It names students, so it needs `carryon.manage` like every change does. */
export async function getPromoSources(
  db: Database,
  context: AccessContext,
  storage: StorageAdapter = getStorage(),
): Promise<PromoSourcesView> {
  assertCanAcrossAllBranches(context, PERMISSION);
  const t = context.tenantId;
  const photos = await db.execute<{
    id: string;
    subject: string;
    description: string;
    students: string[];
    usable: boolean;
    key: string;
  }>(sql`
    select p.id, p.subject, p.description, p.storage_key as key, (${photoUsable(t)}) as usable,
      coalesce((select array_agg(s.full_name order by s.full_name) from promo_photo_students x
        join students s on s.tenant_id = x.tenant_id and s.id = x.student_id
        where x.tenant_id = p.tenant_id and x.photo_id = p.id), '{}') as students
    from promo_photos p where p.tenant_id = ${t} and p.removed_at is null order by p.created_at desc, p.id`);
  const openings = await db.execute<PromoSourcesView["openings"][number]>(sql`
    select o.id, pr.name as program, b.name as branch, cb.name as batch, o.opens_on::text as "opensOn",
      o.closes_on::text as "closesOn", o.starts_on::text as "startsOn", (${openingUsable(t)}) as usable
    from promo_openings o
    join programs pr on pr.tenant_id = o.tenant_id and pr.id = o.program_id
    join branches b on b.tenant_id = o.tenant_id and b.id = o.branch_id
    left join coaching_batches cb on cb.tenant_id = o.tenant_id and cb.id = o.batch_id
    where o.tenant_id = ${t} and o.removed_at is null order by o.closes_on desc, o.id limit 100`);
  const fees = await db.execute<PromoSourcesView["fees"][number]>(sql`
    select id, text, is_public as "isPublic" from promo_fee_highlights
    where tenant_id = ${t} and removed_at is null order by created_at desc, id limit 100`);
  const toppers = await db.execute<PromoSourcesView["toppers"][number]>(sql`
    select x.id, s.full_name as name, x.achievement, ${guardianAgrees(t, sql`x.student_id`)} as usable
    from promo_toppers x join students s on s.tenant_id = x.tenant_id and s.id = x.student_id
    where x.tenant_id = ${t} and x.removed_at is null order by x.created_at desc, x.id limit 200`);
  const places = await db.execute<{ value: string; label: string }>(sql`
    select bp.program_id || ':' || bp.branch_id as value, pr.name || ' · ' || b.name as label
    from branch_programs bp
    join programs pr on pr.tenant_id = bp.tenant_id and pr.id = bp.program_id
    join branches b on b.tenant_id = bp.tenant_id and b.id = bp.branch_id
    where bp.tenant_id = ${t} and bp.archived_at is null and pr.public_listed and pr.archived_at is null
      and b.public_listed and b.archived_at is null order by 2`);
  const batches = await db.execute<{ value: string; label: string }>(sql`
    select cb.id as value, cc.name || ' · ' || cb.name as label
    from coaching_batches cb join coaching_courses cc on cc.tenant_id = cb.tenant_id and cc.id = cb.course_id
    where cb.tenant_id = ${t} and cb.archived_at is null and cc.archived_at is null order by 2 limit 500`);
  const students = await db.execute<{ value: string; label: string }>(sql`
    select s.id as value, s.full_name || coalesce(' (' || s.admission_number || ')', '') as label from students s
    where s.tenant_id = ${t} and ${guardianAgrees(t, sql`s.id`)} order by 2 limit 1000`);
  return {
    photos: await Promise.all(
      photos.rows.map(async ({ key, ...p }) => ({
        ...p,
        url: await storage.signedDownloadUrl(key, {
          expiresIn: 300,
          downloadName: "photo.jpg",
          contentType: "image/jpeg",
        }),
      })),
    ),
    openings: openings.rows,
    fees: fees.rows,
    toppers: toppers.rows,
    options: {
      places: places.rows,
      batches: batches.rows,
      students: students.rows,
    },
  };
}
