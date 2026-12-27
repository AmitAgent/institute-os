import { serviceWorkerSource } from "@/modules/pwa";
import { getCurrentTenantResult } from "@/modules/tenancy/current";

export const dynamic = "force-dynamic";

/** The service worker, only on an institute's own address. Never on the provider's. */
export async function GET() {
  const tenant = await getCurrentTenantResult();
  if (!tenant.ok)
    return new Response("Not found", {
      status: tenant.reason === "unavailable" ? 503 : 404,
      headers: { "Cache-Control": "no-store" },
    });
  return new Response(serviceWorkerSource(), {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
