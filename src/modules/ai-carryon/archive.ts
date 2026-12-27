import { lt, sql } from "drizzle-orm";
import { getStorage, type StorageAdapter } from "@/integrations/storage";
import type { Database } from "@/lib/db";
import { carryonChatMessages } from "@/lib/db/schema/carryon-chat";
import { writeAuditLog } from "@/modules/audit";
import {
  assertCan,
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { CarryonError } from "./errors";
import { auditBase } from "./shared";

/**
 * What the retired parts of CarryON left behind (ADR-0101): live classes, chat, long videos, thumbnails, transcripts,
 * lecture clips and the weekly AutoPilot. The database refuses changes to these tables; this module only reads them.
 */
const TABLES = [
  "carryon_content_projects",
  "carryon_metadata_drafts",
  "carryon_uploads",
  "carryon_thumbnails",
  "carryon_live_broadcasts",
  "carryon_chat_sessions",
  "carryon_transcripts",
  "carryon_learning_drafts",
  "carryon_recordings",
  "carryon_short_candidates",
  "carryon_render_jobs",
  "carryon_autopilot_settings",
  "carryon_autopilot_runs",
  "carryon_autopilot_stages",
  "carryon_channel_settings",
] as const;

/** Never leave the server, not even to the owner: an upload address and a worker's lease work like passwords. */
const SECRET = new Set(["session_encrypted", "lease_hash"]);

const FILES = {
  thumbnail: {
    table: "carryon_thumbnails",
    key: "storage_key",
    done: sql`true`,
  },
  recording: {
    table: "carryon_recordings",
    key: "storage_key",
    done: sql`state = 'ready'`,
  },
  clip: {
    table: "carryon_render_jobs",
    key: "output_key",
    done: sql`state = 'succeeded'`,
  },
} as const;
export type ArchiveFileKind = keyof typeof FILES;

export type ArchiveOverview = {
  tables: { name: string; rows: number }[];
  files: { kind: ArchiveFileKind; id: string; createdAt: Date }[];
};

export async function getArchive(
  db: Database,
  context: AccessContext,
): Promise<ArchiveOverview> {
  assertCan(context, "carryon.read");
  const tables: ArchiveOverview["tables"] = [];
  for (const name of TABLES) {
    const result = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from ${sql.identifier(name)} where tenant_id = ${context.tenantId}`,
    );
    tables.push({ name, rows: result.rows[0]!.n });
  }
  const files: ArchiveOverview["files"] = [];
  for (const kind of Object.keys(FILES) as ArchiveFileKind[]) {
    const f = FILES[kind];
    const result = await db.execute<{ id: string; created_at: string }>(
      sql`select id, created_at from ${sql.identifier(f.table)}
        where tenant_id = ${context.tenantId} and ${f.done} order by created_at desc limit 500`,
    );
    for (const r of result.rows)
      files.push({ kind, id: r.id, createdAt: new Date(r.created_at) });
  }
  return { tables, files };
}

/** Every kept row as plain cells, one entry per table. The caller makes the files. Audited. */
export async function exportArchive(
  db: Database,
  context: AccessContext,
): Promise<{ name: string; head: string[]; rows: (string | null)[][] }[]> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const out: { name: string; head: string[]; rows: (string | null)[][] }[] = [];
  for (const name of TABLES) {
    const result = await db.execute(
      sql`select * from ${sql.identifier(name)} where tenant_id = ${context.tenantId} order by created_at`,
    );
    const head = result.fields
      .map((f) => f.name)
      .filter((column) => !SECRET.has(column));
    out.push({
      name,
      head,
      rows: result.rows.map((row) =>
        head.map((column) => {
          const value = row[column];
          if (value === null || value === undefined) return null;
          if (value instanceof Date) return value.toISOString();
          return typeof value === "object"
            ? JSON.stringify(value)
            : String(value);
        }),
      ),
    });
  }
  await writeAuditLog(db, {
    ...auditBase(context),
    action: "carryon.archive_exported",
    resourceType: "tenant",
    resourceId: context.tenantId,
    newValues: { rows: out.reduce((n, t) => n + t.rows.length, 0) },
  });
  return out;
}

/** A five-minute link to one kept file of this institute. */
export async function archiveFileUrl(
  db: Database,
  context: AccessContext,
  kind: string,
  id: string,
  storage: StorageAdapter = getStorage(),
): Promise<string> {
  assertCan(context, "carryon.read");
  if (!Object.hasOwn(FILES, kind) || !/^[0-9a-f-]{36}$/i.test(id))
    throw new CarryonError("archive_file_not_found");
  const f = FILES[kind as ArchiveFileKind];
  const result = await db.execute<{ key: string }>(
    sql`select ${sql.identifier(f.key)} as key from ${sql.identifier(f.table)}
      where tenant_id = ${context.tenantId} and id = ${id}::uuid and ${f.done}`,
  );
  const key = result.rows[0]?.key;
  if (!key) throw new CarryonError("archive_file_not_found");
  const extension = key.split(".").pop()!;
  return storage.signedDownloadUrl(key, {
    expiresIn: 300,
    downloadName: `${kind}-${id.slice(0, 8)}.${extension}`,
    contentType:
      { jpg: "image/jpeg", png: "image/png", mp4: "video/mp4" }[extension] ??
      "application/octet-stream",
  });
}

/** Viewers were told their chat is kept for 7 days (ADR-0042). That goes on after live chat itself was retired. */
export async function purgeOldChat(db: Database, days = 7): Promise<number> {
  const deleted = await db
    .delete(carryonChatMessages)
    .where(
      lt(
        carryonChatMessages.createdAt,
        new Date(Date.now() - days * 24 * 3600_000),
      ),
    )
    .returning({ id: carryonChatMessages.id });
  return deleted.length;
}
