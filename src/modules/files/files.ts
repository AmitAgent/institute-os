import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { schema } from "@/lib/db";
import type { StoredFilePurpose } from "@/lib/db/schema";
import { keyBelongsToTenant, storageKey } from "@/integrations/storage/keys";
import {
  SIGNED_URL_SECONDS,
  type StorageAdapter,
} from "@/integrations/storage/types";
import {
  ALLOWED_TYPES_TEXT,
  checkUpload,
  MAX_UPLOAD_BYTES,
} from "@/integrations/storage/validate";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import type { AccessContext } from "@/modules/identity-access/policy";

/**
 * Stored files (Phase 23A.1, ADR-0030). These functions do NOT decide who may upload or download: the calling
 * service checks that first (homework scope, guardian links). They only validate, store under the tenant's prefix,
 * and issue short-lived links for files of the same tenant.
 */

export class UploadRejectedError extends Error {
  constructor(public readonly reason: "empty" | "too_large" | "type") {
    super(
      reason === "too_large"
        ? `The file is too large. The limit is ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`
        : reason === "empty"
          ? "The file is empty."
          : `That type of file is not allowed. Upload a ${ALLOWED_TYPES_TEXT} file.`,
    );
    this.name = "UploadRejectedError";
  }
}

export type StoredFile = {
  id: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
};

/**
 * Validates the bytes, puts them in storage under `tenants/<tenant>/<purpose>/...`, then records the metadata. If the
 * database insert fails the object is deleted again (best effort).
 */
export async function storeFile(
  db: DbExecutor,
  storage: StorageAdapter,
  context: AccessContext,
  input: { purpose: StoredFilePurpose; name: string; bytes: Uint8Array },
): Promise<StoredFile> {
  const check = checkUpload(input.bytes, input.name);
  if (!check.ok) throw new UploadRejectedError(check.reason);
  const key = storageKey(context.tenantId, input.purpose, check.type.extension);
  await storage.put(key, input.bytes, check.type.contentType);
  try {
    const [row] = await db
      .insert(schema.storedFiles)
      .values({
        tenantId: context.tenantId,
        storageKey: key,
        purpose: input.purpose,
        fileName: check.safeName,
        contentType: check.type.contentType,
        sizeBytes: check.size,
        sha256: createHash("sha256").update(input.bytes).digest("hex"),
        uploadedByUserId: context.userId,
      })
      .returning({ id: schema.storedFiles.id });
    await writeAuditLog(db, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "file.uploaded",
      resourceType: "stored_file",
      resourceId: row!.id,
      newValues: {
        purpose: input.purpose,
        contentType: check.type.contentType,
        sizeBytes: check.size,
      },
      requestId: context.requestId ?? null,
    });
    return {
      id: row!.id,
      fileName: check.safeName,
      contentType: check.type.contentType,
      sizeBytes: check.size,
    };
  } catch (error) {
    await storage.delete(key).catch(() => undefined);
    throw error;
  }
}

/**
 * A short-lived link to a file of this tenant, for a caller that has ALREADY checked the person may see it. Writes a
 * `file.downloaded` audit row. Null for a missing or foreign file.
 */
export async function signedFileLink(
  db: DbExecutor,
  storage: StorageAdapter,
  context: { tenantId: string; userId: string; requestId?: string | null },
  fileId: string,
  via: string,
): Promise<string | null> {
  const f = schema.storedFiles;
  const [row] = await db
    .select({
      id: f.id,
      storageKey: f.storageKey,
      fileName: f.fileName,
      contentType: f.contentType,
    })
    .from(f)
    .where(and(eq(f.tenantId, context.tenantId), eq(f.id, fileId)));
  if (!row || !keyBelongsToTenant(row.storageKey, context.tenantId))
    return null;
  await writeAuditLog(db, {
    tenantId: context.tenantId,
    actorUserId: context.userId,
    source: "app",
    action: "file.downloaded",
    resourceType: "stored_file",
    resourceId: row.id,
    newValues: { via },
    requestId: context.requestId ?? null,
  });
  return storage.signedDownloadUrl(row.storageKey, {
    expiresIn: SIGNED_URL_SECONDS,
    downloadName: row.fileName,
    contentType: row.contentType,
  });
}
