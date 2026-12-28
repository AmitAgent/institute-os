import { Alert } from "@/components/ui/alert";
import { PageHeader } from "@/components/ui/page-header";
import { DataTable } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { formatDay, formatPaise, formatPeriod } from "@/modules/finance";
import {
  refuseWhileBlocked,
  requirePermission,
} from "@/modules/identity-access/context";
import { mySlips } from "@/modules/salary";

export const dynamic = "force-dynamic";

const m = messages.salary.slip;

/** "My salary slips" (ADR-0109): only the signed-in person's own. */
export default async function MySalaryPage() {
  const access = await requirePermission("portal.admin.access");
  await refuseWhileBlocked();
  const slips = await mySlips(getDb(), access);
  return (
    <div className="flex max-w-3xl flex-col gap-stack">
      <PageHeader
        back={{ href: "/admin/staff/me", label: messages.staff.myProfile }}
        title={m.mine}
        description={m.mineIntro}
      />
      {slips === null ? (
        <Alert variant="info">{messages.staff.myProfileNone}</Alert>
      ) : (
        <DataTable
          caption={m.mine}
          titleColumns={1}
          headers={[m.colMonth, m.colNet, messages.salary.run.colPaidOn, ""]}
          emptyTitle={m.mineNone}
          rows={slips.map((x) => [
            <span key="m" className="font-medium">
              {formatPeriod(x.month)}
            </span>,
            <span key="n" className="num whitespace-nowrap">
              {formatPaise(x.netPaise)}
            </span>,
            formatDay(x.paidOn),
            <a
              key="d"
              href={`/admin/staff/me/salary/${x.id}`}
              className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
            >
              {m.download}
              <span className="sr-only"> {formatPeriod(x.month)}</span>
            </a>,
          ])}
        />
      )}
    </div>
  );
}
