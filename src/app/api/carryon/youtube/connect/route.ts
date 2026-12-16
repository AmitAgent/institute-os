import { cookies } from "next/headers";
import { getDb } from "@/lib/db";
import {
  CarryonError,
  OAUTH_COOKIE,
  startYouTubeConnect,
} from "@/modules/ai-carryon";
import { requireApiPermission } from "@/modules/identity-access/context";
import { getEnv } from "@/lib/env";
import { backToScreen, requestOrigin } from "../request-origin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Starts connecting a YouTube channel (Phase 30A, ADR-0037). POST from the YouTube screen's form only: the browser's
 * Origin must be this institute's own, so another site cannot start a connection. Seals the OAuth state in an
 * HTTP-only cookie limited to the callback path, then sends the owner to Google.
 */
export async function POST(request: Request) {
  const origin = requestOrigin(request);
  if (!origin || request.headers.get("origin") !== origin)
    return Response.json({ error: "forbidden" }, { status: 403 });
  const result = await requireApiPermission("carryon.manage");
  if (result instanceof Response) return result;
  let started: Awaited<ReturnType<typeof startYouTubeConnect>>;
  try {
    const form = await request.formData().catch(() => null);
    started = await startYouTubeConnect(getDb(), result.access, {
      origin,
      publish: form?.get("access") === "publish",
    });
  } catch (error) {
    if (error instanceof CarryonError)
      return Response.redirect(
        backToScreen(origin, { error: error.reason }),
        303,
      );
    throw error;
  }
  (await cookies()).set(OAUTH_COOKIE.name, started.stateCookie, {
    httpOnly: true,
    secure: !["local", "test"].includes(getEnv().APP_ENV),
    // Lax: the cookie must come back on Google's top-level redirect to the callback.
    sameSite: "lax",
    path: OAUTH_COOKIE.path,
    maxAge: OAUTH_COOKIE.maxAgeSeconds,
  });
  return new Response(null, {
    status: 303,
    headers: {
      Location: started.authorizationUrl,
      "Cache-Control": "no-store",
    },
  });
}
