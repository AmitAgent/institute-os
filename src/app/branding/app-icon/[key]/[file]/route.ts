import { getDb, withTenantScope } from "@/lib/db";
import { appIcon, appIconKey, isAppIconFile } from "@/modules/pwa";
import { getCurrentTenantResult } from "@/modules/tenancy/current";
import { loadLogo, logoResponse } from "@/modules/tenancy/logo";
import { shippedLogo } from "@/modules/tenancy/shipped-logo";

export const dynamic = "force-dynamic";

/**
 * An app icon of the institute whose host was asked (Phase 102). The address holds a key made from the logo, the
 * colour and the letters; any other key is a 404, so nobody can make the server draw more than these few pictures.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ key: string; file: string }> },
) {
  const { key, file } = await params;
  const result = await getCurrentTenantResult();
  if (!result.ok || !isAppIconFile(file) || key !== appIconKey(result.config))
    return logoResponse(null, "");
  const tenant = result.config;
  const { logoPath } = tenant.branding;
  const bytes = await appIcon(tenant, file, async () => {
    const uploaded = await withTenantScope(tenant.id, () =>
      loadLogo(getDb(), tenant.id, logoPath),
    );
    return uploaded?.bytes ?? shippedLogo(logoPath);
  });
  return logoResponse(
    { bytes, contentType: "image/png" },
    "public, max-age=31536000, immutable",
  );
}
