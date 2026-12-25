import { getDb, withTenantScope } from "@/lib/db";
import { getCurrentTenantResult } from "@/modules/tenancy/current";
import { logoResponse } from "@/modules/tenancy/logo";
import { loadPhoto } from "@/modules/tenancy/photo";

export const dynamic = "force-dynamic";

/** A website photo (Phase 82, ADR-0094): public, only of the institute whose host was asked. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ file: string }> },
) {
  const { file } = await params;
  const tenant = await getCurrentTenantResult();
  if (!tenant.ok) return logoResponse(null, "");
  const { id } = tenant.config;
  const photo = await withTenantScope(id, () => loadPhoto(getDb(), id, file));
  // A day, not for ever: a removed photo should also leave browsers soon.
  return logoResponse(photo, "public, max-age=86400");
}
