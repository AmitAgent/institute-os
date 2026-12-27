import { Card } from "@/components/ui/card";
import { RaiseRequestForm } from "@/components/family-desk/forms";
import { RequestList } from "@/components/family-desk/request-list";
import { PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { listMyRequests } from "@/modules/parent-portal";
import { requirePermission } from "@/modules/identity-access/context";
import { listMyChildren } from "@/modules/parent-portal";
import { requireTenant } from "@/modules/tenancy/current";
import { raiseMyRequestAction } from "./actions";

export const dynamic = "force-dynamic";

const m = messages.familyDesk;

/** A parent's complaints, queries and meeting requests (Phase 46). Only their own, worked out on the server. */
export default async function ParentRequestsPage() {
  const access = await requirePermission("portal.parent.access");
  const db = getDb();
  const [items, children, tenant] = await Promise.all([
    listMyRequests(db, access),
    listMyChildren(db, access),
    requireTenant(),
  ]);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader title={m.parentTitle} description={m.parentIntro} />
      {items.length === 0 ? (
        <p>{m.parentNone}</p>
      ) : (
        <RequestList
          items={items}
          zone={tenant.settings.timezone}
          base="/parent/requests"
          forFamily
        />
      )}
      <Card title={m.raiseHeading}>
        <RaiseRequestForm
          action={raiseMyRequestAction}
          childOptions={children.map((c) => ({
            value: c.studentId,
            label: c.fullName,
          }))}
        />
      </Card>
    </div>
  );
}
