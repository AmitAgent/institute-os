import Link from "next/link";
import { notFound } from "next/navigation";
import { FieldsForm } from "@/components/super/fields";
import { SuperHeader } from "@/components/super/super-header";
import { Table } from "@/components/ui/table";
import { messages } from "@/lib/messages";
import { formatDay } from "@/modules/finance/format";
import { listHelpers, listLinks } from "@/modules/super-admin/helpers";
import { providerToday } from "@/modules/super-admin/input";
import {
  InstituteNotFoundError,
  withInstitute,
} from "@/modules/super-admin/institutes";
import { requireProvider } from "@/modules/super-admin/session";
import { changeHelperAction } from "./actions";

const m = messages.superAdmin;
const h = m.helper;

export default async function InstituteHelperPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const provider = await requireProvider();
  const { slug } = await params;
  const name = await withInstitute(slug, async (_db, t) => t.name).catch(
    (error: unknown) => {
      if (error instanceof InstituteNotFoundError) notFound();
      throw error;
    },
  );
  const [helpers, links] = await Promise.all([listHelpers(), listLinks(slug)]);
  const current = links.find((l) => l.untilOn === null)?.helper.number;
  return (
    <>
      <SuperHeader email={provider.email} />
      <main className="flex max-w-xl flex-col gap-6">
        <Link
          href={`/super/institutes/${slug}`}
          className="inline-flex min-h-11 items-center self-start underline"
        >
          {m.branding.back.replace("{name}", name)}
        </Link>
        <h1 className="text-2xl font-semibold">
          {h.title.replace("{name}", name)}
        </h1>
        <FieldsForm
          key={current ?? "none"}
          action={changeHelperAction}
          hidden={{ slug }}
          fields={[
            {
              name: "helper",
              label: h.choose,
              type: "select",
              saved: current ? String(current) : "",
              options: [
                { value: "", label: h.noHelper },
                ...helpers
                  .filter((x) => !x.leftOn)
                  .map((x) => ({
                    value: String(x.number),
                    label: `${x.name} (#${x.number})`,
                  })),
              ],
            },
            {
              name: "from",
              label: h.from,
              hint: h.fromHint,
              type: "date",
              required: true,
              saved: providerToday(),
            },
          ]}
          submitLabel={m.save}
          pendingLabel={m.saving}
        />
        <section className="flex flex-col gap-3">
          <h2 className="text-xl font-semibold">{h.history}</h2>
          <Table
            caption={h.history}
            headers={[h.choose, h.from, h.until]}
            emptyTitle={h.noHistory}
            rows={links.map((l) => [
              `${l.helper.name} (#${l.helper.number})`,
              formatDay(l.fromOn),
              l.untilOn ? formatDay(l.untilOn) : h.now,
            ])}
          />
        </section>
      </main>
    </>
  );
}
