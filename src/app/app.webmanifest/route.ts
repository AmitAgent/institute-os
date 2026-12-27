import { appManifest } from "@/modules/pwa";
import { getCurrentTenantResult } from "@/modules/tenancy/current";

export const dynamic = "force-dynamic";

/** The manifest of the institute whose host was asked. Public, like the website. */
export async function GET() {
  const tenant = await getCurrentTenantResult();
  if (!tenant.ok)
    return new Response("Not found", {
      status: tenant.reason === "unavailable" ? 503 : 404,
      headers: { "Cache-Control": "no-store" },
    });
  return new Response(JSON.stringify(appManifest(tenant.config)), {
    headers: {
      "Content-Type": "application/manifest+json",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
