import Link from "next/link";
import { FieldsForm, type Field } from "@/components/super/fields";
import { SuperHeader } from "@/components/super/super-header";
import { PROVIDER_SUPPORT_STATUSES } from "@/lib/db/schema";
import { messages } from "@/lib/messages";
import { formatDay } from "@/modules/finance/format";
import { listHelpers } from "@/modules/super-admin/helpers";
import { providerToday } from "@/modules/super-admin/input";
import { listInstitutes } from "@/modules/super-admin/institutes";
import { requireProvider } from "@/modules/super-admin/session";
import {
  listSupport,
  listWebsiteRequests,
} from "@/modules/super-admin/support";
import {
  addSupportAction,
  answerRequestAction,
  saveSupportAction,
} from "./actions";

const m = messages.superAdmin;
const s = m.support;

export default async function SupportPage() {
  const provider = await requireProvider();
  const [requests, institutes, helpers, asked] = await Promise.all([
    listSupport(),
    listInstitutes(),
    listHelpers(),
    listWebsiteRequests(),
  ]);
  const progress = (r?: (typeof requests)[number]): Field[] => [
    {
      name: "helper",
      label: s.helper,
      type: "select",
      saved: r?.helperNumber ? String(r.helperNumber) : "",
      options: [
        { value: "", label: s.nobody },
        ...helpers
          .filter((h) => !h.leftOn || h.number === r?.helperNumber)
          .map((h) => ({
            value: String(h.number),
            label: `${h.name} (#${h.number})`,
          })),
      ],
    },
    {
      name: "technical",
      label: s.technical,
      type: "checkbox",
      saved: r?.technical ? "yes" : "",
    },
    {
      name: "status",
      label: s.status,
      type: "select",
      saved: r?.status ?? "open",
      options: PROVIDER_SUPPORT_STATUSES.map((v) => ({
        value: v,
        label: s.statuses[v],
      })),
    },
    {
      name: "minutes",
      label: s.minutes,
      type: "number",
      min: 0,
      required: true,
      saved: String(r?.minutesSpent ?? 0),
    },
    {
      name: "km",
      label: s.km,
      type: "number",
      min: 0,
      required: true,
      saved: String(r?.travelKm ?? 0),
    },
  ];
  return (
    <>
      <SuperHeader email={provider.email} />
      <main className="flex flex-col gap-6">
        <div>
          <h1 className="text-2xl font-semibold">{s.title}</h1>
          <p className="text-slate-700">{s.intro}</p>
        </div>
        {requests.length ? (
          <ul className="flex flex-col gap-4">
            {requests.map((r) => (
              <li
                key={r.id}
                className="flex flex-col gap-2 rounded-lg border border-slate-300 p-4"
              >
                <p className="font-semibold">
                  {r.instituteSlug} · {formatDay(r.openedOn)} ·{" "}
                  {s.statuses[r.status]}
                  {r.technical ? ` · ${s.technicalShort}` : ""}
                </p>
                <p className="break-words whitespace-pre-line">{r.problem}</p>
                <p className="text-sm text-slate-700">
                  {r.helperName ?? s.nobody} · {r.minutesSpent} min ·{" "}
                  {r.travelKm} km
                </p>
                <details>
                  <summary className="min-h-11 cursor-pointer py-2 underline">
                    {s.update}
                  </summary>
                  <div className="max-w-xl">
                    <FieldsForm
                      action={saveSupportAction}
                      hidden={{ id: r.id }}
                      fields={progress(r)}
                      submitLabel={m.save}
                      pendingLabel={m.saving}
                    />
                  </div>
                </details>
              </li>
            ))}
          </ul>
        ) : (
          <p>{s.noRequests}</p>
        )}
        <section className="flex flex-col gap-3">
          <h2 className="text-xl font-semibold">{s.requests}</h2>
          <p className="text-slate-700">{s.requestsIntro}</p>
          {asked.length ? (
            <ul className="flex flex-col gap-4">
              {asked.map((r) => (
                <li
                  key={r.id}
                  className="flex max-w-3xl flex-col gap-2 rounded-lg border border-slate-300 p-4"
                >
                  <p className="font-semibold">
                    {r.institute} ·{" "}
                    {formatDay(r.createdAt.toISOString().slice(0, 10))} ·{" "}
                    {s.requestStatus[r.status]}
                  </p>
                  <h3 className="font-semibold break-words">{r.subject}</h3>
                  <p className="break-words whitespace-pre-line">{r.body}</p>
                  <Link
                    href={`/super/institutes/${r.institute}`}
                    className="inline-flex min-h-11 items-center self-start underline"
                  >
                    {s.openInstitute}
                  </Link>
                  <FieldsForm
                    action={answerRequestAction}
                    hidden={{ slug: r.institute, id: r.id }}
                    fields={[
                      {
                        name: "response",
                        label: s.answer,
                        hint: s.answerHint,
                        type: "textarea",
                        maxLength: 2000,
                        required: true,
                      },
                    ]}
                    submitLabel={s.sendAnswer}
                    pendingLabel={s.sending}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p>{s.noWebsiteRequests}</p>
          )}
        </section>
        <section className="flex max-w-xl flex-col gap-3 rounded-lg border border-slate-300 p-4">
          <h2 className="text-xl font-semibold">{s.add}</h2>
          <FieldsForm
            action={addSupportAction}
            fields={[
              {
                name: "slug",
                label: s.institute,
                type: "select",
                required: true,
                options: [
                  { value: "", label: m.choose },
                  ...institutes.map((i) => ({
                    value: i.slug,
                    label: i.reachable ? i.name : i.slug,
                  })),
                ],
              },
              {
                name: "openedOn",
                label: s.openedOn,
                type: "date",
                required: true,
                saved: providerToday(),
              },
              {
                name: "problem",
                label: s.problem,
                type: "textarea",
                maxLength: 1000,
                required: true,
              },
              ...progress(),
            ]}
            submitLabel={s.add}
            pendingLabel={m.saving}
          />
        </section>
      </main>
    </>
  );
}
