import Link from "next/link";
import { FieldsForm } from "@/components/super/fields";
import { helperFields } from "@/components/super/helper-fields";
import { SuperHeader } from "@/components/super/super-header";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { messages } from "@/lib/messages";
import { formatDay } from "@/modules/finance/format";
import { formatPaise } from "@/modules/finance/money";
import { allDues, listHelpers, listLinks } from "@/modules/super-admin/helpers";
import { requireProvider } from "@/modules/super-admin/session";
import { addHelperAction } from "./actions";

const m = messages.superAdmin;
const h = m.helpers;

export default async function HelpersPage() {
  const provider = await requireProvider();
  const [helpers, links, { dues, unreachable }] = await Promise.all([
    listHelpers(),
    listLinks(),
    allDues(),
  ]);
  return (
    <>
      <SuperHeader email={provider.email} />
      <main className="flex flex-col gap-6">
        <h1 className="text-2xl font-semibold">{h.title}</h1>
        {unreachable.length ? (
          <Alert variant="warning">
            {h.unreachable.replace("{names}", unreachable.join(", "))}
          </Alert>
        ) : null}
        <Table
          caption={h.title}
          headers={[
            h.id,
            h.name,
            h.phone,
            h.language,
            h.status,
            h.institutes,
            h.totalDue,
          ]}
          emptyTitle={h.noHelpers}
          rows={helpers.map((x) => [
            `#${x.number}`,
            <Link
              key="name"
              href={`/super/helpers/${x.number}`}
              className="inline-flex min-h-11 items-center underline"
            >
              {x.name}
            </Link>,
            `+${x.phone}`,
            x.language,
            x.leftOn ? h.left.replace("{day}", formatDay(x.leftOn)) : h.active,
            links.filter((l) => l.helper.id === x.id && l.untilOn === null)
              .length,
            formatPaise(
              dues
                .filter((d) => d.helperId === x.id)
                .reduce((sum, d) => sum + d.amountPaise, 0),
            ),
          ])}
        />
        <section className="flex max-w-xl flex-col gap-3 rounded-lg border border-slate-300 p-4">
          <h2 className="text-xl font-semibold">{h.add}</h2>
          <FieldsForm
            action={addHelperAction}
            fields={helperFields()}
            submitLabel={h.add}
            pendingLabel={m.saving}
          />
        </section>
      </main>
    </>
  );
}
