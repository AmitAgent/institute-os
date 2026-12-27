import { Card } from "@/components/ui/card";
import { REQUEST_TONES } from "@/components/family-desk/request-list";
import { Badge } from "@/components/ui/badge";
import { notFound } from "next/navigation";
import { Conversation } from "@/components/family-desk/conversation";
import { ReplyForm } from "@/components/family-desk/forms";
import { PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { getMyRequest } from "@/modules/parent-portal";
import { requirePermission } from "@/modules/identity-access/context";
import { requireTenant } from "@/modules/tenancy/current";
import { replyToMyRequestAction } from "../actions";

export const dynamic = "force-dynamic";

const m = messages.familyDesk;

/** One of this parent's requests and its replies. Internal staff notes are never read for a parent. */
export default async function ParentRequestPage({
  params,
}: {
  params: Promise<{ requestId: string }>;
}) {
  const access = await requirePermission("portal.parent.access");
  const { requestId } = await params;
  const [request, tenant] = await Promise.all([
    getMyRequest(getDb(), access, requestId),
    requireTenant(),
  ]);
  if (!request) notFound();
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        title={request.subject}
        back={{ href: "/parent/requests", label: m.parentBack }}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Badge>{m.kinds[request.kind]}</Badge>
            <Badge tone={REQUEST_TONES[request.status]}>
              {m.statuses[request.status]}
            </Badge>
            {request.studentName ? <span>{request.studentName}</span> : null}
          </span>
        }
      />
      <Conversation
        body={request.body}
        raisedAt={request.createdAt}
        items={request.messages}
        zone={tenant.settings.timezone}
      />
      {request.resolution ? (
        <section className="flex flex-col gap-1 rounded-card border border-success-line bg-success-soft p-card">
          <h2 className="font-semibold">{m.resolutionLabel}</h2>
          <p className="whitespace-pre-line">{request.resolution}</p>
        </section>
      ) : null}
      {request.status !== "closed" ? (
        <Card>
          <ReplyForm
            action={replyToMyRequestAction}
            requestId={request.id}
            hint={request.status === "resolved" ? m.parentReplyHint : undefined}
          />
        </Card>
      ) : null}
    </div>
  );
}
