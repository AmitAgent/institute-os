import { cookies } from "next/headers";
import { getDb } from "@/lib/db";
import {
  CarryonError,
  completeYouTubeConnect,
  OAUTH_COOKIE,
} from "@/modules/ai-carryon";
import { requireApiPermission } from "@/modules/identity-access/context";
import { backToScreen, requestOrigin } from "../request-origin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Google sends the owner back here (Phase 30A, ADR-0037). The state must match the sealed cookie, and the cookie must
 * belong to this institute and this signed-in person. The cookie is single use: deleted whatever happens. The code and
 * tokens never appear in a response, a redirect or a log.
 */
export async function GET(request: Request) {
  const origin = requestOrigin(request);
  if (!origin) return Response.json({ error: "not_found" }, { status: 404 });
  const jar = await cookies();
  const cookie = jar.get(OAUTH_COOKIE.name)?.value;
  jar.delete({ name: OAUTH_COOKIE.name, path: OAUTH_COOKIE.path });

  const result = await requireApiPermission("carryon.manage");
  // Signed out or no permission: the screen itself sends them to sign in or says no access.
  if (result instanceof Response)
    return Response.redirect(
      backToScreen(origin, { error: "oauth_state_invalid" }),
      303,
    );
  const params = new URL(request.url).searchParams;
  try {
    await completeYouTubeConnect(getDb(), result.access, {
      cookie,
      state: params.get("state"),
      code: params.get("code"),
      error: params.get("error"),
    });
  } catch (error) {
    if (error instanceof CarryonError)
      return Response.redirect(
        backToScreen(origin, { error: error.reason }),
        303,
      );
    throw error;
  }
  return Response.redirect(backToScreen(origin, { connected: true }), 303);
}
