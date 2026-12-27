import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import {
  BranchCard,
  CardGrid,
  InstituteContact,
  ProgramCard,
} from "@/components/public/parts";
import { HeroLogin } from "@/components/public/login";
import { messages } from "@/lib/messages";
import type { TenantConfig } from "@/modules/tenancy";
import type {
  PublicAnnouncement,
  PublicPhoto,
  PublicSite,
} from "@/modules/public-site/types";

const m = messages.public;

type HomeProps = {
  tenant: TenantConfig;
  site: PublicSite;
  /** The newest published website announcements (Phase 46). */
  announcements?: PublicAnnouncement[];
  /** Website photos, main one first (Phase 82). */
  photos?: PublicPhoto[];
};

/**
 * The public landing page. Identity (name, logo, tagline) comes from tenant branding; everything else from
 * the public content the owner chose to publish (Phase 08). Nothing here is read from private records, and
 * every section disappears when it has nothing to show.
 *
 * Three templates (Phase 82, ADR-0094) arrange the SAME sections and get the same data. A template must never read or
 * show anything of its own.
 */
export function PublicHome({
  tenant,
  site,
  announcements = [],
  photos = [],
}: HomeProps) {
  const [main, ...others] = photos;
  const props = { tenant, site, main };
  const news = <Announcements key="news" announcements={announcements} />;
  const programs = <Programs key="programs" site={site} />;
  const branches = <Branches key="branches" site={site} />;
  const contact = <Contact key="contact" site={site} />;
  const gallery = <Gallery key="gallery" photos={others} />;
  const layouts: Record<
    TenantConfig["branding"]["websiteTemplate"],
    ReactNode[]
  > = {
    school: [
      <SchoolHero key="hero" {...props} />,
      news,
      programs,
      branches,
      gallery,
      contact,
    ],
    coaching: [
      <CoachingHero key="hero" {...props} />,
      programs,
      news,
      branches,
      contact,
      gallery,
    ],
    modern: [
      <ModernHero key="hero" {...props} />,
      gallery,
      programs,
      branches,
      news,
      contact,
    ],
  };
  return (
    <div className="flex flex-col gap-12 py-6 sm:py-10">
      {layouts[tenant.branding.websiteTemplate]}
    </div>
  );
}

type HeroProps = {
  tenant: TenantConfig;
  site: PublicSite;
  main?: PublicPhoto;
};

function Photo({
  photo,
  className,
  first = false,
}: {
  photo: PublicPhoto;
  className: string;
  first?: boolean;
}) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- already small, and served by the institute's own host
    <img
      src={photo.src}
      alt={photo.description}
      loading={first ? "eager" : "lazy"}
      className={`w-full object-cover ${className}`}
    />
  );
}

function Logo({
  tenant,
  className,
}: {
  tenant: TenantConfig;
  className: string;
}) {
  if (!tenant.branding.logoPath) return null;
  return (
    <Image
      src={tenant.branding.logoPath}
      alt={tenant.name}
      width={192}
      height={192}
      priority
      unoptimized
      className={`object-contain ${className}`}
    />
  );
}

/** Name, brand line, tagline and introduction: the same words in every template. */
function HeroText({
  tenant,
  site,
  soft = "text-slate-700",
  strong = "text-slate-950",
}: HeroProps & { soft?: string; strong?: string }) {
  const { branding } = tenant;
  return (
    <>
      {branding.brandName ? (
        <p className={`text-lg font-medium ${soft}`}>{branding.brandName}</p>
      ) : null}
      <h1 className={`text-3xl font-bold break-words sm:text-4xl ${strong}`}>
        {tenant.name}
      </h1>
      {branding.tagline ? (
        <p className={`text-lg ${soft}`}>{branding.tagline}</p>
      ) : null}
      {site.intro ? <p className={`text-lg ${strong}`}>{site.intro}</p> : null}
    </>
  );
}

function AdmissionsLink({ className }: { className: string }) {
  return (
    <Link
      href="/admissions"
      className={`inline-flex min-h-12 items-center rounded-md px-6 font-semibold shadow-sm hover:opacity-90 ${className}`}
    >
      {m.admissionsCta}
    </Link>
  );
}
const PRIMARY = "bg-[var(--brand-primary)] text-[var(--brand-on-primary)]";
const ACCENT = "bg-[var(--brand-accent)] text-[var(--brand-on-accent)]";

/** School: the main photo as a wide banner, then the logo and name in the middle. */
function SchoolHero(props: HeroProps) {
  return (
    <section className="flex flex-col items-center gap-6 text-center">
      {props.main ? (
        <Photo
          photo={props.main}
          first
          className="aspect-[2/1] rounded-lg sm:aspect-[3/1]"
        />
      ) : null}
      <Logo tenant={props.tenant} className="h-40 w-40 sm:h-48 sm:w-48" />
      <div className="flex max-w-2xl flex-col gap-3">
        <HeroText {...props} />
      </div>
      <div className="flex flex-wrap justify-center gap-3">
        <AdmissionsLink className={PRIMARY} />
        <HeroLogin className="rounded-md text-brand" />
      </div>
    </section>
  );
}

