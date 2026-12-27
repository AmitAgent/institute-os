import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BrandingForm } from "@/components/super/branding-form";
import { SuperHeader } from "@/app/super/_components/super-header";
import { messages } from "@/lib/messages";
import { getInstituteBranding } from "@/modules/super-admin/branding";
import { InstituteNotFoundError } from "@/modules/super-admin/institutes";
import { requireProvider } from "@/modules/super-admin/session";
import { isUploadedLogo } from "@/modules/tenancy/logo";
import { saveBrandingAction } from "./actions";

const m = messages.superAdmin;

export default async function BrandingPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const provider = await requireProvider();
  const { slug } = await params;
  const b = await getInstituteBranding(slug).catch((error: unknown) => {
    if (error instanceof InstituteNotFoundError) notFound();
    throw error;
  });
  // An uploaded logo is served by the institute's own host; here it comes through the provider's route.
  const logoUrl = isUploadedLogo(b.logoPath)
    ? `/super/institutes/${b.slug}/logo?v=${b.logoPath!.slice(-16, -4)}`
    : b.logoPath;
  return (
    <>
      <SuperHeader email={provider.email} />
      <main className="flex flex-col gap-4">
        <Link
          href={`/super/institutes/${b.slug}`}
          className="inline-flex min-h-11 items-center self-start font-medium text-brand underline underline-offset-4"
        >
          {m.branding.back.replace("{name}", b.name)}
        </Link>
        <PageHeader title={m.branding.title} />
        <p className="text-ink-muted">{m.branding.intro}</p>
        <BrandingForm
          action={saveBrandingAction}
          slug={b.slug}
          logoUrl={logoUrl}
          photoUrl={
            b.signInPhotoPath
              ? `/super/institutes/${b.slug}/sign-in-photo?v=${b.signInPhotoPath.slice(-16, -4)}`
              : null
          }
          saved={{
            name: b.name,
            brandName: b.brandName ?? "",
            shortName: b.shortName ?? "",
            tagline: b.tagline ?? "",
            primaryColor: b.primaryColor,
            accentColor: b.accentColor,
            theme: b.theme ?? "modern",
            welcomeLine: b.welcomeLine ?? "",
          }}
        />
      </main>
    </>
  );
}
