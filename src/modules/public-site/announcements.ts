import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import type { AnnouncementStatus } from "@/lib/db/schema/family-desk";
import { writeAuditLog } from "@/modules/audit";
import {
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";

/**
 * Website announcements (Phase 46, ADR-0053): drafted, published and archived by staff with `public_site.manage` and
 * all-branch scope, like the rest of the public website. Shown on `/` and `/announcements` while published and not
 * past `expires_on`. Publishing refuses a title or body containing the full name of any student of the institute, so
 * the public site never names a child. The text of a published announcement never changes (trigger).
 */
const PERMISSION = "public_site.manage" as const;
const an = schema.publicAnnouncements;

export class AnnouncementError extends Error {
  constructor(readonly reason: "not_found" | "student_name" | "state") {
    super(
      {
        not_found: "That announcement was not found.",
        student_name:
          "This text names a student. The public website never shows student names: remove the name and try again.",
        state: "Only a draft can be edited or published.",
      }[reason],
    );
    this.name = "AnnouncementError";
  }
}

const audit = (context: AccessContext) => ({
  tenantId: context.tenantId,
  actorUserId: context.userId,
  source: "app" as const,
  requestId: context.requestId ?? null,
});

export const announcementSchema = z.object({
  title: z
    .string()
    .trim()
    .min(3, "Give it a title.")
    .max(150, "Use at most 150 characters."),
  body: z
    .string()
    .trim()
    .min(3, "Write the announcement.")
    .max(3000, "Use at most 3,000 characters."),
  expiresOn: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.iso.date("Enter a date.").optional(),
  ),
});
export type AnnouncementInput = z.input<typeof announcementSchema>;

/** True when the text contains the full name (two words or more) of any student of this institute. */
export async function namesAStudent(
  db: Database | Parameters<Parameters<Database["transaction"]>[0]>[0],
  tenantId: string,
  text: string,
): Promise<boolean> {
  const normalised = text.toLowerCase().replace(/\s+/g, " ");
  const result = await db.execute<{ found: boolean }>(sql`
    select exists (
      select 1 from students s
      where s.tenant_id = ${tenantId}
        and position(' ' in btrim(s.full_name)) > 0
        and strpos(${normalised}, lower(regexp_replace(btrim(s.full_name), '\\s+', ' ', 'g'))) > 0
    ) as found`);
  return Boolean(result.rows[0]?.found);
}

export type AnnouncementView = {
  id: string;
  title: string;
  body: string;
  status: AnnouncementStatus;
  expiresOn: string | null;
  publishedAt: Date | null;
  createdAt: Date;
};

export async function listAnnouncements(
  db: Database,
  context: AccessContext,
): Promise<AnnouncementView[]> {
  assertCanAcrossAllBranches(context, PERMISSION);
  const rows = await db
    .select({
      id: an.id,
      title: an.title,
      body: an.body,
      status: an.status,
      expiresOn: an.expiresOn,
      publishedAt: an.publishedAt,
      createdAt: an.createdAt,
    })
    .from(an)
    .where(eq(an.tenantId, context.tenantId))
    .orderBy(sql`${an.status} = 'archived'`, desc(an.createdAt))
    .limit(100);
  return rows.map((r) => ({ ...r, status: r.status as AnnouncementStatus }));
}

/** Writes a new draft, or edits a draft (`announcementId`). Student names are refused here too. */
export async function saveAnnouncement(
  db: Database,
  context: AccessContext,
  input: AnnouncementInput & { announcementId?: string },
): Promise<{ id: string }> {
  assertCanAcrossAllBranches(context, PERMISSION);
  const data = announcementSchema.parse(input);
  return db.transaction(async (tx) => {
    if (await namesAStudent(tx, context.tenantId, `${data.title} ${data.body}`))
      throw new AnnouncementError("student_name");
    const values = {
      title: data.title,
      body: data.body,
      expiresOn: data.expiresOn ?? null,
    };
    let id: string;
    if (input.announcementId) {
      if (!z.uuid().safeParse(input.announcementId).success)
        throw new AnnouncementError("not_found");
      const [row] = await tx
        .select({ id: an.id, status: an.status })
        .from(an)
        .where(
          and(
            eq(an.tenantId, context.tenantId),
            eq(an.id, input.announcementId),
          ),
        )
        .for("update");
      if (!row) throw new AnnouncementError("not_found");
      if (row.status !== "draft") throw new AnnouncementError("state");
      await tx.update(an).set(values).where(eq(an.id, row.id));
      id = row.id;
    } else {
      const [row] = await tx
        .insert(an)
        .values({
          tenantId: context.tenantId,
          ...values,
          createdByUserId: context.userId,
        })
        .returning({ id: an.id });
      id = row!.id;
    }
    await writeAuditLog(tx, {
      ...audit(context),
      action: input.announcementId
        ? "public_announcement.edited"
        : "public_announcement.drafted",
      resourceType: "public_announcement",
      resourceId: id,
      newValues: {
        titleLength: data.title.length,
        bodyLength: data.body.length,
        expiresOn: values.expiresOn,
      },
    });
    return { id };
  });
}

/** Publishes a draft (checks student names again, in case a student was added since) or archives one. */
export async function setAnnouncementStatus(
  db: Database,
  context: AccessContext,
  input: { announcementId: string; action: "publish" | "archive" },
): Promise<void> {
  assertCanAcrossAllBranches(context, PERMISSION);
  if (!z.uuid().safeParse(input.announcementId).success)
    throw new AnnouncementError("not_found");
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(an)
      .where(
        and(eq(an.tenantId, context.tenantId), eq(an.id, input.announcementId)),
      )
      .for("update");
    if (!row) throw new AnnouncementError("not_found");
    if (input.action === "publish") {
      if (row.status !== "draft") throw new AnnouncementError("state");
      if (await namesAStudent(tx, context.tenantId, `${row.title} ${row.body}`))
        throw new AnnouncementError("student_name");
      await tx
        .update(an)
        .set({
          status: "published",
          publishedAt: new Date(),
          publishedByUserId: context.userId,
        })
        .where(eq(an.id, row.id));
    } else {
      if (row.status === "archived") return;
      await tx.update(an).set({ status: "archived" }).where(eq(an.id, row.id));
    }
    await writeAuditLog(tx, {
      ...audit(context),
      action: `public_announcement.${input.action === "publish" ? "published" : "archived"}`,
      resourceType: "public_announcement",
      resourceId: row.id,
      previousValues: { status: row.status },
    });
  });
}
