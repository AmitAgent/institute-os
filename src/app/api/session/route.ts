import { requireApiMember } from "@/modules/identity-access/context";

export const dynamic = "force-dynamic";

/**
 * Minimal private endpoint: who am I in this institute? Needs an active membership (no specific permission).
 * Also the reference example of a protected route handler.
 */
export async function GET() {
  const result = await requireApiMember();
  if (result instanceof Response) return result;
  const { user, access } = result;
  return Response.json(
    { user, permissions: [...access.permissions].sort() },
    { headers: { "Cache-Control": "no-store" } },
  );
}
