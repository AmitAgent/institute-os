import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import { listRubrics } from "@/modules/growth-profile";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";
import { loadRubricsAction, updateDimensionAction } from "./actions";

export const dynamic = "force-dynamic";

const m = messages.growthProfile;
const field =
  "min-h-11 rounded-control border border-line-strong px-2 bg-surface";

/** The institute's stage rubrics (Phase 70, ADR-0075): read by every teacher who writes profiles, worded by managers. */
export default async function GrowthPage({
  searchParams,
}: {
  searchParams: Promise<{ loaded?: string; saved?: string }>;
}) {
  const access = await requirePermission("growth.record");
  const db = getDb();
  const { loaded, saved } = await searchParams;
  if (!(await isFeatureEnabled(db, access.tenantId, "students.growth")))
    return <Alert variant="info">{m.off}</Alert>;
  const rubrics = await listRubrics(db, access);
  const manage = can(access, "growth.manage");
  const [addedRubrics, addedDimensions] = (loaded ?? "").split("-");
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader title={m.title} description={m.intro} />
      {loaded ? (
        <Alert variant="success">
          {fill(m.loaded, {
            rubrics: addedRubrics ?? "0",
            dimensions: addedDimensions ?? "0",
          })}
        </Alert>
      ) : null}
      {saved ? (
        <Alert variant={saved === "saved" ? "success" : "error"}>
          {saved === "saved" ? m.saved : m.failed.replace("{error}", saved)}
        </Alert>
      ) : null}
      <section aria-labelledby="rubrics" className="flex flex-col gap-4">
        <h2 id="rubrics" className="text-lg font-semibold">
          {m.rubrics}
        </h2>
        <p className="text-ink-muted">{m.rubricsIntro}</p>
        {manage ? (
          <form action={loadRubricsAction}>
            <button type="submit" className={buttonClass("secondary")}>
              {m.load}
            </button>
          </form>
        ) : null}
        {rubrics.length === 0 ? <p>{m.noRubrics}</p> : null}
        {rubrics.map((r) => (
          <article
            key={r.id}
            className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
          >
            <h3 className="text-lg font-semibold">
              {r.name} · {r.appliesTo}
            </h3>
            <p className="text-sm text-ink-muted">
              {r.levels.length
                ? m.levels.replace("{levels}", r.levels.join(", "))
                : m.noLevels}
            </p>
            <dl className="flex flex-col gap-3">
              {r.dimensions.map((d) =>
                manage ? (
                  <form
                    key={d.id}
                    action={updateDimensionAction}
                    className="flex flex-col gap-2 border-t border-line pt-4"
                  >
                    <input type="hidden" name="dimensionId" value={d.id} />
                    <label className="flex flex-col gap-1 text-sm">
                      {m.name}
                      <input
                        name="name"
                        defaultValue={d.name}
                        maxLength={60}
                        className={field}
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-sm">
                      {m.meaning}
                      <textarea
                        name="meaning"
                        defaultValue={d.meaning}
                        maxLength={400}
                        rows={2}
                        className="rounded-control border border-line-strong p-2 bg-surface"
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-sm">
                      {m.evidenceHint}
                      <textarea
                        name="evidenceHint"
                        defaultValue={d.evidenceHint}
                        maxLength={300}
                        rows={2}
                        className="rounded-control border border-line-strong p-2 bg-surface"
                      />
                    </label>
                    <button
                      type="submit"
                      className={buttonClass("secondary", "self-start")}
                    >
                      {m.saveDimension}
                    </button>
                  </form>
                ) : (
                  <div key={d.id} className="border-t border-line pt-3">
                    <dt className="font-medium">{d.name}</dt>
                    <dd className="text-sm">
                      {m.meaning}: {d.meaning}
                    </dd>
                    <dd className="text-sm text-ink-muted">
                      {m.evidenceHint}: {d.evidenceHint}
                    </dd>
                  </div>
                ),
              )}
            </dl>
          </article>
        ))}
      </section>
    </div>
  );
}
