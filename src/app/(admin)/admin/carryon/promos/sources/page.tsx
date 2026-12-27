import Link from "next/link";
import {
  AddFeeForm,
  AddOpeningForm,
  AddPhotoForm,
  AddTopperForm,
  FeePublicForm,
  RemoveSourceForm,
} from "@/components/carryon/promo-source-forms";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";
import { getPromoSources } from "@/modules/promo-sources";
import {
  addFeeAction,
  addOpeningAction,
  addPhotoAction,
  addTopperAction,
  removeSourceAction,
  setFeePublicAction,
} from "./actions";

export const dynamic = "force-dynamic";

const m = messages.carryon.promos.sources;
const day = (date: string) =>
  new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));

function Section({
  id,
  title,
  intro,
  children,
}: {
  id: string;
  title: string;
  intro: string;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-4 border-t border-slate-300 pt-4"
    >
      <h2 id={id} className="text-xl font-semibold">
        {title}
      </h2>
      <p className="text-sm text-slate-700">{intro}</p>
      {children}
    </section>
  );
}

/** Photos, admissions, fee lines and toppers for promo Shorts (Phase 92). It names students: `carryon.manage` only. */
export default async function PromoSourcesPage() {
  const access = await requirePermission("carryon.manage");
  const db = getDb();
  const enabled = await isFeatureEnabled(
    db,
    access.tenantId,
    "carryon.promo_shorts",
  );
  const { photos, openings, fees, toppers, options } = await getPromoSources(
    db,
    access,
  );
  const item =
    "flex flex-col gap-2 rounded-md border border-slate-300 p-3 sm:flex-row sm:items-center sm:justify-between";
  return (
    <div className="flex max-w-4xl flex-col gap-8">
      <div>
        <Link
          href="/admin/carryon/promos"
          className="inline-flex min-h-11 items-center underline"
        >
          {m.back}
        </Link>
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="mt-1 text-slate-700">{m.intro}</p>
      </div>
      {enabled ? null : (
        <Alert variant="info">{messages.carryon.errors.promo_off}</Alert>
      )}

      <Section id="photos" title={m.photosHeading} intro={m.photosIntro}>
        {photos.length ? (
          <ul className="grid gap-4 sm:grid-cols-2 md:grid-cols-3">
            {photos.map((p) => (
              <li
                key={p.id}
                className="flex flex-col gap-2 rounded-md border border-slate-300 p-3"
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- a private file behind a short-lived link */}
                <img
                  src={p.url}
                  alt={p.description}
                  loading="lazy"
                  className="aspect-video w-full rounded object-cover"
                />
                <p>
                  {m.subjects[p.subject]}: {p.description}
                </p>
                {p.students.length ? (
                  <p className="text-sm text-slate-700">
                    {m.shows.replace("{names}", p.students.join(", "))}
                  </p>
                ) : null}
                {p.usable ? null : (
                  <p className="text-sm font-medium text-red-800">
                    {m.notUsable}
                  </p>
                )}
                <RemoveSourceForm
                  action={removeSourceAction}
                  kind="photo"
                  id={p.id}
                />
              </li>
            ))}
          </ul>
        ) : (
          <p>{m.noPhotos}</p>
        )}
        {enabled ? (
          <AddPhotoForm action={addPhotoAction} students={options.students} />
        ) : null}
      </Section>

      <Section id="openings" title={m.openingsHeading} intro={m.openingsIntro}>
        {openings.length ? (
          <ul className="flex flex-col gap-3">
            {openings.map((o) => (
              <li key={o.id} className={item}>
                <div>
                  <p>
                    {[o.program, o.batch, o.branch].filter(Boolean).join(" · ")}
                    , {m.until.replace("{date}", day(o.closesOn))}
                  </p>
                  {o.usable ? null : (
                    <p className="text-sm font-medium text-red-800">
                      {m.openingOver}
                    </p>
                  )}
                </div>
                <RemoveSourceForm
                  action={removeSourceAction}
                  kind="opening"
                  id={o.id}
                />
              </li>
            ))}
          </ul>
        ) : (
          <p>{m.noOpenings}</p>
        )}
        {enabled ? (
          options.places.length ? (
            <AddOpeningForm
              action={addOpeningAction}
              places={options.places}
              batches={options.batches}
            />
          ) : (
            <Alert variant="info">{m.noPlaces}</Alert>
          )
        ) : null}
      </Section>

      <Section id="fees" title={m.feesHeading} intro={m.feesIntro}>
        {fees.length ? (
          <ul className="flex flex-col gap-3">
            {fees.map((f) => (
              <li key={f.id} className={item}>
                <p>
                  {f.text} ({f.isPublic ? m.isPublic : m.notPublic})
                </p>
                <div className="flex gap-2">
                  {f.isPublic || enabled ? (
                    <FeePublicForm
                      action={setFeePublicAction}
                      id={f.id}
                      isPublic={f.isPublic}
                    />
                  ) : null}
                  <RemoveSourceForm
                    action={removeSourceAction}
                    kind="fee"
                    id={f.id}
                  />
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p>{m.noFees}</p>
        )}
        {enabled ? <AddFeeForm action={addFeeAction} /> : null}
      </Section>

      <Section id="toppers" title={m.toppersHeading} intro={m.toppersIntro}>
        {toppers.length ? (
          <ul className="flex flex-col gap-3">
            {toppers.map((t) => (
              <li key={t.id} className={item}>
                <div>
                  <p>
                    {t.name}: {t.achievement}
                  </p>
                  {t.usable ? null : (
                    <p className="text-sm font-medium text-red-800">
                      {m.notUsable}
                    </p>
                  )}
                </div>
                <RemoveSourceForm
                  action={removeSourceAction}
                  kind="topper"
                  id={t.id}
                />
              </li>
            ))}
          </ul>
        ) : (
          <p>{m.noToppers}</p>
        )}
        {enabled ? (
          options.students.length ? (
            <AddTopperForm
              action={addTopperAction}
              students={options.students}
            />
          ) : (
            <Alert variant="info">{m.noStudents}</Alert>
          )
        ) : null}
      </Section>
    </div>
  );
}
