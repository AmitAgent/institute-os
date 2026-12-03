import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "./auth";
import { signInUrl } from "./redirect";

/** The validated session for the current request (database-checked), or null. */
export async function getCurrentSession() {
  return getAuth().api.getSession({ headers: await headers() });
}

/** For server components and layouts of protected pages: redirects anonymous visitors to sign-in. */
export async function requireSession(nextPath?: string) {
  const session = await getCurrentSession();
  if (!session) redirect(signInUrl(nextPath));
  return session;
}

/**
 * For private route handlers: returns the session, or a ready-made 401 response.
 *   const result = await requireApiSession(request);
 *   if (result instanceof Response) return result;
 * A valid session is NOT permission to see tenant data: Phase 06 adds the membership and permission check.
 */
export async function requireApiSession(request: Request) {
  const session = await getAuth().api.getSession({ headers: request.headers });
  if (!session) {
    return Response.json(
      { error: "unauthenticated" },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }
  return session;
}
