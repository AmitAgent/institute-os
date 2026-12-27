import { eq } from "drizzle-orm";
import { schema } from "@/lib/db";
import type { PaperBrand } from "@/lib/pdf/brand";
import type { DbExecutor } from "@/modules/audit";
import { loadLogo } from "./logo";
import { shippedLogo } from "./shipped-logo";
import { readablePrimary } from "./theme";

/** The institute's logo (uploaded, or shipped with the app) and main colour, for receipts, report cards and ID cards. */
export async function loadPaperBrand(
  db: DbExecutor,
  tenantId: string,
): Promise<PaperBrand | null> {
  const tb = schema.tenantBranding;
  const [row] = await db
    .select({ logoPath: tb.logoPath, primaryColor: tb.primaryColor })
    .from(tb)
    .where(eq(tb.tenantId, tenantId));
  if (!row) return null;
  return {
    logo:
      (await loadLogo(db, tenantId, row.logoPath))?.bytes ??
      shippedLogo(row.logoPath),
    color: readablePrimary(row.primaryColor),
  };
}
