import Link from "next/link";
import { detailFields } from "@/components/super/detail-fields";
import { FieldsForm } from "@/components/super/fields";
import { SuperHeader } from "@/components/super/super-header";
import { Alert } from "@/components/ui/alert";
import { messages } from "@/lib/messages";
import { listHelpers } from "@/modules/super-admin/helpers";
import { providerToday } from "@/modules/super-admin/input";
import { listFormPresets } from "@/modules/super-admin/new-institute";
import { requireProvider } from "@/modules/super-admin/session";
import { addInstituteAction } from "./actions";

const m = messages.superAdmin;
const a = m.add;

export default async function AddInstitutePage() {
  const provider = await requireProvider();
  const [presets, helpers] = await Promise.all([
    listFormPresets(),
    listHelpers(),
  ]);
  const [kind, ...details] = detailFields({
    kind: "customer",
    contactName: null,
    contactPhone: null,
    address: null,
    joinedOn: providerToday(),
    setupFeePaise: null,
    notes: null,
  });
  return (
    <>
      <SuperHeader email={provider.email} />
      <main className="flex max-w-xl flex-col gap-4">
        <Link
          href="/super"
          className="inline-flex min-h-11 items-center self-start underline"
        >
          {m.back}
        </Link>
        <h1 className="text-2xl font-semibold">{a.title}</h1>
        <p className="text-slate-700">{a.intro}</p>
        {presets.length ? (
          <FieldsForm
            action={addInstituteAction}
            fields={[
              { name: "name", label: a.name, maxLength: 120, required: true },
              {
                name: "slug",
                label: a.slug,
                hint: a.slugHint,
                maxLength: 55,
                required: true,
              },
              {
                name: "presetKey",
                label: a.preset,
                type: "select",
                required: true,
                options: [
                  { value: "", label: m.choose },
                  ...presets.map((p) => ({ value: p.key, label: p.name })),
                ],
              },
              {
                name: "domain",
                label: a.domain,
                hint: a.domainHint,
                maxLength: 253,
              },
              {
                name: "branchName",
                label: a.branch,
                maxLength: 80,
                required: true,
                saved: "Main branch",
              },
              {
                name: "ownerName",
                label: a.ownerName,
                maxLength: 120,
                required: true,
              },
              {
                name: "ownerEmail",
                label: a.ownerEmail,
                type: "email",
                maxLength: 254,
                required: true,
              },
              {
                name: "ownerPassword",
                label: a.ownerPassword,
                hint: a.ownerPasswordHint,
                type: "password",
                maxLength: 128,
                required: true,
              },
              kind!,
              {
                name: "freeMonths",
                label: a.freeMonths,
                hint: a.freeMonthsHint,
                type: "number",
                min: 1,
                max: 12,
                required: true,
                saved: "1",
              },
              {
                name: "helper",
                label: m.helper.choose,
                type: "select",
                options: [
                  { value: "", label: m.helper.noHelper },
                  ...helpers
                    .filter((h) => !h.leftOn)
                    .map((h) => ({
                      value: String(h.number),
                      label: `${h.name} (#${h.number})`,
                    })),
                ],
              },
              ...details,
            ]}
            submitLabel={a.submit}
            pendingLabel={a.pending}
          />
        ) : (
          <Alert variant="warning">{a.noPresets}</Alert>
        )}
      </main>
    </>
  );
}
