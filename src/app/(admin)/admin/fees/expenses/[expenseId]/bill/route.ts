import { getStorage } from "@/integrations/storage";
import { getDb } from "@/lib/db";
import { expenseBillLink } from "@/modules/finance";
import { requireApiPermission } from "@/modules/identity-access/context";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "private, no-store" };

/** An expense's bill: a five-minute signed link after the permission check (Phase 42). Audited. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ expenseId: string }> },
) {
  const result = await requireApiPermission("expenses.read");
  if (result instanceof Response) return result;
  const { expenseId } = await params;
  const link = await expenseBillLink(
    getDb(),
    getStorage(),
    result.access,
    expenseId,
  );
  if (!link)
    return Response.json(
      { error: "not_found" },
      { status: 404, headers: noStore },
    );
  return new Response(null, {
    status: 303,
    headers: { ...noStore, Location: link },
  });
}