/** Coaching: a block in the main colour, words on the left, photo (or logo) on the right; courses come next. */
function CoachingHero(props: HeroProps) {
  const text = "text-[var(--brand-on-primary)]";
  return (
    <section
      className={`grid items-center gap-6 overflow-hidden rounded-xl p-6 sm:p-10 md:grid-cols-2 ${PRIMARY}`}
    >
      <div className="flex min-w-0 flex-col items-start gap-3">
        <HeroText {...props} soft={text} strong={text} />
        <div className="mt-2 flex flex-wrap gap-3">
          <AdmissionsLink className={ACCENT} />
          <HeroLogin className="rounded-md text-on-brand" />
        </div>
      </div>
      {props.main ? (
        <Photo photo={props.main} first className="aspect-[4/3] rounded-lg" />
      ) : (
        <div className="flex justify-center rounded-lg bg-white p-4 empty:hidden">
          <Logo tenant={props.tenant} className="h-40 w-40" />
        </div>
      )}
    </section>
  );
}

/** Modern: a large photo with the words in a white card over its lower edge; the gallery comes next. */
function ModernHero(props: HeroProps) {
  return (
    <section className="flex flex-col items-start">
      {props.main ? (
        <Photo
          photo={props.main}
          first
          className="aspect-[4/3] rounded-2xl sm:aspect-[21/9]"
        />
      ) : null}
      <div
        className={`relative flex max-w-2xl flex-col items-start gap-4 border-l-4 border-[var(--brand-accent)] bg-white p-6 ${
          props.main ? "-mt-12 mr-4 rounded-r-2xl shadow-lg sm:ml-8" : ""
        }`}
      >
        {props.main ? null : (
          <Logo tenant={props.tenant} className="h-24 w-24" />
        )}
        <HeroText {...props} />
        <div className="flex flex-wrap gap-3">
          <AdmissionsLink className={`rounded-full ${PRIMARY}`} />
          <HeroLogin className="rounded-md text-brand" />
        </div>
      </div>
    </section>
  );
}

function Section({
  id,
  title,
  href,
  linkText,
  children,
}: {
  id: string;
  title: string;
  href?: string;
  linkText?: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={id} className="text-2xl font-semibold text-slate-950">
          {title}
        </h2>
        {href ? (
          <Link
            href={href}
            className="inline-flex min-h-11 items-center underline"
          >
            {linkText}
          </Link>
        ) : null}
      </div>
      {children}
    </section>
  );
}

function Announcements({
  announcements,
}: {
  announcements: PublicAnnouncement[];
}) {
  if (!announcements.length) return null;
  return (
    <Section
      id="announcements-heading"
      title={messages.familyDesk.publicLatest}
      href="/announcements"
      linkText={messages.familyDesk.publicAll}
    >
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
    </Section>
  );
}

function Programs({ site }: { site: PublicSite }) {
  if (!site.programs.length) return null;
  return (
    <Section
      id="programs-heading"
      title={m.programsTitle}
      href="/programs"
      linkText={m.viewAll}
    >
      <CardGrid>
        {site.programs.map((program) => (
          <ProgramCard key={program.code} program={program} />
        ))}
      </CardGrid>
    </Section>
  );
}

function Branches({ site }: { site: PublicSite }) {
  if (!site.branches.length) return null;
  return (
    <Section
      id="branches-heading"
      title={m.branchesTitle}
      href="/branches"
      linkText={m.viewAll}
    >
      <CardGrid>
        {site.branches.map((branch) => (
          <BranchCard key={branch.code} branch={branch} />
        ))}
      </CardGrid>
    </Section>
  );
}

function Contact({ site }: { site: PublicSite }) {
  if (!site.contact) return null;
  return (
    <section
      aria-labelledby="contact-heading"
      className="w-full max-w-md rounded-lg border border-slate-200 bg-slate-50 p-4"
    >
      <h2 id="contact-heading" className="mb-2 font-semibold text-slate-950">
        {m.contactHeading}
      </h2>
      <InstituteContact contact={site.contact} />
    </section>
  );
}

function Gallery({ photos }: { photos: PublicPhoto[] }) {
  if (!photos.length) return null;
  return (
    <Section id="photos-heading" title={m.photosTitle}>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {photos.map((photo) => (
          <li key={photo.src}>
            <figure className="flex flex-col gap-1">
              <Photo photo={photo} className="aspect-[4/3] rounded-lg" />
              <figcaption aria-hidden="true" className="text-sm text-slate-700">
                {photo.description}
              </figcaption>
            </figure>
          </li>
        ))}
      </ul>
    </Section>
  );
}
