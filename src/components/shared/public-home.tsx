import Image from "next/image";
import Link from "next/link";
import {
  BranchCard,
  CardGrid,
  InstituteContact,
  ProgramCard,
} from "@/components/public/parts";
import { messages } from "@/lib/messages";
import type { TenantConfig } from "@/modules/tenancy";
import type {
  PublicAnnouncement,
  PublicSite,
} from "@/modules/public-site/types";

const m = messages.public;

/**
 * The public landing page. Identity (name, logo, tagline) comes from tenant branding; everything else from
 * the public content the owner chose to publish (Phase 08). Nothing here is read from private records, and
 * every section disappears when it has nothing to show.
 */
export function PublicHome({
  tenant,
  site,
  announcements = [],
}: {
  tenant: TenantConfig;
  site: PublicSite;
  /** The newest published website announcements (Phase 46). */
  announcements?: PublicAnnouncement[];
}) {
  const { branding } = tenant;
  return (
    <div className="flex flex-col gap-12 py-6 sm:py-10">
      <section className="flex flex-col items-center gap-6 text-center">
        {branding.logoPath ? (
          <Image
            src={branding.logoPath}
            alt={tenant.name}
            width={192}
            height={192}
            priority
            unoptimized
            className="h-40 w-40 object-contain sm:h-48 sm:w-48"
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
          {site.intro ? (
            <p className="text-lg text-slate-900">{site.intro}</p>
          ) : null}
        </div>
        <Link
          href="/admissions"
          className="inline-flex min-h-12 items-center rounded-md bg-[var(--brand-primary)] px-6 font-semibold text-[var(--brand-on-primary)] shadow-sm hover:opacity-90"
        >
          {m.admissionsCta}
        </Link>
      </section>

      {announcements.length > 0 ? (
        <section
          aria-labelledby="announcements-heading"
          className="flex flex-col gap-4"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2
              id="announcements-heading"
              className="text-2xl font-semibold text-slate-950"
            >
              {messages.familyDesk.publicLatest}
            </h2>
            <Link
              href="/announcements"
              className="inline-flex min-h-11 items-center underline"
            >
              {messages.familyDesk.publicAll}
            </Link>
          </div>
          <ul className="flex flex-col gap-3">
            {announcements.slice(0, 3).map((a) => (
              <li
                key={`${a.publishedAt.toISOString()}-${a.title}`}
                className="rounded-lg border border-slate-200 p-4"
              >
                <h3 className="font-semibold text-slate-950">{a.title}</h3>
                <p className="line-clamp-3 whitespace-pre-line text-slate-800">
                  {a.body}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {site.programs.length > 0 ? (
        <section
          aria-labelledby="programs-heading"
          className="flex flex-col gap-4"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2
              id="programs-heading"
              className="text-2xl font-semibold text-slate-950"
            >
              {m.programsTitle}
            </h2>
            <Link
              href="/programs"
              className="inline-flex min-h-11 items-center underline"
            >
              {m.viewAll}
            </Link>
          </div>
          <CardGrid>
            {site.programs.map((program) => (
              <ProgramCard key={program.code} program={program} />
            ))}
          </CardGrid>
        </section>
      ) : null}

      {site.branches.length > 0 ? (
        <section
          aria-labelledby="branches-heading"
          className="flex flex-col gap-4"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2
              id="branches-heading"
              className="text-2xl font-semibold text-slate-950"
            >
              {m.branchesTitle}
            </h2>
            <Link
              href="/branches"
              className="inline-flex min-h-11 items-center underline"
            >
              {m.viewAll}
            </Link>
          </div>
          <CardGrid>
            {site.branches.map((branch) => (
              <BranchCard key={branch.code} branch={branch} />
            ))}
          </CardGrid>
        </section>
      ) : null}

      {site.contact ? (
        <section
          aria-labelledby="contact-heading"
          className="w-full max-w-md rounded-lg border border-slate-200 bg-slate-50 p-4"
        >
          <h2
            id="contact-heading"
            className="mb-2 font-semibold text-slate-950"
          >
            {m.contactHeading}
          </h2>
          <InstituteContact contact={site.contact} />
        </section>
      ) : null}
    </div>
  );
}
