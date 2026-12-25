import { requireProvider } from "@/modules/super-admin/session";
import { getInstitutePhoto } from "@/modules/super-admin/website";
import { logoResponse } from "@/modules/tenancy/logo";

export const dynamic = "force-dynamic";

/** A website photo of any institute, for the provider's screens: this host is no institute's (Phase 82). */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ slug: string; file: string }> },
) {
  await requireProvider();
  const { slug, file } = await params;
  return logoResponse(
    await getInstitutePhoto(slug, file).catch(() => null),
    "private, no-store",
  );
}
