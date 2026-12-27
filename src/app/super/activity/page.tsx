import { PageHeader } from "@/components/ui/page-header";
import { SuperHeader } from "@/app/super/_components/super-header";
import { Table } from "@/components/ui/table";
import { getControlDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { listProviderAudit } from "@/modules/super-admin/audit";
import { requireProvider } from "@/modules/super-admin/session";

const m = messages.superAdmin;
const when = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "medium",
  timeZone: "Asia/Kolkata",
});

export default async function ActivityPage() {
  const provider = await requireProvider();
  const rows = await listProviderAudit(getControlDb());
  return (
    <>
      <SuperHeader email={provider.email} />
      <main className="flex flex-col gap-4">
        <PageHeader title={m.activity} description={m.activityIntro} />
        <Table
          caption={m.activity}
          headers={[
            m.col.when,
            m.col.who,
            m.col.action,
            m.col.institute,
            m.col.outcome,
            m.col.details,
          ]}
          emptyTitle={m.noActivity}
          rows={rows.map((r) => [
            when.format(r.createdAt),
            r.actor,
            r.action,
            r.instituteSlug ?? "—",
            m.outcome[r.outcome],
            <span key="d" className="num text-xs break-all">
              {r.details ? JSON.stringify(r.details) : ""}
            </span>,
          ])}
        />
      </main>
    </>
  );
}
