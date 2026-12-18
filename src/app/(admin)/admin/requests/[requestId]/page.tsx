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
      <Link
        href="/admin/requests"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.back}
      </Link>
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">{request.subject}</h1>
        <p className="flex flex-wrap items-center gap-2">
          <span className="rounded bg-slate-100 px-2 text-sm">
            {m.kinds[request.kind]}
          </span>
          <span className="rounded bg-slate-100 px-2 text-sm">
            {m.statuses[request.status]}
          </span>
          <span className="rounded bg-slate-100 px-2 text-sm">
            {m.priorities[request.priority]}
          </span>
          {request.overdue ? (
            <span className="rounded bg-red-100 px-2 text-sm font-medium text-red-900">
              {m.overdue}
            </span>
          ) : null}
        </p>
      </div>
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

      <section className="flex flex-col gap-3 border-t border-slate-300 pt-4">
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
          <section className="flex flex-col gap-3 border-t border-slate-300 pt-4">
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
          <section className="flex flex-col gap-3 border-t border-slate-300 pt-4">
            <h2 className="text-lg font-semibold">{m.resolveHeading}</h2>
            <ResolveForm action={resolveRequestAction} requestId={request.id} />
          </section>
        </>
      ) : null}
      {manage && request.status === "resolved" ? (
        <section className="flex flex-col gap-3 border-t border-slate-300 pt-4">
          <h2 className="text-lg font-semibold">{m.close}</h2>
          <ResolveForm action={resolveRequestAction} requestId={request.id} />
        </section>
      ) : null}
    </div>
  );
}
