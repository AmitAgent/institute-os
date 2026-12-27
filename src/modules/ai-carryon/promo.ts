import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, asc, count, desc, eq, inArray, lt, lte, sql } from "drizzle-orm";
import { z } from "zod";
import type { TextProvider } from "@/integrations/ai-providers";
import {
  getStorage,
  storageKey,
  type StorageAdapter,
} from "@/integrations/storage";
import type { VideoPrivacy } from "@/integrations/youtube";
import type { Database } from "@/lib/db";
import { carryonUploads } from "@/lib/db/schema/carryon-publishing";
import {
  carryonPromoSettings,
  carryonPromoShorts,
  carryonPromoVersions,
  PROMO_FREQUENCIES,
  PROMO_LANGUAGES,
  type PromoScene,
  type PromoSourceIds,
  type PromoState,
} from "@/lib/db/schema/carryon-promo";
import { tenantSettings } from "@/lib/db/schema/tenancy";
import {
  writeAuditLog,
  type DbExecutor,
  type DbTransaction,
} from "@/modules/audit";
import { loadAccessContext } from "@/modules/identity-access/access";
import {
  assertCan,
  assertCanAcrossAllBranches,
  can,
  hasAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { runAiText } from "./ai";
import { createApprovedProject } from "./content";
import { CarryonError } from "./errors";
import {
  buildPromo,
  duePromoSlot,
  PROMO_HEIGHT,
  PROMO_WIDTH,
  promoRequest,
  promoTextSchema,
  timeScenes,
  type PromoFacts,
} from "./promo-rules";
import {
  cancelUpload,
  checkProcessingNow,
  defaultPublishDeps,
  uploadServerFile,
  type PublishDeps,
} from "./publishing";
import { auditBase } from "./shared";
import { loadBrandingProfile, loadWorkspace } from "./workspace";

/**
 * Promo Shorts (Phase 92, ADR-0101): a draft is written on the owner's schedule, a worker renders it, the owner edits
 * and approves it, and only then can it be downloaded or uploaded. Nothing here reads an ERP table: everything about
 * the institute, its photos and its students comes through `PromoPorts`, which the caller passes in.
 */
export interface PromoPorts {
  /** The owner's switch. */
  enabled(db: DbExecutor, tenantId: string): Promise<boolean>;
  /** Everything a Short may say now; only students whose guardian agrees now. */
  facts(db: DbExecutor, tenantId: string): Promise<PromoFacts>;
  /** Is every one of these still allowed now (not removed, not over, still public, still agreed)? */
  stillAllowed(
    db: DbExecutor,
    tenantId: string,
    sources: PromoSourceIds,
  ): Promise<boolean>;
  /** Does the text name a student who is not one of these toppers? */
  namesStudent(
    db: DbExecutor,
    tenantId: string,
    text: string,
    toppers: string[],
  ): Promise<boolean>;
  /** What the worker draws with. */
  look(
    db: DbExecutor,
    tenantId: string,
    photoIds: string[],
  ): Promise<{
    /** Shown at the top of every scene when there is no logo. */
    name: string;
    primaryColor: string;
    accentColor: string;
    logo: { bytes: Uint8Array; contentType: string } | null;
    photoKeys: Map<string, string>;
  }>;
}

export const PROMO_WAITING_MAX = 3;
const WRITE_ATTEMPTS = 3;
const RENDER_ATTEMPTS = 3;
const RENDER_LEASE_MS = 30 * 60_000;
const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");
const isUuid = (v: string) => z.uuid().safeParse(v).success;
const s = carryonPromoShorts;
const v = carryonPromoVersions;

type Short = typeof s.$inferSelect;
type Version = typeof v.$inferSelect;

const wordsOf = (x: {
  title: string;
  description: string;
  scenes: { heading: string; caption: string }[];
}) =>
  [
    x.title,
    x.description,
    ...x.scenes.flatMap((c) => [c.heading, c.caption]),
  ].join("\n");

async function requireOn(db: DbExecutor, ports: PromoPorts, tenantId: string) {
  if (!(await ports.enabled(db, tenantId))) throw new CarryonError("promo_off");
}

/** The two checks repeated at every step from draft to download. */
async function requireAllowed(
  db: DbExecutor,
  ports: PromoPorts,
  tenantId: string,
  version: Pick<Version, "title" | "description" | "scenes" | "sources">,
) {
  if (!(await ports.stillAllowed(db, tenantId, version.sources)))
    throw new CarryonError("source_withdrawn");
  if (
    await ports.namesStudent(
      db,
      tenantId,
      wordsOf(version),
      version.sources.toppers,
    )
  )
    throw new CarryonError("names_student");
}

async function lockShort(
  tx: DbTransaction,
  tenantId: string,
  id: string,
): Promise<Short> {
  if (!isUuid(id)) throw new CarryonError("promo_not_found");
  const [row] = await tx
    .select()
    .from(s)
    .where(and(eq(s.tenantId, tenantId), eq(s.id, id)))
    .for("update");
  if (!row) throw new CarryonError("promo_not_found");
  return row;
}

async function versionOf(db: DbExecutor, short: Short): Promise<Version> {
  const [row] = await db
    .select()
    .from(v)
    .where(
      and(
        eq(v.tenantId, short.tenantId),
        eq(v.shortId, short.id),
        eq(v.version, short.currentVersion),
      ),
    );
  if (!row) throw new CarryonError("wrong_state");
  return row;
}

// ------------------------------------------------------------ settings

export const promoSettingsSchema = z.object({
  frequency: z.enum(PROMO_FREQUENCIES, "Choose how often."),
  weekday: z.coerce.number().int().min(1).max(7, "Choose a day."),
  time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time, like 09:00."),
  language: z.enum(PROMO_LANGUAGES, "Choose a language."),
});
export type PromoSettings = z.output<typeof promoSettingsSchema>;

async function loadSettings(db: DbExecutor, tenantId: string) {
  const [row] = await db
    .select()
    .from(carryonPromoSettings)
    .where(eq(carryonPromoSettings.tenantId, tenantId));
  return row ?? null;
}

/** Saves the schedule. The person who saves it is the one the scheduler acts for. */
export async function savePromoSettings(
  db: Database,
  context: AccessContext,
  ports: PromoPorts,
  input: z.input<typeof promoSettingsSchema>,
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const data = promoSettingsSchema.parse(input);
  await db.transaction(async (tx) => {
    await requireOn(tx, ports, context.tenantId);
    const workspace = await loadWorkspace(tx, context.tenantId);
    if (!workspace) throw new CarryonError("no_workspace");
    const values = {
      ...data,
      actingUserId: context.userId,
      activeFrom: new Date(),
    };
    await tx
      .insert(carryonPromoSettings)
      .values({
        tenantId: context.tenantId,
        workspaceId: workspace.id,
        ...values,
      })
      .onConflictDoUpdate({
        target: carryonPromoSettings.tenantId,
        set: { ...values, updatedAt: new Date() },
      });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.promo_settings_saved",
      resourceType: "carryon_workspace",
      resourceId: workspace.id,
      newValues: data,
    });
  });
}

