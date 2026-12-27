import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import {
  InstituteContactForm,
  PublicSiteForm,
} from "@/components/public/admin-forms";
import { AnnouncementForm, DeskButton } from "@/components/family-desk/forms";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { hasAllBranches } from "@/modules/identity-access/policy";
import {
  MAX_ABOUT,
  MAX_INTRO,
  getInstituteContact,
  getPublicOverview,
  getPublicSiteSettings,
  listAnnouncements,
} from "@/modules/public-site";
import {
  announcementStatusAction,
  saveAnnouncementAction,
  updateInstituteContactAction,
  updatePublicSiteAction,
} from "./actions";

const m = messages.publicSite;

export default async function PublicSitePage() {
  const access = await requirePermission("public_site.manage");
  // Publishing is an institute-wide decision: a branch-limited person cannot reach the screen's content.
  if (!hasAllBranches(access)) {
    return <Alert variant="info">{m.needsPermission}</Alert>;
  }
  const db = getDb();
  const [settings, contact, overview, announcements] = await Promise.all([
    getPublicSiteSettings(db, access),
    getInstituteContact(db, access),
    getPublicOverview(db, access),
    listAnnouncements(db, access),
  ]);
  const d = messages.familyDesk;

  const yesNo = (value: boolean) => (value ? m.yes : m.no);
  const listing = (listed: boolean, archived: boolean) =>
    archived ? messages.organisation.archived : listed ? m.listed : m.notListed;

  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <PageHeader
        title={m.title}
        description={m.intro}
        actions={
          <Link href="/" className={buttonClass("secondary")}>
            {m.viewSite}
          </Link>
        }
      />

      <section aria-labelledby="text-heading" className="flex flex-col gap-3">
        <h2 id="text-heading" className="text-lg font-semibold">
          {m.textHeading}
        </h2>
        <PublicSiteForm
          action={updatePublicSiteAction}
          intro={settings.intro}
          about={settings.about}
          contactApproved={settings.contactApproved}
          maxIntro={MAX_INTRO}
          maxAbout={MAX_ABOUT}
        />
      </section>

      <section
        aria-labelledby="contact-heading"
        className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
      >
        <h2 id="contact-heading" className="text-lg font-semibold">
          {m.instituteContactHeading}
        </h2>
        <p className="text-sm text-ink-muted">{m.instituteContactIntro}</p>
        <InstituteContactForm
          action={updateInstituteContactAction}
          contact={contact}
        />
      </section>

      <section
        aria-labelledby="listing-heading"
        className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
      >
        <h2 id="listing-heading" className="text-lg font-semibold">
          {m.listingHeading}
        </h2>
        <p className="text-sm text-ink-muted">{m.listingIntro}</p>
        <h3 className="text-base font-semibold">{m.programsHeading}</h3>
        <Table
          caption={m.programsHeading}
          headers={[m.colName, m.colPublic, ""]}
          emptyTitle={messages.organisation.noPrograms}
          rows={overview.programs.map((program) => [
            <span key="n" className="font-medium">
              {program.name}
            </span>,
            listing(program.listed, program.archived),
            <Link
              key="o"
              href={`/admin/programs/${program.id}`}
              className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
            >
              {m.open}
            </Link>,
          ])}
        />
        <h3 className="mt-2 text-base font-semibold">{m.branchesHeading}</h3>
        <Table
          caption={m.branchesHeading}
          headers={[m.colName, m.colPublic, m.colContact, ""]}
          emptyTitle={messages.organisation.noBranches}
          rows={overview.branches.map((branch) => [
            <span key="n" className="font-medium">
              {branch.name}
            </span>,
            listing(branch.listed, branch.archived),
            yesNo(branch.contactApproved),
            <Link
              key="o"
              href={`/admin/branches/${branch.id}`}
              className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
            >
              {m.open}
            </Link>,
          ])}
        />
      </section>

      <section
        aria-labelledby="announcements-heading"
        className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
      >
        <h2 id="announcements-heading" className="text-lg font-semibold">
          {d.announcementsHeading}
        </h2>
        <p className="text-ink-muted">{d.announcementsIntro}</p>
        <ul className="flex flex-col gap-3">
          {announcements.map((a) => (
            <li
              key={a.id}
              className="flex flex-col gap-2 rounded-control border border-line p-3 bg-surface"
            >
              <p className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{a.title}</span>
                <span className="inline-block rounded-badge border border-line-strong bg-sunken px-2 py-0.5 text-xs font-medium text-ink">
                  {d.announcementStatuses[a.status]}
                </span>
                {a.expiresOn ? (
                  <span className="text-sm text-ink-muted">
                    {d.announcementExpires}: {a.expiresOn}
                  </span>
                ) : null}
              </p>
              <p className="whitespace-pre-line text-sm">{a.body}</p>
              <div className="flex flex-wrap gap-3">
                {a.status === "draft" ? (
                  <DeskButton
                    action={announcementStatusAction}
                    hidden={{ announcementId: a.id, action: "publish" }}
                    label={d.publish}
                    variant="primary"
                  />
                ) : null}
                {a.status !== "archived" ? (
                  <DeskButton
                    action={announcementStatusAction}
                    hidden={{ announcementId: a.id, action: "archive" }}
                    label={d.archive}
                    variant="danger"
                  />
                ) : null}
              </div>
            </li>
          ))}
        </ul>
        <AnnouncementForm action={saveAnnouncementAction} />
      </section>
    </div>
  );
}
