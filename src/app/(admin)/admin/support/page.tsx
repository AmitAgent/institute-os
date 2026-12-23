import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { getDb } from "@/lib/db";
import { SUPPORT_TOPICS } from "@/lib/db/schema/growth";
import { messages } from "@/lib/messages";
import { SCREENS } from "@/modules/assistant/screens";
import { listSupportRequests } from "@/modules/growth";
import { asGrowthNotice } from "@/modules/growth/notices";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { raiseAction } from "./actions";

export const dynamic = "force-dynamic";

const m = messages.support;
const field = "min-h-11 rounded-md border border-slate-500 px-2";
const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? "");
const day = (d: Date) =>
  d.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

/** Help and support (Phase 66, ADR-0071): ask the provider; requests and answers stay with the institute. */
export default async function SupportPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string }>;
}) {
  const access = await requirePermission("support.request");
  const [rows, query] = await Promise.all([
    listSupportRequests(getDb(), access),
    searchParams,
  ]);
  const notice = asGrowthNotice(query.notice);
  // Screens this person can open, without record pages, to say where the problem is.
  const screens = SCREENS.filter(
    (s) =>
      s.path.startsWith("/admin") &&
      !s.path.includes("[") &&
      can(access, s.permission),
  );
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="text-slate-700">{m.intro}</p>
      </div>
      {notice && m.notices[notice] ? (
        <Alert variant="warning">{m.notices[notice]}</Alert>
      ) : null}
      <section className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold">{m.guides}</h2>
        <p>{m.guidesText}</p>
      </section>
      <form
        action={raiseAction}
        className="flex flex-col gap-3 rounded-md border border-slate-300 p-3"
      >
        <h2 className="text-xl font-semibold">{m.newTitle}</h2>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">{m.topic}</span>
          <select name="topic" className={field} defaultValue="question">
            {SUPPORT_TOPICS.map((t) => (
              <option key={t} value={t}>
                {m.topics[t]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">{m.subject}</span>
          <input
            name="subject"
            required
            minLength={3}
            maxLength={120}
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">{m.body}</span>
          <textarea
            name="body"
            required
            minLength={10}
            maxLength={2000}
            rows={5}
            className="rounded-md border border-slate-500 p-2"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">{m.screen}</span>
          <select name="screen" className={field} defaultValue="">
            <option value="">{m.screenNone}</option>
            {screens.map((s) => (
              <option key={s.key} value={s.path}>
                {s.en}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" className="self-start">
          {m.send}
        </Button>
      </form>
      <section className="flex flex-col gap-2">
        {rows.length === 0 ? <p className="text-slate-700">{m.none}</p> : null}
        <ul className="flex flex-col gap-2">
          {rows.map((r) => (
            <li key={r.id} className="rounded-md border border-slate-300 p-3">
              <Link
                href={`/admin/support/${r.id}`}
                className="inline-flex min-h-11 items-center font-medium underline"
              >
                {r.subject}
              </Link>
              <p className="text-sm text-slate-700">
                {m.statuses[r.status]} · {m.topics[r.topic]} ·{" "}
                {fill(m.raisedBy, { name: r.raisedBy, date: day(r.createdAt) })}
              </p>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
