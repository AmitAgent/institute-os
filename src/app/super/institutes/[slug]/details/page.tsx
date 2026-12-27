import { PageHeader } from "@/components/ui/page-header";
import { notFound } from "next/navigation";
import { detailFields } from "@/components/super/detail-fields";
import { FieldsForm } from "@/components/super/fields";
import { SuperHeader } from "@/app/super/_components/super-header";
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
  // Training comes right after the fee; the notes stay last.
  fields.splice(-1, 0, {
    name: "trainingDoneOn",
    label: d.trainingDoneOn,
    type: "date",
    saved: saved.trainingDoneOn ?? "",
  });
  return (
    <>
      <SuperHeader email={provider.email} />
      <main className="flex max-w-xl flex-col gap-4">
        <PageHeader
          back={{
            href: `/super/institutes/${slug}`,
            label: m.branding.back.replace("{name}", name),
          }}
          title={d.title}
          description={d.intro}
        />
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
