import Link from "next/link";
import { notFound } from "next/navigation";
import { detailFields } from "@/components/super/detail-fields";
import { FieldsForm } from "@/components/super/fields";
import { SuperHeader } from "@/components/super/super-header";
import { messages } from "@/lib/messages";
import { getInstituteDetails } from "@/modules/super-admin/details";
import {
  InstituteNotFoundError,
  withInstitute,
} from "@/modules/super-admin/institutes";
import { requireProvider } from "@/modules/super-admin/session";
import { saveDetailsAction } from "./actions";

const m = messages.superAdmin;
const d = m.details;

export default async function DetailsPage({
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
  const saved = await getInstituteDetails(slug);
  const fields = detailFields(saved);
  // The payment and training come right after the fee; the notes stay last.
  fields.splice(
    -1,
    0,
    {
      name: "setupPaidOn",
      label: d.setupPaidOn,
      type: "date",
      saved: saved.setupPaidOn ?? "",
    },
    {
      name: "setupReference",
      label: d.setupReference,
      maxLength: 100,
      saved: saved.setupReference ?? "",
    },
    {
      name: "trainingDoneOn",
      label: d.trainingDoneOn,
      type: "date",
      saved: saved.trainingDoneOn ?? "",
    },
  );
  return (
    <>
      <SuperHeader email={provider.email} />
      <main className="flex max-w-xl flex-col gap-4">
        <Link
          href={`/super/institutes/${slug}`}
          className="inline-flex min-h-11 items-center self-start underline"
        >
          {m.branding.back.replace("{name}", name)}
        </Link>
        <h1 className="text-2xl font-semibold">{d.title}</h1>
        <p className="text-slate-700">{d.intro}</p>
        <FieldsForm
          action={saveDetailsAction}
          hidden={{ slug }}
          fields={fields}
          submitLabel={m.save}
          pendingLabel={m.saving}
        />
      </main>
    </>
  );
}
