import Image from "next/image";
import Link from "next/link";
import { messages } from "@/lib/messages";
import type { TenantConfig } from "@/modules/tenancy";

/** Public landing content, driven entirely by tenant configuration (full website arrives in Phase 08). */
export function PublicHome({ tenant }: { tenant: TenantConfig }) {
  const { branding, settings } = tenant;
  const address = [
    settings.addressLine,
    settings.city,
    settings.state,
    settings.postalCode,
  ]
    .filter(Boolean)
    .join(", ");
  const hasContact = settings.contactPhone || settings.contactEmail || address;
  return (
    <div className="flex flex-col items-center gap-8 py-6 text-center sm:py-12">
      {branding.logoPath ? (
        <Image
          src={branding.logoPath}
          alt={tenant.name}
          width={192}
          height={192}
          priority
          unoptimized
          className="h-40 w-40 sm:h-48 sm:w-48"
        />
      ) : null}
      <div className="flex max-w-2xl flex-col gap-3">
        {branding.brandName ? (
          <p className="text-lg font-medium text-slate-700">
            {branding.brandName}
          </p>
        ) : null}
        <h1 className="text-3xl font-bold text-slate-950 sm:text-4xl">
          {tenant.name}
        </h1>
        {branding.tagline ? (
          <p className="text-lg text-slate-700">{branding.tagline}</p>
        ) : null}
      </div>
      <Link
        href="/admissions"
        className="inline-flex min-h-12 items-center rounded-md bg-[var(--brand-primary)] px-6 font-semibold text-[var(--brand-on-primary)] shadow-sm hover:opacity-90"
      >
        {messages.public.admissionsCta}
      </Link>
      {hasContact ? (
        <section
          aria-labelledby="contact-heading"
          className="w-full max-w-md rounded-lg border border-slate-200 bg-slate-50 p-4 text-left"
        >
          <h2 id="contact-heading" className="font-semibold text-slate-950">
            {messages.public.contactHeading}
          </h2>
          <dl className="mt-2 flex flex-col gap-1 text-sm text-slate-800">
            {settings.contactPhone ? (
              <div className="flex gap-2">
                <dt className="font-medium">{messages.public.phoneLabel}:</dt>
                <dd>
                  <a
                    className="underline"
                    href={`tel:${settings.contactPhone}`}
                  >
                    {settings.contactPhone}
                  </a>
                </dd>
              </div>
            ) : null}
            {settings.contactEmail ? (
              <div className="flex gap-2">
                <dt className="font-medium">{messages.public.emailLabel}:</dt>
                <dd>
                  <a
                    className="underline"
                    href={`mailto:${settings.contactEmail}`}
                  >
                    {settings.contactEmail}
                  </a>
                </dd>
              </div>
            ) : null}
            {address ? <p>{address}</p> : null}
          </dl>
        </section>
      ) : null}
    </div>
  );
}
