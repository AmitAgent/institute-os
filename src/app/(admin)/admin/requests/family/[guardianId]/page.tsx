import Link from "next/link";
import { notFound } from "next/navigation";
import { RaiseRequestForm } from "@/components/family-desk/forms";
import { RequestList } from "@/components/family-desk/request-list";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { familyHistory } from "@/modules/family-desk";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { formatDate } from "@/modules/students/format";
import { requireTenant } from "@/modules/tenancy/current";
import { raiseForFamilyAction } from "../../actions";

export const dynamic = "force-dynamic";

const m = messages.familyDesk;

/** One family's communication history (Phase 46): what they raised and what the institute sent them. */
export default async function FamilyHistoryPage({
  params,
}: {
  params: Promise<{ guardianId: string }>;
}) {
  const access = await requirePermission("guardians.read");
  const { guardianId } = await params;
  const [history, tenant] = await Promise.all([
    familyHistory(getDb(), access, guardianId),
    requireTenant(),
  ]);
  if (!history) notFound();
  const zone = tenant.settings.timezone;
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href={`/admin/guardians/${history.guardianId}`}
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {history.guardianName}
      </Link>
      <h1 className="text-2xl font-semibold">
        {m.historyTitle.replace("{name}", history.guardianName)}
      </h1>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{m.historyRequests}</h2>
        {history.requests === null ? (
          <Alert variant="info">{m.historyNoPermission}</Alert>
        ) : (
          <RequestList items={history.requests} zone={zone} />
        )}
      </section>

      {can(access, "complaints.manage") ? (
        <section className="flex flex-col gap-3 border-t border-slate-300 pt-4">
          <h2 className="text-lg font-semibold">{m.raiseForFamily}</h2>
          <RaiseRequestForm
            action={raiseForFamilyAction}
            guardianId={history.guardianId}
            childOptions={history.children.map((c) => ({
              value: c.studentId,
              label: c.name,
            }))}
            withPriority
          />
        </section>
      ) : null}

      <section className="flex flex-col gap-3 border-t border-slate-300 pt-4">
        <h2 className="text-lg font-semibold">{m.historyMessages}</h2>
        {history.deliveries === null ? (
          <Alert variant="info">{m.historyNoPermission}</Alert>
        ) : history.deliveries.length === 0 ? (
          <p>{m.historyNoMessages}</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {history.deliveries.map((d, i) => (
              <li key={i}>
                {formatDate(d.createdAt, zone)} ·{" "}
                {m.deliveryLine
                  .replace("{event}", d.event)
                  .replace("{channel}", d.channel)
                  .replace("{status}", d.status)}
                {d.errorCode ? ` (${d.errorCode})` : ""}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
