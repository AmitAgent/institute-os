import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Conversation } from "@/components/family-desk/conversation";
import {
  ManageRequestForm,
  ReplyForm,
  ResolveForm,
} from "@/components/family-desk/forms";
import { getDb } from "@/lib/db";
import { prefillText, type SearchParams } from "@/lib/prefill";
import { messages } from "@/lib/messages";
import { getFamilyRequest } from "@/modules/family-desk";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { formatDate } from "@/modules/students/format";
import { requireTenant } from "@/modules/tenancy/current";
import {
  resolveRequestAction,
  staffReplyAction,
  updateRequestAction,
} from "../actions";

export const dynamic = "force-dynamic";

const m = messages.familyDesk;

/** One family request with its whole history (Phase 46). */
export default async function FamilyRequestPage({
  params,
  searchParams,
}: {
  params: Promise<{ requestId: string }>;
  searchParams: SearchParams;
}) {
  const draft = prefillText(await searchParams, "reply", 3000);
  const access = await requirePermission("complaints.read");
  const { requestId } = await params;
  const [request, tenant] = await Promise.all([
    getFamilyRequest(getDb(), access, requestId),
    requireTenant(),
  ]);
  if (!request) notFound();
  const zone = tenant.settings.timezone;
  const manage = can(access, "complaints.manage");
  const live = request.status === "open" || request.status === "in_progress";
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/requests", label: m.back }}
        title={request.subject}
        description={
          <p className="flex flex-wrap items-center gap-2">
            <span className="inline-block rounded-badge border border-line-strong bg-sunken px-2 py-0.5 text-xs font-medium text-ink">
              {m.kinds[request.kind]}
            </span>
            <span className="inline-block rounded-badge border border-line-strong bg-sunken px-2 py-0.5 text-xs font-medium text-ink">
              {m.statuses[request.status]}
            </span>
            <span className="inline-block rounded-badge border border-line-strong bg-sunken px-2 py-0.5 text-xs font-medium text-ink">
              {m.priorities[request.priority]}
            </span>
            {request.overdue ? (
              <span className="rounded-badge bg-danger-soft px-2 text-sm font-medium text-danger">
                {m.overdue}
              </span>
            ) : null}
          </p>
        }
      />
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[12rem_1fr]">
        <dt className="font-medium">{m.family}</dt>
        <dd>
          {request.guardianName} ·{" "}
          <Link
            href={`/admin/requests/family/${request.guardianId}`}
            className="underline"
          >
            {m.familyHistory}
          </Link>
        </dd>
        <dt className="font-medium">{m.child}</dt>
        <dd>{request.studentName ?? m.noChild}</dd>
        <dt className="font-medium">{m.category}</dt>
        <dd>{m.categories[request.category]}</dd>
        <dt className="font-medium">{m.assignee}</dt>
        <dd>{request.assignedName ?? m.unassigned}</dd>
        <dt className="font-medium">{m.dueOn}</dt>
        <dd>{formatDate(request.dueAt, zone)}</dd>
        <dt className="font-medium">{m.kind}</dt>
        <dd>{request.fromPortal ? m.raisedInPortal : m.raisedByStaff}</dd>
        {request.resolution ? (
          <>
            <dt className="font-medium">{m.resolutionLabel}</dt>
            <dd className="whitespace-pre-line">{request.resolution}</dd>
          </>
        ) : null}
      </dl>

      <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card">
        <h2 className="text-lg font-semibold">{m.conversation}</h2>
        <Conversation
          body={request.body}
          raisedAt={request.createdAt}
          items={request.messages}
          zone={zone}
        />
        {manage && request.status !== "closed" ? (
          <ReplyForm
            action={staffReplyAction}
            requestId={request.id}
            allowInternal
            draft={draft}
          />
        ) : null}
      </section>

      {manage && live ? (
        <>
          <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card">
            <h2 className="text-lg font-semibold">{m.manageHeading}</h2>
            <ManageRequestForm
              action={updateRequestAction}
              requestId={request.id}
              assignable={request.assignable.map((a) => ({
                value: a.membershipId,
                label: a.name,
              }))}
              assignedMembershipId={request.assignedMembershipId}
              priority={request.priority}
              status={request.status}
            />
          </section>
          <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card">
            <h2 className="text-lg font-semibold">{m.resolveHeading}</h2>
            <ResolveForm action={resolveRequestAction} requestId={request.id} />
          </section>
        </>
      ) : null}
      {manage && request.status === "resolved" ? (
        <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card">
          <h2 className="text-lg font-semibold">{m.close}</h2>
          <ResolveForm action={resolveRequestAction} requestId={request.id} />
        </section>
      ) : null}
    </div>
  );
}
