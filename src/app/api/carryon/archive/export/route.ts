import { toCsv } from "@/lib/csv";
import { getDb } from "@/lib/db";
import { zipFiles } from "@/lib/zip";
import { exportArchive } from "@/modules/ai-carryon";
import { requireApiPermission } from "@/modules/identity-access/context";
import { AccessDeniedError } from "@/modules/identity-access/policy";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Everything the retired CarryON parts kept, one CSV per part in a ZIP (ADR-0101). Audited by the service. */
export async function GET() {
  const result = await requireApiPermission("carryon.manage");
  if (result instanceof Response) return result;
  let tables: Awaited<ReturnType<typeof exportArchive>>;
  try {
    tables = await exportArchive(getDb(), result.access);
  } catch (error) {
    if (error instanceof AccessDeniedError)
      return Response.json({ error: "forbidden" }, { status: 403 });
    throw error;
  }
  const zip = zipFiles(
    tables.map((t) => ({
      name: `${t.name}.csv`,
      // The mark at the start makes Excel read Hindi correctly.
      bytes: Buffer.from(`\uFEFF${toCsv(t.head, t.rows)}`, "utf8"),
    })),
    new Date(),
  );
  return new Response(new Uint8Array(zip), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="carryon-archive.zip"',
      "Cache-Control": "no-store",
    },
  });
}
