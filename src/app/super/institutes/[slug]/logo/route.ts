import {
  getInstituteBranding,
  getInstituteLogo,
} from "@/modules/super-admin/branding";
import { requireProvider } from "@/modules/super-admin/session";
import { logoResponse } from "@/modules/tenancy/logo";

export const dynamic = "force-dynamic";

/** The uploaded logo of any institute, for the provider's preview: this host is no institute's (Phase 81). */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  await requireProvider();
  const { slug } = await params;
  const branding = await getInstituteBranding(slug).catch(() => null);
  return logoResponse(
    branding && (await getInstituteLogo(slug, branding.logoPath)),
    "private, no-store",
  );
}
