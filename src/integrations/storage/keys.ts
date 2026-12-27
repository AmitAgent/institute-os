import { randomUUID } from "node:crypto";
import { z } from "zod";

/** What a stored file is for; part of its key. */
export const FILE_PURPOSES = [
  "homework",
  "resource",
  "task",
  "thumbnail",
  "recording",
  "short",
  "report_card",
  "expense_bill",
  "promo_photo",
  "promo_short",
] as const;
export type FilePurpose = (typeof FILE_PURPOSES)[number];

const uuid = z.uuid();

/**
 * `tenants/<tenantId>/<purpose>/<yyyy>/<mm>/<random uuid>.<ext>`. Never the original file name, never anything from
 * the user except the purpose and extension, which are checked against fixed lists.
 */
export function storageKey(
  tenantId: string,
  purpose: FilePurpose,
  extension: string,
  at: Date = new Date(),
): string {
  if (!uuid.safeParse(tenantId).success) throw new Error("bad tenant id");
  if (!FILE_PURPOSES.includes(purpose)) throw new Error("bad purpose");
  if (!/^[a-z0-9]{1,5}$/.test(extension)) throw new Error("bad extension");
  const yyyy = String(at.getUTCFullYear());
  const mm = String(at.getUTCMonth() + 1).padStart(2, "0");
  return `tenants/${tenantId}/${purpose}/${yyyy}/${mm}/${randomUUID()}.${extension}`;
}

/** Does this key belong to this tenant? Checked before every signed link, as a second wall after the database. */
export function keyBelongsToTenant(key: string, tenantId: string): boolean {
  return (
    uuid.safeParse(tenantId).success &&
    key.startsWith(`tenants/${tenantId}/`) &&
    !key.includes("..") &&
    /^[a-z0-9/._-]+$/.test(key)
  );
}
