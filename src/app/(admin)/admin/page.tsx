import Link from "next/link";
import { ExperienceHome } from "@/components/shared/placeholders";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { messageUsage } from "@/modules/notifications/deliveries";
import { getOwnStaffProfileId } from "@/modules/staff";
import { formatDay } from "@/modules/finance/format";
import { requireTenant } from "@/modules/tenancy/current";

const w = messages.whatsapp;

export default async function AdminHome() {
  const access = await requirePermission("portal.admin.access");
  const db = getDb();
  const ownProfileId = await getOwnStaffProfileId(db, access);
  // Paid WhatsApp messages this month (Phase 25B.2): owner only (`messages.usage`).
  const usage = can(access, "messages.usage")
    ? await messageUsage(db, access, (await requireTenant()).settings.timezone)
    : null;
  return (
    <div className="flex flex-col gap-6">
      <ExperienceHome title={messages.experiences.admin} role="admin" />
      {ownProfileId ? (
        <Link
          href={`/admin/staff/${ownProfileId}`}
          className="inline-flex min-h-11 items-center underline"
        >
          {messages.staff.myProfile}
        </Link>
      ) : null}
      {usage ? (
        <section
          aria-labelledby="usage-heading"
          className="flex max-w-xl flex-col gap-3 rounded-md border border-slate-300 p-4"
        >
          <h2 id="usage-heading" className="text-lg font-semibold">
            {w.usageHeading}
          </h2>
          <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-2">
            <dt>{w.usageHanded}</dt>
            <dd className="text-right font-mono">{usage.handedToProvider}</dd>
            <dt>{w.usageDelivered}</dt>
            <dd className="text-right font-mono">{usage.delivered}</dd>
            <dt>{w.usageFailed}</dt>
            <dd className="text-right font-mono">{usage.failed}</dd>
          </dl>
          <p className="text-sm text-slate-600">
            {w.usageNote.replace("{month}", formatDay(usage.month))}
          </p>
        </section>
      ) : null}
    </div>
  );
}
