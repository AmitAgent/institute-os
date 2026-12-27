import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { FieldsForm } from "@/components/super/fields";
import { SuperHeader } from "@/app/super/_components/super-header";
import { Table } from "@/components/ui/table";
import { messages } from "@/lib/messages";
import { formatDay } from "@/modules/finance/format";
import { listInstitutes } from "@/modules/super-admin/institutes";
import { listInstituteJobs } from "@/modules/super-admin/new-institute";
import { requireProvider } from "@/modules/super-admin/session";
import { removeJobAction, retryJobAction } from "./institutes/new/actions";

const m = messages.superAdmin;
const a = m.add;

export default async function InstitutesPage() {
  const provider = await requireProvider();
  const [institutes, jobs] = await Promise.all([
    listInstitutes(),
    listInstituteJobs(),
  ]);
  return (
    <>
      <SuperHeader email={provider.email} />
      <main className="flex flex-col gap-4">
        <PageHeader
          title={m.institutes}
          actions={
            <Link
              href="/super/institutes/new"
              className={buttonClass("primary")}
            >
              {a.open}
            </Link>
          }
        />
        {jobs.length ? (
          <section className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold">{a.waiting}</h2>
            <p className="text-ink-muted">{a.waitingNote}</p>
            <ul className="flex flex-col gap-3">
              {jobs.map((job) => (
                <li
                  key={job.id}
                  className="flex flex-col gap-2 rounded-control border border-line p-4 bg-surface"
                >
                  <p className="font-semibold">
                    {job.name} ({job.slug}) · {a.statuses[job.status]}
                  </p>
                  {job.status === "failed" ? (
                    <>
                      <p>{job.problem}</p>
                      <p className="text-ink-muted">{a.removeNote}</p>
                      <div className="flex flex-wrap gap-4">
                        <FieldsForm
                          action={retryJobAction}
                          hidden={{ slug: job.slug }}
                          fields={[]}
                          submitLabel={a.retry}
                          pendingLabel={a.working}
                        />
                        <FieldsForm
                          action={removeJobAction}
                          hidden={{ slug: job.slug }}
                          fields={[]}
                          submitLabel={a.remove}
                          pendingLabel={a.working}
                          variant="danger"
                        />
                      </div>
                    </>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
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
                    className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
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
