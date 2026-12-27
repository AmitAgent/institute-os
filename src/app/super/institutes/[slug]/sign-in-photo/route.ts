import { getInstituteSignInPhoto } from "@/modules/super-admin/branding";
import { requireProvider } from "@/modules/super-admin/session";
import { logoResponse } from "@/modules/tenancy/logo";

export const dynamic = "force-dynamic";

/** The sign-in photo of any institute, for the provider's preview: this host is no institute's (Phase 93). */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  await requireProvider();
  const { slug } = await params;
  return logoResponse(
    await getInstituteSignInPhoto(slug).catch(() => null),
    "private, no-store",
  );
}
