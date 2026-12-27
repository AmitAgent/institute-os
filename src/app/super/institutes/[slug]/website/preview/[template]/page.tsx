import { PageHeader } from "@/components/ui/page-header";
import { notFound } from "next/navigation";
import { AppShell } from "@/components/shared/app-shell";
import { PublicHome } from "@/components/shared/public-home";
import { WEBSITE_TEMPLATES } from "@/lib/db/schema";
import { messages } from "@/lib/messages";
import { InstituteNotFoundError } from "@/modules/super-admin/institutes";
import { requireProvider } from "@/modules/super-admin/session";
import { getWebsitePreview } from "@/modules/super-admin/website";
import { isUploadedLogo } from "@/modules/tenancy/logo";
import { brandCssVars } from "@/modules/tenancy/theme";

const w = messages.superAdmin.website;

/** The institute's real first page in a template that is not chosen yet (Phase 82). Shows only what is public. */
export default async function PreviewPage({
  params,
}: {
  params: Promise<{ slug: string; template: string }>;
}) {
  await requireProvider();
  const { slug, template: asked } = await params;
  const template = WEBSITE_TEMPLATES.find((t) => t === asked);
  if (!template) notFound();
  const page = await getWebsitePreview(slug).catch((error: unknown) => {
    if (error instanceof InstituteNotFoundError) notFound();
    throw error;
  });
  const base = `/super/institutes/${slug}`;
  const branding = page && {
    ...page.tenant.branding,
    websiteTemplate: template,
    // Uploaded files are served on the institute's own host; here they come through the provider's routes.
    logoPath: isUploadedLogo(page.tenant.branding.logoPath)
      ? `${base}/logo`
      : page.tenant.branding.logoPath,
  };
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        back={{ href: `${base}/website`, label: w.title }}
        title={w.previewTitle.replace("{template}", w.templates[template])}
        description={w.previewNote}
      />
      {page && branding ? (
        <div
          inert
          style={brandCssVars(branding)}
          className="overflow-hidden rounded-control border-2 border-line-strong"
        >
          <AppShell role="public" tenant={{ ...page.tenant, branding }}>
            <PublicHome
              tenant={{ ...page.tenant, branding }}
              site={page.site}
              announcements={page.announcements}
              photos={page.photos.map((photo) => ({
                ...photo,
                src: `${base}/photos/${photo.src.split("/").pop()}`,
              }))}
            />
          </AppShell>
        </div>
      ) : (
        <p>{w.previewMissing}</p>
      )}
    </div>
  );
}
