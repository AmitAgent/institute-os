import { requireApiSession } from "@/modules/identity-access/session";

export const dynamic = "force-dynamic";

/** Minimal private endpoint: who am I? Also the reference example of a protected route handler. */
export async function GET(request: Request) {
  const session = await requireApiSession(request);
  if (session instanceof Response) return session;
  const { id, name, email } = session.user;
  return Response.json(
    { user: { id, name, email } },
    { headers: { "Cache-Control": "no-store" } },
  );
}
