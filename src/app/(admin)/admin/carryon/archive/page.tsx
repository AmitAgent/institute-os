import Link from "next/link";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { formatWhen, getArchive } from "@/modules/ai-carryon";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import { requireTenant } from "@/modules/tenancy/current";

export const dynamic = "force-dynamic";

const m = messages.carryon.archive;

/** What the retired parts of CarryON left behind (ADR-0101): read and save only. */
export default async function CarryonArchivePage() {
  const access = await requirePermission("carryon.read");
  const timeZone = (await requireTenant()).settings.timezone;
  const { tables, files } = await getArchive(getDb(), access);
  return (
    <div className="flex max-w-4xl flex-col gap-8">
      <div>
        <Link
          href="/admin/carryon"
          className="inline-flex min-h-11 items-center underline"
        >
          {m.back}
        </Link>
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="mt-1 text-slate-700">{m.intro}</p>
        {can(access, "carryon.manage") && hasAllBranches(access) ? (
          // eslint-disable-next-line @next/next/no-html-link-for-pages -- a file to save, not a page
          <a
            href="/api/carryon/archive/export"
            className="inline-flex min-h-11 items-center underline"
          >
            {m.exportLink}
          </a>
        ) : null}
      </div>
      <section aria-labelledby="kept" className="flex flex-col gap-3">
        <h2 id="kept" className="text-xl font-semibold">
          {m.tablesHeading}
        </h2>
        <Table
          caption={m.tablesHeading}
          headers={[m.colPart, m.colRows]}
          emptyTitle=""
          rows={tables.map((t) => [m.tables[t.name] ?? t.name, String(t.rows)])}
        />
      </section>
      <section aria-labelledby="files" className="flex flex-col gap-3">
        <h2 id="files" className="text-xl font-semibold">
          {m.filesHeading}
        </h2>
        <Table
          caption={m.filesHeading}
          headers={[m.colFile, m.colWhen, ""]}
          emptyTitle={m.noFiles}
          rows={files.map((f) => [
            m.kinds[f.kind],
            formatWhen(f.createdAt, timeZone),
            <a
              key={f.id}
              href={`/api/carryon/archive/files/${f.kind}/${f.id}`}
              className="inline-flex min-h-11 items-center underline"
            >
              {m.open}
            </a>,
          ])}
        />
      </section>
    </div>
  );
}
