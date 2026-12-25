import { getDb, withTenantScope } from "@/lib/db";
import { getCurrentTenantResult } from "@/modules/tenancy/current";
import { loadLogo, logoResponse } from "@/modules/tenancy/logo";

export const dynamic = "force-dynamic";

/**
 * The institute's logo (Phase 81, ADR-0093). Public, like the website it is on, but only the logo of the institute whose
 * host was asked. The address holds the file's hash, so it never changes and can be kept for ever.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ file: string }> },
) {
  const { file } = await params;
  const tenant = await getCurrentTenantResult();
  if (!tenant.ok) return logoResponse(null, "");
  const { id } = tenant.config;
  const logo = await withTenantScope(id, () =>
    loadLogo(getDb(), id, `/branding/logo/${file}`),
  );
  return logoResponse(logo, "public, max-age=31536000, immutable");
}