// ------------------------------------------------------------ writing

/** Starts one Short, unless enough already wait. Null when this date already has one. */
async function startShort(
  db: Database,
  input: {
    tenantId: string;
    workspaceId: string;
    userId: string;
    language: PromoSettings["language"];
    slotDate: string | null;
  },
): Promise<Short | null> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`carryon_promo:${input.tenantId}`}))`,
    );
    const [waiting] = await tx
      .select({ n: count() })
      .from(s)
      .where(
        and(
          eq(s.tenantId, input.tenantId),
          inArray(s.state, ["writing", "draft"]),
        ),
      );
    if (waiting!.n >= PROMO_WAITING_MAX)
      throw new CarryonError("promo_queue_full");
    const { userId, ...values } = input;
    const [row] = await tx
      .insert(s)
      .values({ ...values, createdByUserId: userId })
      .onConflictDoNothing()
      .returning();
    return row ?? null;
  });
}

/** Trying again would not help: the owner has to do something first. */
const FINAL: ReadonlySet<string> = new Set([
  "promo_off",
  "no_workspace",
  "workspace_paused",
  "over_budget",
  "provider_off",
  "promo_no_facts",
  "owner_lost_access",
]);

/** One attempt at writing a Short. Never throws; answers the state the Short is in afterwards. */
async function writeShort(
  db: Database,
  ports: PromoPorts,
  id: string,
  provider?: TextProvider,
): Promise<PromoState> {
  // Taking it moves the next attempt on, so two runs never write one Short at once.
  const [short] = await db
    .update(s)
    .set({
      attempts: sql`${s.attempts} + 1`,
      nextAttemptAt: new Date(Date.now() + 10 * 60_000),
    })
    .where(
      and(
        eq(s.id, id),
        eq(s.state, "writing"),
        lte(s.nextAttemptAt, new Date()),
        lt(s.attempts, WRITE_ATTEMPTS + 1),
      ),
    )
    .returning();
  if (!short) return "writing";
  try {
    if (short.attempts > WRITE_ATTEMPTS)
      // The last attempt was taken and never finished (the server stopped).
      throw new CarryonError("provider_failed");
    const owner = await loadAccessContext(db, {
      userId: short.createdByUserId,
      tenantId: short.tenantId,
    });
    if (!owner || !can(owner, "carryon.manage") || !hasAllBranches(owner))
      throw new CarryonError("owner_lost_access");
    await requireOn(db, ports, short.tenantId);
    const all = await ports.facts(db, short.tenantId);
    if (!all.programs.length && !all.openings.length && !all.fees.length)
      throw new CarryonError("promo_no_facts");
    // Each Short starts further along the photos and toppers, so they take turns.
    const [made] = await db
      .select({ n: count() })
      .from(s)
      .where(eq(s.tenantId, short.tenantId));
    const turn = made!.n;
    const from = all.photos.length ? (turn * 4) % all.photos.length : 0;
    const facts: PromoFacts = {
      ...all,
      openings: all.openings.slice(0, 3),
      fees: all.fees.slice(0, 3),
      photos: [...all.photos.slice(from), ...all.photos.slice(0, from)].slice(
        0,
        8,
      ),
    };
    const topper = all.toppers.length
      ? all.toppers[turn % all.toppers.length]!
      : null;
    const answer = await runAiText(
      db,
      owner,
      {
        purpose: "promo_script",
        request: promoRequest(facts, short.language),
      },
      provider,
    );
    const draft = buildPromo(
      answer.text,
      facts,
      short.language,
      topper,
      await loadBrandingProfile(db, short.tenantId, short.workspaceId),
    );
    if (!draft) throw new CarryonError("ai_output_invalid");
    await db.transaction(async (tx) => {
      const now = await lockShort(tx, short.tenantId, short.id);
      if (now.state !== "writing") return;
      await requireAllowed(tx, ports, short.tenantId, draft);
      await tx.insert(v).values({
        tenantId: short.tenantId,
        shortId: short.id,
        version: 1,
        writtenBy: "ai",
        ...draft,
        usageId: answer.usageId,
        createdByUserId: short.createdByUserId,
        outputKey: storageKey(short.tenantId, "promo_short", "mp4"),
      });
      await tx
        .update(s)
        .set({ state: "draft", currentVersion: 1, errorCode: null })
        .where(eq(s.id, short.id));
      await writeAuditLog(tx, {
        ...auditBase(owner),
        action: "carryon.promo_written",
        resourceType: "carryon_promo_short",
        resourceId: short.id,
        newValues: { slotDate: short.slotDate, usageId: answer.usageId },
      });
    });
    return "draft";
  } catch (error) {
    const code = error instanceof CarryonError ? error.reason : "unexpected";
    const failed = FINAL.has(code) || short.attempts >= WRITE_ATTEMPTS;
    await db
      .update(s)
      .set({ errorCode: code, ...(failed ? { state: "failed" as const } : {}) })
      .where(and(eq(s.id, short.id), eq(s.state, "writing")));
    return failed ? "failed" : "writing";
  }
}

/** The owner's "make one now". */
export async function requestPromo(
  db: Database,
  context: AccessContext,
  ports: PromoPorts,
  provider?: TextProvider,
): Promise<{ id: string; state: PromoState; errorCode: string | null }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  await requireOn(db, ports, context.tenantId);
  const workspace = await loadWorkspace(db, context.tenantId);
  if (!workspace) throw new CarryonError("no_workspace");
  const settings = await loadSettings(db, context.tenantId);
  const short = await startShort(db, {
    tenantId: context.tenantId,
    workspaceId: workspace.id,
    userId: context.userId,
    language: settings?.language ?? "hinglish",
    slotDate: null,
  });
  await writeShort(db, ports, short!.id, provider);
  const [now] = await db
    .select({ id: s.id, state: s.state, errorCode: s.errorCode })
    .from(s)
    .where(and(eq(s.tenantId, context.tenantId), eq(s.id, short!.id)));
  return now!;
}

/** Cron: starts what is due and writes at most `limit` Shorts. Answers counts only. */
export async function promoTick(
  db: Database,
  ports: PromoPorts,
  options: { now?: Date; limit?: number; provider?: TextProvider } = {},
): Promise<{ started: number; written: number; failed: number }> {
  const now = options.now ?? new Date();
  let started = 0;
  const all = await db
    .select({
      settings: carryonPromoSettings,
      timeZone: tenantSettings.timezone,
    })
    .from(carryonPromoSettings)
    .innerJoin(
      tenantSettings,
      eq(tenantSettings.tenantId, carryonPromoSettings.tenantId),
    );
  for (const { settings, timeZone } of all) {
    try {
      const slotDate = duePromoSlot(now, timeZone, settings);
      if (!slotDate || !(await ports.enabled(db, settings.tenantId))) continue;
      const [there] = await db
        .select({ id: s.id })
        .from(s)
        .where(
          and(eq(s.tenantId, settings.tenantId), eq(s.slotDate, slotDate)),
        );
      if (there) continue;
      const made = await startShort(db, {
        tenantId: settings.tenantId,
        workspaceId: settings.workspaceId,
        userId: settings.actingUserId,
        language: settings.language,
        slotDate,
      });
      if (made) started += 1;
    } catch {
      // Enough drafts wait, or one institute has a problem: the others go on.
    }
  }
  const due = await db
    .select({ id: s.id })
    .from(s)
    .where(and(eq(s.state, "writing"), lte(s.nextAttemptAt, new Date())))
    .orderBy(asc(s.nextAttemptAt))
    .limit(options.limit ?? 3);
  let written = 0;
  let failed = 0;
  for (const { id } of due) {
    const state = await writeShort(db, ports, id, options.provider);
    if (state === "draft") written += 1;
    else if (state === "failed") failed += 1;
  }
  return { started, written, failed };
}

// ------------------------------------------------------------ the owner: edit, approve, discard

/** An upload that is on its way to YouTube or already there. */
async function activeUpload(db: DbExecutor, short: Short) {
  if (!short.projectId) return null;
  const [row] = await db
    .select({ id: carryonUploads.id, state: carryonUploads.state })
    .from(carryonUploads)
    .where(
      and(
        eq(carryonUploads.tenantId, short.tenantId),
        eq(carryonUploads.projectId, short.projectId),
        inArray(carryonUploads.state, ["uploading", "processing", "ready"]),
      ),
    );
  return row ?? null;
}

/** Stops a render nobody needs any more; answers the finished file to delete, if there is one. */
async function retireVersion(
  tx: DbTransaction,
  version: Version,
): Promise<string | null> {
  if (version.renderState === "queued" || version.renderState === "claimed")
    await tx
      .update(v)
      .set({ renderState: "cancelled", leaseHash: null, leaseExpiresAt: null })
      .where(eq(v.id, version.id));
  if (version.renderState !== "succeeded" || version.outputDeletedAt)
    return null;
  await tx
    .update(v)
    .set({ outputDeletedAt: new Date() })
    .where(eq(v.id, version.id));
  return version.outputKey;
}

/** Changes the words. That is a new version with a new video, so an approval does not survive it. */
export async function editPromo(
  db: Database,
  context: AccessContext,
  ports: PromoPorts,
  id: string,
  input: z.input<typeof promoTextSchema> & { baseVersion: number },
  storage: StorageAdapter = getStorage(),
): Promise<{ version: number }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const text = promoTextSchema.parse(input);
  const done = await db.transaction(async (tx) => {
    await requireOn(tx, ports, context.tenantId);
    const short = await lockShort(tx, context.tenantId, id);
    if (short.state !== "draft" && short.state !== "approved")
      throw new CarryonError("wrong_state");
    if (short.currentVersion !== input.baseVersion)
      throw new CarryonError("stale_version");
    if (await activeUpload(tx, short)) throw new CarryonError("on_youtube");
    const old = await versionOf(tx, short);
    if (text.scenes.length !== old.scenes.length)
      throw new CarryonError("stale_version");
    const scenes: PromoScene[] = timeScenes(
      old.scenes.map((scene, i) => ({
        kind: scene.kind,
        photoId: scene.photoId,
        ...text.scenes[i]!,
      })),
    );
    const next = {
      title: text.title,
      description: text.description,
      scenes,
      sources: old.sources,
    };
    await requireAllowed(tx, ports, context.tenantId, next);
    const file = await retireVersion(tx, old);
    const version = old.version + 1;
    await tx.insert(v).values({
      tenantId: context.tenantId,
      shortId: short.id,
      version,
      writtenBy: "edit",
      ...next,
      hashtags: old.hashtags,
      createdByUserId: context.userId,
      outputKey: storageKey(context.tenantId, "promo_short", "mp4"),
    });
    await tx
      .update(s)
      .set({
        state: "draft",
        currentVersion: version,
        approvedVersion: null,
        approvedByUserId: null,
        approvedAt: null,
        projectId: null,
      })
      .where(eq(s.id, short.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.promo_edited",
      resourceType: "carryon_promo_short",
      resourceId: short.id,
      newValues: { version, approvalTakenBack: short.state === "approved" },
    });
    return { version, file };
  });
  if (done.file) await storage.delete(done.file).catch(() => undefined);
  return { version: done.version };
}

/** Approves exactly the version whose finished video the owner saw. */
export async function approvePromo(
  db: Database,
  context: AccessContext,
  ports: PromoPorts,
  id: string,
  version: number,
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  await db.transaction(async (tx) => {
    await requireOn(tx, ports, context.tenantId);
    const short = await lockShort(tx, context.tenantId, id);
    if (short.state !== "draft") throw new CarryonError("wrong_state");
    if (short.currentVersion !== version)
      throw new CarryonError("stale_version");
    const seen = await versionOf(tx, short);
    if (seen.renderState !== "succeeded")
      throw new CarryonError("render_not_ready");
    await requireAllowed(tx, ports, context.tenantId, seen);
    const projectId = await createApprovedProject(tx, context, {
      workspaceId: short.workspaceId,
      language: short.language === "en" ? "en" : "hi",
      title: seen.title,
      description: seen.description,
      tags: seen.hashtags.map((h) => h.slice(1)),
      hashtags: seen.hashtags,
    });
    await tx
      .update(s)
      .set({
        state: "approved",
        approvedVersion: version,
        approvedByUserId: context.userId,
        approvedAt: new Date(),
        projectId,
      })
      .where(eq(s.id, short.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.promo_approved",
      resourceType: "carryon_promo_short",
      resourceId: short.id,
      newValues: { version },
    });
  });
}

/** Throws a Short away for good and deletes its video. Works with the switch off too. */
export async function discardPromo(
  db: Database,
  context: AccessContext,
  id: string,
  storage: StorageAdapter = getStorage(),
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const file = await db.transaction(async (tx) => {
    const short = await lockShort(tx, context.tenantId, id);
    if (short.state === "discarded") throw new CarryonError("wrong_state");
    if (await activeUpload(tx, short)) throw new CarryonError("on_youtube");
    const key = short.currentVersion
      ? await retireVersion(tx, await versionOf(tx, short))
      : null;
    await tx
      .update(s)
      .set({
        state: "discarded",
        approvedVersion: null,
        approvedByUserId: null,
        approvedAt: null,
      })
      .where(eq(s.id, short.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.promo_discarded",
      resourceType: "carryon_promo_short",
      resourceId: short.id,
      previousValues: { state: short.state },
    });
    return key;
  });
  if (file) await storage.delete(file).catch(() => undefined);
}

/** Puts a failed render back in the queue. */
export async function retryPromoRender(
  db: Database,
  context: AccessContext,
  ports: PromoPorts,
  id: string,
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  await db.transaction(async (tx) => {
    await requireOn(tx, ports, context.tenantId);
    const short = await lockShort(tx, context.tenantId, id);
    if (short.state !== "draft") throw new CarryonError("wrong_state");
    const version = await versionOf(tx, short);
    if (version.renderState !== "failed") throw new CarryonError("wrong_state");
    await requireAllowed(tx, ports, context.tenantId, version);
    await tx
      .update(v)
      .set({ renderState: "queued", renderAttempts: 0, renderError: null })
      .where(eq(v.id, version.id));
  });
}

// ------------------------------------------------------------ the worker

export type PromoClaim = {
  jobId: string;
  lease: string;
  outputUrl: string;
  width: number;
  height: number;
  scenes: {
    kind: PromoScene["kind"];
    heading: string;
    caption: string;
    durationMs: number;
    imageUrl: string | null;
  }[];
  brand: {
    name: string;
    primaryColor: string;
    accentColor: string;
    logo: { base64: string; contentType: string } | null;
  };
};

/**
 * Worker: the oldest waiting render, or one whose worker's lease ran out. FOR UPDATE SKIP LOCKED: two workers never
 * take one. A Short that may no longer be made fails here, before any photo leaves the storage.
 */
export async function claimPromoRender(
  db: Database,
  ports: PromoPorts,
  storage: StorageAdapter = getStorage(),
): Promise<PromoClaim | null> {
  for (let skipped = 0; skipped < 20; skipped += 1) {
    const lease = randomBytes(32).toString("base64url");
    const taken = await db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(v)
        .where(
          sql`${v.renderState} = 'queued' or (${v.renderState} = 'claimed' and ${v.leaseExpiresAt} < now())`,
        )
        .orderBy(asc(v.createdAt))
        .limit(1)
        .for("update", { skipLocked: true });
      if (!row) return null;
      const refuse = async (renderError: string) => {
        await tx
          .update(v)
          .set({
            renderState: "failed",
            renderError,
            leaseHash: null,
            leaseExpiresAt: null,
          })
          .where(eq(v.id, row.id));
        return "refused" as const;
      };
      if (row.renderAttempts >= RENDER_ATTEMPTS)
        return refuse("too_many_attempts");
      try {
        await requireOn(tx, ports, row.tenantId);
        await requireAllowed(tx, ports, row.tenantId, row);
      } catch (error) {
        if (error instanceof CarryonError) return refuse(error.reason);
        throw error;
      }
      await tx
        .update(v)
        .set({
          renderState: "claimed",
          renderAttempts: row.renderAttempts + 1,
          leaseHash: sha256(lease),
          leaseExpiresAt: new Date(Date.now() + RENDER_LEASE_MS),
          renderError: null,
        })
        .where(eq(v.id, row.id));
      return {
        row,
        look: await ports.look(tx, row.tenantId, row.sources.photos),
      };
    });
    if (!taken) return null;
    if (taken === "refused") continue;
    const { row, look } = taken;
    return {
      jobId: row.id,
      lease,
      outputUrl: await storage.signedUploadUrl(row.outputKey, {
        expiresIn: 3600,
        contentType: "video/mp4",
      }),
      width: PROMO_WIDTH,
      height: PROMO_HEIGHT,
      scenes: await Promise.all(
        row.scenes.map(async ({ photoId, ...scene }) => {
          const key = photoId ? look.photoKeys.get(photoId) : undefined;
          return {
            ...scene,
            imageUrl: key
              ? await storage.signedDownloadUrl(key, {
                  expiresIn: 3600,
                  downloadName: "photo.jpg",
                  contentType: "image/jpeg",
                })
              : null,
          };
        }),
      ),
      brand: {
        name: look.name,
        primaryColor: look.primaryColor,
        accentColor: look.accentColor,
        logo: look.logo
          ? {
              base64: Buffer.from(look.logo.bytes).toString("base64"),
              contentType: look.logo.contentType,
            }
          : null,
      },
    };
  }
  return null;
}

/** The render this lease belongs to, locked, or null for any mismatch. */
async function lockLeased(tx: DbTransaction, jobId: string, lease: string) {
  if (!isUuid(jobId)) return null;
  const [row] = await tx.select().from(v).where(eq(v.id, jobId)).for("update");
  if (!row || row.renderState !== "claimed" || !row.leaseHash) return null;
  return timingSafeEqual(
    Buffer.from(sha256(lease), "hex"),
    Buffer.from(row.leaseHash, "hex"),
  )
    ? row
    : null;
}

export type RenderReport = {
  width: number;
  height: number;
  durationMs: number;
  burnedIn: boolean;
};

/** Worker: the video is in storage. Size, shape, length and burned-in text are checked before it is accepted. */
export async function completePromoRender(
  db: Database,
  jobId: string,
  lease: string,
  report: RenderReport,
  storage: StorageAdapter = getStorage(),
): Promise<"accepted" | "rejected" | "unknown"> {
  return db.transaction(async (tx) => {
    const row = await lockLeased(tx, jobId, lease);
    if (!row) return "unknown";
    const bytes = await storage.size(row.outputKey);
    const expected = row.scenes.reduce((n, scene) => n + scene.durationMs, 0);
    const good =
      !!bytes &&
      report.width === PROMO_WIDTH &&
      report.height === PROMO_HEIGHT &&
      Math.abs(report.durationMs - expected) <= 1500 &&
      report.burnedIn;
    await tx
      .update(v)
      .set({
        leaseHash: null,
        leaseExpiresAt: null,
        ...(good
          ? {
              renderState: "succeeded" as const,
              outputBytes: bytes,
              durationMs: report.durationMs,
              burnedIn: true,
              renderedAt: new Date(),
            }
          : {
              renderState: "failed" as const,
              renderError: bytes ? "bad_output" : "output_missing",
            }),
      })
      .where(eq(v.id, row.id));
    return good ? "accepted" : "rejected";
  });
}

/** Worker: rendering failed. Any worker tries again until the attempts are used up. */
export async function failPromoRender(
  db: Database,
  jobId: string,
  lease: string,
  code: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const row = await lockLeased(tx, jobId, lease);
    if (!row) return false;
    await tx
      .update(v)
      .set({
        renderState:
          row.renderAttempts >= RENDER_ATTEMPTS ? "failed" : "queued",
        leaseHash: null,
        leaseExpiresAt: null,
        renderError: /^[a-z0-9_]{1,60}$/.test(code) ? code : "render_failed",
      })
      .where(eq(v.id, row.id));
    return true;
  });
}

// ------------------------------------------------------------ out of the door

/** The approved Short with its version, checked again right now, or a refusal. */
async function approvedNow(
  tx: DbTransaction,
  context: AccessContext,
  ports: PromoPorts,
  id: string,
) {
  await requireOn(tx, ports, context.tenantId);
  const short = await lockShort(tx, context.tenantId, id);
  if (short.state !== "approved" || !short.projectId)
    throw new CarryonError("not_approved");
  const version = await versionOf(tx, short);
  await requireAllowed(tx, ports, context.tenantId, version);
  return { short, version, projectId: short.projectId };
}

/** A short-lived link to the approved MP4, for WhatsApp and Instagram. */
export async function downloadPromo(
  db: Database,
  context: AccessContext,
  ports: PromoPorts,
  id: string,
  storage: StorageAdapter = getStorage(),
): Promise<string> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const key = await db.transaction(async (tx) => {
    const { short, version } = await approvedNow(tx, context, ports, id);
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.promo_downloaded",
      resourceType: "carryon_promo_short",
      resourceId: short.id,
      newValues: { version: version.version },
    });
    return version.outputKey;
  });
  return storage.signedDownloadUrl(key, {
    expiresIn: 300,
    downloadName: "promo-short.mp4",
    contentType: "video/mp4",
  });
}

/** Sends the approved Short to YouTube with the visibility the owner chose. Public needs their second tick. */
export async function uploadPromo(
  db: Database,
  context: AccessContext,
  ports: PromoPorts,
  id: string,
  input: { privacy: string; confirmPublic: boolean },
  deps: PublishDeps & { storage: StorageAdapter } = {
    ...defaultPublishDeps(),
    storage: getStorage(),
  },
): Promise<{ youtubeVideoId: string | null }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const privacy = z
    .enum(["private", "unlisted", "public"], "Choose who can see it.")
    .parse(input.privacy) satisfies VideoPrivacy;
  if (privacy === "public" && !input.confirmPublic)
    throw new CarryonError("confirmation_required");
  const { version, projectId } = await db.transaction((tx) =>
    approvedNow(tx, context, ports, id),
  );
  const bytes = await deps.storage.get(version.outputKey);
  if (!bytes || bytes.length !== version.outputBytes)
    throw new CarryonError("render_not_ready");
  return uploadServerFile(
    db,
    context,
    projectId,
    { bytes, fileName: "promo-short.mp4", contentType: "video/mp4" },
    privacy,
    deps,
  );
}

/** "Check YouTube": how processing goes; an upload that stopped half-way is ended so it can be sent again. */
export async function checkPromoUpload(
  db: Database,
  context: AccessContext,
  id: string,
  deps: PublishDeps = defaultPublishDeps(),
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const upload = await db.transaction(async (tx) =>
    activeUpload(tx, await lockShort(tx, context.tenantId, id)),
  );
  if (!upload) throw new CarryonError("upload_not_found");
  if (upload.state === "uploading")
    await cancelUpload(db, context, upload.id, deps);
  else await checkProcessingNow(db, context, upload.id, deps);
}

// ------------------------------------------------------------ the screen

export type PromoView = {
  id: string;
  slotDate: string | null;
  state: PromoState;
  errorCode: string | null;
  createdAt: Date;
  approvedAt: Date | null;
  version: {
    number: number;
    title: string;
    description: string;
    scenes: PromoScene[];
    renderState: Version["renderState"];
    renderError: string | null;
    durationMs: number | null;
    previewUrl: string | null;
  } | null;
  /** Something it rests on was withdrawn or is over. */
  blocked: boolean;
  upload: {
    state: string;
    privacy: string;
    youtubeVideoId: string | null;
    errorCode: string | null;
  } | null;
};

export type PromoOverview = {
  enabled: boolean;
  settings: PromoSettings | null;
  shorts: PromoView[];
};

/** The Promo Shorts page (`carryon.read`): the schedule and the latest Shorts that were not discarded. */
export async function getPromoOverview(
  db: Database,
  context: AccessContext,
  ports: PromoPorts,
  storage: StorageAdapter = getStorage(),
): Promise<PromoOverview> {
  assertCan(context, "carryon.read");
  const { tenantId } = context;
  const settings = await loadSettings(db, tenantId);
  const rows = await db
    .select({ short: s, version: v })
    .from(s)
    .leftJoin(
      v,
      and(
        eq(v.tenantId, s.tenantId),
        eq(v.shortId, s.id),
        eq(v.version, s.currentVersion),
      ),
    )
    .where(and(eq(s.tenantId, tenantId), sql`${s.state} <> 'discarded'`))
    .orderBy(desc(s.createdAt))
    .limit(30);
  const projects = rows.flatMap((r) => r.short.projectId ?? []);
  const uploads = projects.length
    ? await db
        .select({
          projectId: carryonUploads.projectId,
          state: carryonUploads.state,
          privacy: carryonUploads.privacy,
          youtubeVideoId: carryonUploads.youtubeVideoId,
          errorCode: carryonUploads.errorCode,
        })
        .from(carryonUploads)
        .where(
          and(
            eq(carryonUploads.tenantId, tenantId),
            inArray(carryonUploads.projectId, projects),
          ),
        )
        .orderBy(desc(carryonUploads.createdAt))
    : [];
  const shorts: PromoView[] = [];
  for (const { short, version } of rows) {
    const blocked =
      !!version && !(await ports.stillAllowed(db, tenantId, version.sources));
    const upload = uploads.find((u) => u.projectId === short.projectId);
    shorts.push({
      id: short.id,
      slotDate: short.slotDate,
      state: short.state,
      errorCode: short.errorCode,
      createdAt: short.createdAt,
      approvedAt: short.approvedAt,
      version: version && {
        number: version.version,
        title: version.title,
        description: version.description,
        scenes: version.scenes,
        renderState: version.renderState,
        renderError: version.renderError,
        durationMs: version.durationMs,
        previewUrl:
          version.renderState === "succeeded" && !blocked
            ? await storage.signedDownloadUrl(version.outputKey, {
                expiresIn: 900,
                downloadName: "preview.mp4",
                contentType: "video/mp4",
              })
            : null,
      },
      blocked,
      upload: upload ?? null,
    });
  }
  return {
    enabled: await ports.enabled(db, tenantId),
    settings: settings && {
      frequency: settings.frequency,
      weekday: settings.weekday,
      time: settings.time,
      language: settings.language,
    },
    shorts,
  };
}
