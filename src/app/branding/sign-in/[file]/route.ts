import { getDb, withTenantScope } from "@/lib/db";
import { getCurrentTenantResult } from "@/modules/tenancy/current";
import { logoResponse } from "@/modules/tenancy/logo";
import { loadSignInPhoto } from "@/modules/tenancy/photo";

export const dynamic = "force-dynamic";

/** The sign-in page's photo (Phase 93, ADR-0102): public, only of the institute whose host was asked. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ file: string }> },
) {
  const { file } = await params;
  const tenant = await getCurrentTenantResult();
  if (!tenant.ok) return logoResponse(null, "");
  const { id } = tenant.config;
  const photo = await withTenantScope(id, () =>
    loadSignInPhoto(getDb(), id, file),
  );
  // A day, not for ever: a removed photo should also leave browsers soon.
  return logoResponse(photo, "public, max-age=86400");
}
