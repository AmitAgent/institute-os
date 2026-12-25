import Link from "next/link";
import { SuperHeader } from "@/components/super/super-header";
import { Table } from "@/components/ui/table";
import { messages } from "@/lib/messages";
import { formatDay } from "@/modules/finance/format";
import { listInstitutes } from "@/modules/super-admin/institutes";
import { requireProvider } from "@/modules/super-admin/session";

const m = messages.superAdmin;

export default async function InstitutesPage() {
  const provider = await requireProvider();
  const institutes = await listInstitutes();
  return (
    <>
      <SuperHeader email={provider.email} />
      <main className="flex flex-col gap-4">
        <h1 className="text-2xl font-semibold">{m.institutes}</h1>
        <Table
          caption={m.institutes}
          headers={[
            m.col.name,
            m.col.domain,
            m.col.status,
            m.col.students,
            m.col.paidTill,
          ]}
          emptyTitle={m.noInstitutes}
          rows={institutes.map((i) =>
            i.reachable
              ? [
                  <Link
                    key="name"
                    href={`/super/institutes/${i.slug}`}
                    className="inline-flex min-h-11 items-center underline"
                  >
                    {i.name}
                  </Link>,
                  i.domain ?? "—",
                  m.status[i.status],
                  i.students,
                  i.maintenance.validUntil
                    ? `${formatDay(i.maintenance.validUntil)} · ${messages.maintenance.state[i.maintenance.state]}`
                    : m.neverPaid,
                ]
              : [i.slug, i.domain ?? "—", m.unreachable, "—", "—"],
          )}
        />
      </main>
    </>
  );
}
