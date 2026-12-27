import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { gateView } from "@/modules/operations/gate";
import {
  addPersonAction,
  refuseAction,
  releaseAction,
  revokePersonAction,
} from "../../visitors/actions";

export const dynamic = "force-dynamic";

const m = messages.pickups;
const field =
  "min-h-11 rounded-control border border-line-strong px-2 bg-surface";
const button = buttonClass("secondary", "self-start");
const time = (d: Date) =>
  d.toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  });

/** One student at the gate: who may collect them, release, refuse, and the history (Phase 77). */
export default async function StudentPickupPage({
  params,
  searchParams,
}: {
  params: Promise<{ studentId: string }>;
  searchParams: Promise<{ outcome?: string }>;
}) {
  const access = await requirePermission("pickups.release");
  const { studentId } = await params;
  const { outcome } = await searchParams;
  const view = await gateView(getDb(), access, studentId);
  if (!view) notFound();
  const { student, people, guardians, history, canRelease, canManage } = view;
  const hidden = (
    <input type="hidden" name="studentId" value={student.studentId} />
  );
  return (
    <div className="flex max-w-xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/pickups", label: m.title }}
        title={
          <>
            {student.fullName}
            {student.admissionNumber ? ` (${student.admissionNumber})` : ""}
          </>
        }
      />
      <p>{student.branchName}</p>
      {outcome ? <Alert variant="info">{outcome}</Alert> : null}
      <section aria-labelledby="guardians" className="flex flex-col gap-2">
        <h2 id="guardians" className="text-lg font-semibold">
          {m.guardians}
        </h2>
        <ul className="flex flex-col gap-2">
          {guardians.map((g) => (
            <li
              key={g.guardianId}
              className="flex flex-wrap items-center gap-3"
            >
              <span>
                {g.fullName} · {g.relationship}
              </span>
              {canRelease ? (
                <form action={releaseAction}>
                  {hidden}
                  <input type="hidden" name="guardianId" value={g.guardianId} />
                  <button type="submit" className={button}>
                    {m.release.replace("{name}", g.fullName)}
                  </button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="people" className="flex flex-col gap-2">
        <h2 id="people" className="text-lg font-semibold">
          {m.people}
        </h2>
        {people.length === 0 ? <p>{m.noPeople}</p> : null}
        <ul className="flex flex-col gap-3">
          {people.map((p) => {
            const active = !p.revoked && !p.expired;
            return (
              <li key={p.id} className="flex flex-col gap-1">
                <span className={active ? "" : "text-ink-muted line-through"}>
                  {p.fullName} · {p.relationship} · {p.phone}
                  {p.addedByFamily ? ` · ${m.byFamily}` : ""}
                </span>
                <span className="text-sm">
                  {p.revoked
                    ? m.revoked
                    : p.expired
                      ? m.expired
                      : p.validUntil
                        ? m.validUntil.replace("{date}", p.validUntil)
                        : ""}
                </span>
                <div className="flex flex-wrap gap-3">
                  {canRelease && active ? (
                    <form action={releaseAction}>
                      {hidden}
                      <input type="hidden" name="personId" value={p.id} />
                      <button type="submit" className={button}>
                        {m.release.replace("{name}", p.fullName)}
                      </button>
                    </form>
                  ) : null}
                  {canManage && !p.revoked ? (
                    <form action={revokePersonAction}>
                      {hidden}
                      <input type="hidden" name="personId" value={p.id} />
                      <button type="submit" className={button}>
                        {m.revoke}
                      </button>
                    </form>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      </section>
      {canRelease ? (
        <form
          action={refuseAction}
          className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
        >
          {hidden}
          <h2 className="text-lg font-semibold">{m.refuseTitle}</h2>
          <label className="flex flex-col gap-1">
            {m.collectorName}
            <input
              name="collectorName"
              required
              maxLength={120}
              className={field}
            />
          </label>
          <label className="flex flex-col gap-1">
            {m.reason}
            <input name="reason" required maxLength={300} className={field} />
          </label>
          <button type="submit" className={button}>
            {m.refuse}
          </button>
        </form>
      ) : null}
      {canManage ? (
        <form
          action={addPersonAction}
          className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
        >
          {hidden}
          <h2 className="text-lg font-semibold">{m.addTitle}</h2>
          <label className="flex flex-col gap-1">
            {m.fullName}
            <input name="fullName" required maxLength={120} className={field} />
          </label>
          <label className="flex flex-col gap-1">
            {m.relationship}
            <input
              name="relationship"
              required
              maxLength={60}
              className={field}
            />
          </label>
          <label className="flex flex-col gap-1">
            {m.mobile}
            <input
              name="phone"
              type="tel"
              inputMode="tel"
              required
              maxLength={20}
              className={field}
            />
          </label>
          <label className="flex flex-col gap-1">
            {m.validUntilLabel}
            <input name="validUntil" type="date" className={field} />
          </label>
          <button type="submit" className={button}>
            {m.add}
          </button>
        </form>
      ) : null}
      <section aria-labelledby="history" className="flex flex-col gap-2">
        <h2 id="history" className="text-lg font-semibold">
          {m.historyTitle}
        </h2>
        {history.length === 0 ? <p>{m.historyNone}</p> : null}
        <ul className="flex flex-col gap-1">
          {history.map((h, i) => (
            <li key={i}>
              {time(h.at)} ·{" "}
              {m.outcomes[h.outcome].replace("{name}", h.collectorName)}
              {h.refusalReason ? ` (${h.refusalReason})` : ""} ·{" "}
              {m.by.replace("{name}", h.recordedBy)}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
