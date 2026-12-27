import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { VISIT_PURPOSES } from "@/lib/db/schema/gate";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { getVisitorRetention, listVisitors } from "@/modules/operations/gate";
import { branchChoices } from "@/modules/operations/inventory";
import {
  recordVisitorAction,
  retentionAction,
  visitorLeftAction,
} from "./actions";

export const dynamic = "force-dynamic";

const m = messages.visitors;
const field =
  "min-h-11 rounded-control border border-line-strong px-2 bg-surface";
const button = buttonClass("secondary", "self-start");
const time = (d: Date) =>
  d.toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  });

/** The visitor log of the person's branches (Phase 77, ADR-0082). */
export default async function VisitorsPage({
  searchParams,
}: {
  searchParams: Promise<{ outcome?: string }>;
}) {
  const access = await requirePermission("visitors.record");
  const db = getDb();
  const { outcome } = await searchParams;
  const entries = await listVisitors(db, access);
  if (entries === null) return <Alert variant="info">{m.off}</Alert>;
  const [branches, days] = await Promise.all([
    branchChoices(db, access),
    getVisitorRetention(db, access.tenantId),
  ]);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        title={m.title}
        description={m.intro.replace("{days}", String(days))}
      />
      {outcome ? <Alert variant="info">{outcome}</Alert> : null}
      {branches.length ? (
        <form
          action={recordVisitorAction}
          className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
        >
          <h2 className="text-lg font-semibold">{m.recordTitle}</h2>
          <label className="flex flex-col gap-1">
            {m.branch}
            <select name="branchId" required className={field}>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            {m.name}
            <input
              name="visitorName"
              required
              maxLength={120}
              autoComplete="off"
              className={field}
            />
          </label>
          <label className="flex flex-col gap-1">
            {m.phone}
            <input
              name="phone"
              type="tel"
              inputMode="tel"
              maxLength={20}
              autoComplete="off"
              className={field}
            />
          </label>
          <label className="flex flex-col gap-1">
            {m.purpose}
            <select name="purpose" required className={field}>
              {VISIT_PURPOSES.map((p) => (
                <option key={p} value={p}>
                  {m.purposes[p]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            {m.meetingWith}
            <input name="meetingWith" maxLength={120} className={field} />
          </label>
          <label className="flex flex-col gap-1">
            {m.note}
            <input name="note" maxLength={300} className={field} />
          </label>
          <label className="flex flex-col gap-1">
            {m.pass}
            <input name="passNumber" maxLength={20} className={field} />
          </label>
          <button type="submit" className={button}>
            {m.record}
          </button>
        </form>
      ) : null}
      {entries.length === 0 ? (
        <p>{m.none}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {entries.map((e) => (
            <li
              key={e.id}
              className="flex flex-col gap-1 border-t border-line pt-2"
            >
              <span className="font-medium">
                {e.erased ? m.erased : e.visitorName} · {m.purposes[e.purpose]}{" "}
                · {e.branchName}
              </span>
              {!e.erased &&
              (e.meetingWith || e.phone || e.passNumber || e.note) ? (
                <span className="text-sm text-ink-muted">
                  {[e.meetingWith, e.phone, e.passNumber, e.note]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              ) : null}
              <span className="text-sm">
                {e.leftAt
                  ? m.leftAt
                      .replace("{in}", time(e.enteredAt))
                      .replace("{out}", time(e.leftAt))
                  : m.inside.replace("{time}", time(e.enteredAt))}
              </span>
              {!e.leftAt && !e.erased ? (
                <form action={visitorLeftAction}>
                  <input type="hidden" name="entryId" value={e.id} />
                  <button type="submit" className={button}>
                    {m.markLeft}
                  </button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {can(access, "visitors.manage") ? (
        <form
          action={retentionAction}
          className="flex flex-wrap items-end gap-3"
        >
          <label className="flex flex-col gap-1">
            {m.retentionTitle}
            <input
              type="number"
              name="days"
              min={7}
              max={730}
              defaultValue={days}
              aria-describedby="days-hint"
              className={field}
            />
            <span id="days-hint" className="text-sm text-ink-muted">
              {m.retentionDays}
            </span>
          </label>
          <button type="submit" className={button}>
            {m.saveRetention}
          </button>
        </form>
      ) : null}
    </div>
  );
}
