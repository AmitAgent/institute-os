import { RaiseRequestForm } from "@/components/family-desk/forms";
import { RequestList } from "@/components/family-desk/request-list";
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
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.parentTitle}</h1>
        <p className="text-slate-700">{m.parentIntro}</p>
      </div>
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
      <section className="flex flex-col gap-3 border-t border-slate-300 pt-4">
        <h2 className="text-lg font-semibold">{m.raiseHeading}</h2>
        <RaiseRequestForm
          action={raiseMyRequestAction}
          childOptions={children.map((c) => ({
            value: c.studentId,
            label: c.fullName,
          }))}
        />
      </section>
    </div>
  );
}
