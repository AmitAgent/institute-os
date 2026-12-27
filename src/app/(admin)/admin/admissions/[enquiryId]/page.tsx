import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { notFound } from "next/navigation";
import { EnquiryStatusBadge } from "@/components/admissions/status-badge";
import { StepForm } from "@/components/admissions/step-form";
import { EnquiryStatusForm } from "@/components/admissions/status-form";
import { ActivityForm, FollowupForm } from "@/components/family-desk/forms";
import { Alert } from "@/components/ui/alert";
import { ENQUIRY_STATUSES } from "@/lib/db/schema/admissions";
import { getDb } from "@/lib/db";
import { prefillDate, type SearchParams } from "@/lib/prefill";
import { messages } from "@/lib/messages";
import { EnquiryNotFoundError } from "@/modules/admissions/errors";
import { STATUS_LABELS, formatReceived } from "@/modules/admissions/format";
import { findApplicationForEnquiry } from "@/modules/admissions/applications";
import { getEnquiry } from "@/modules/admissions/staff";
import { getEnquiryFollowup } from "@/modules/family-desk";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { requireTenant } from "@/modules/tenancy/current";
import { setEnquiryStatusAction } from "../actions";
import { convertEnquiryAction } from "../applications/actions";
import { logActivityAction, setFollowupAction } from "../followup-actions";

const m = messages.admissions;
const a = messages.applications;
const d = messages.familyDesk;

/** A phone number reduced to what a `tel:` link accepts. */
const telHref = (phone: string) => `tel:${phone.replace(/[^0-9+]/g, "")}`;

export default async function EnquiryDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ enquiryId: string }>;
  searchParams: SearchParams;
}) {
  const followupOn = prefillDate(await searchParams, "followup");
  const access = await requirePermission("admissions.read");
  const tenant = await requireTenant();
  const { enquiryId } = await params;
  let enquiry;
  try {
    enquiry = await getEnquiry(getDb(), access, enquiryId);
  } catch (error) {
    // Missing, another institute's, or outside this person's branches: all the same answer.
    if (error instanceof EnquiryNotFoundError) notFound();
    throw error;
  }
  const canManage = can(access, "admissions.manage");
  const [application, followup] = await Promise.all([
    findApplicationForEnquiry(getDb(), access, enquiry.id),
    getEnquiryFollowup(getDb(), access, enquiry.id),
  ]);
  const zone = tenant.settings.timezone;

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/admissions", label: m.back }}
        title={enquiry.childName}
        badge={<EnquiryStatusBadge status={enquiry.status} />}
      />

      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[14rem_1fr]">
        <dt className="font-medium">{m.colGuardian}</dt>
        <dd>{enquiry.guardianName}</dd>
        <dt className="font-medium">{m.detailPhone}</dt>
        <dd>
          <a
            href={telHref(enquiry.phone)}
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
          >
            {enquiry.phone}
          </a>
        </dd>
        <dt className="font-medium">{m.detailProgram}</dt>
        <dd>{enquiry.programName ?? m.noInterest}</dd>
        <dt className="font-medium">{m.detailBranch}</dt>
        <dd>{enquiry.branchName ?? m.noInterest}</dd>
        <dt className="font-medium">{m.detailMessage}</dt>
        <dd className="whitespace-pre-line">
          {enquiry.message ?? m.detailNoMessage}
        </dd>
        <dt className="font-medium">{m.detailReceived}</dt>
        <dd>{formatReceived(enquiry.createdAt, tenant.settings.timezone)}</dd>
        <dt className="font-medium">{m.detailSource}</dt>
        <dd>{m.sourcePublicForm}</dd>
        <dt className="font-medium">{m.detailConsent}</dt>
        <dd className="text-sm text-ink">{enquiry.consentNoticeText}</dd>
      </dl>

      <section
        aria-labelledby="status-heading"
        className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
      >
        <h2 id="status-heading" className="text-lg font-semibold">
          {m.statusHeading}
        </h2>
        {canManage ? (
          <EnquiryStatusForm
            action={setEnquiryStatusAction}
            enquiryId={enquiry.id}
            status={enquiry.status}
            options={ENQUIRY_STATUSES.map((value) => ({
              value,
              label: STATUS_LABELS[value],
            }))}
          />
        ) : (
          <Alert variant="info">{m.statusReadOnly}</Alert>
        )}
      </section>

      <section
        aria-labelledby="followup-heading"
        className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
      >
        <h2 id="followup-heading" className="text-lg font-semibold">
          {d.followupHeading}
        </h2>
        <p className="text-ink-muted">{d.followupIntro}</p>
        <p className="flex flex-wrap items-center gap-2">
          <span>
            {d.owner}: {followup.assignedName ?? d.noOwner}
          </span>
          {followup.dueOn ? (
            <span>
              · {d.dueOn}: {followup.dueOn}
            </span>
          ) : null}
          {followup.overdue ? (
            <span className="rounded-badge bg-danger-soft px-2 text-sm font-medium text-danger">
              {d.overdue}
            </span>
          ) : null}
        </p>
        {canManage ? (
          <>
            <FollowupForm
              action={setFollowupAction}
              enquiryId={enquiry.id}
              assignable={followup.assignable.map((p) => ({
                value: p.membershipId,
                label: p.name,
              }))}
              assignedMembershipId={followup.assignedMembershipId}
              dueOn={followupOn || followup.dueOn}
            />
            <h3 className="font-semibold">{d.logHeading}</h3>
            <ActivityForm action={logActivityAction} enquiryId={enquiry.id} />
          </>
        ) : null}
        <h3 className="font-semibold">{d.historyHeading}</h3>
        {followup.activities.length === 0 ? (
          <p>{d.noHistory}</p>
        ) : (
          <ol className="flex flex-col gap-2">
            {followup.activities.map((item) => (
              <li
                key={item.id}
                className="rounded-control border border-line p-3 text-sm bg-surface"
              >
                <p className="font-medium">
                  {d.activityKinds[item.kind]}
                  {item.outcome ? ` · ${d.outcomes[item.outcome]}` : ""} ·{" "}
                  {item.byName} · {formatReceived(item.createdAt, zone)}
                  {item.nextFollowUpOn
                    ? ` · ${d.nextOn.replace("{date}", item.nextFollowUpOn)}`
                    : ""}
                </p>
                {item.note ? (
                  <p className="whitespace-pre-line">{item.note}</p>
                ) : null}
              </li>
            ))}
          </ol>
        )}
      </section>

      <section
        aria-labelledby="application-heading"
        className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
      >
        <h2 id="application-heading" className="text-lg font-semibold">
          {a.startApplicationHeading}
        </h2>
        {application ? (
          <Link
            href={`/admin/admissions/applications/${application.id}`}
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
          >
            {a.openApplication}
          </Link>
        ) : canManage && enquiry.status !== "spam" ? (
          <StepForm
            action={convertEnquiryAction}
            hidden={{ enquiryId: enquiry.id }}
            submitLabel={a.startApplication}
            pendingLabel={a.startingApplication}
            hint={a.startApplicationHint}
          />
        ) : (
          <Alert variant="info">{m.statusReadOnly}</Alert>
        )}
      </section>
    </div>
  );
}
