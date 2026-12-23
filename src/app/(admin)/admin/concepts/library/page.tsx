import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { libraryBoards, listSharedLibrary } from "@/modules/growth";
import { asGrowthNotice } from "@/modules/growth/notices";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";
import { copyAction } from "./actions";

export const dynamic = "force-dynamic";

const m = messages.library;
const field = "min-h-11 rounded-md border border-slate-500 px-2";

/**
 * The shared library (Phase 66, ADR-0071): material teachers at other institutes wrote and shared, without any sign
 * of who or where. Copying makes a draft reference of this institute.
 */
export default async function LibraryPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; board?: string; notice?: string }>;
}) {
  const access = await requirePermission("concepts.read");
  const db = getDb();
  const query = await searchParams;
  const on = await isFeatureEnabled(db, access.tenantId, "education.sharing");
  const [items, boards] = on
    ? await Promise.all([
        listSharedLibrary(db, access, { q: query.q, board: query.board }),
        libraryBoards(db),
      ])
    : [[], []];
  const notice = asGrowthNotice(query.notice);
  const canCopy = can(access, "references.manage");
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href="/admin/concepts/references"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {messages.references.back}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="text-slate-700">{m.intro}</p>
      </div>
      {notice && m.notices[notice] ? (
        <Alert variant="warning">{m.notices[notice]}</Alert>
      ) : null}
      {!on ? (
        <Alert variant="info">{m.off}</Alert>
      ) : (
        <>
          <form className="flex flex-wrap items-end gap-2" role="search">
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium">{m.search}</span>
              <input
                name="q"
                defaultValue={query.q ?? ""}
                maxLength={80}
                className={field}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium">{m.board}</span>
              <select
                name="board"
                defaultValue={query.board ?? ""}
                className={field}
              >
                <option value="">{m.anyBoard}</option>
                {boards.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </label>
            <Button type="submit" variant="secondary">
              {m.search}
            </Button>
          </form>
          {items.length === 0 ? (
            <p className="text-slate-700">{m.none}</p>
          ) : null}
          <ul className="flex flex-col gap-3">
            {items.map((item) => (
              <li
                key={item.id}
                className="flex flex-col gap-2 rounded-md border border-slate-300 p-3"
              >
                <h2 className="text-wrap-name text-lg font-semibold">
                  {item.title}
                </h2>
                <p className="text-sm text-slate-700">
                  {m.kinds[item.kind]}
                  {item.board ? ` · ${item.board}` : ""}
                  {item.subjectName ? ` · ${item.subjectName}` : ""} ·{" "}
                  {m.uses[item.authorisedUse]}
                </p>
                {item.excerpt ? (
                  <p className="line-clamp-6 whitespace-pre-line">
                    {item.excerpt}
                  </p>
                ) : null}
                {item.url ? (
                  <a
                    href={item.url}
                    rel="noopener noreferrer nofollow"
                    target="_blank"
                    className="inline-flex min-h-11 items-center self-start break-all underline"
                  >
                    {item.url}
                  </a>
                ) : null}
                {item.fromHere ? (
                  <p className="text-sm font-medium">{m.fromHere}</p>
                ) : canCopy ? (
                  <form action={copyAction}>
                    <input type="hidden" name="sharedId" value={item.id} />
                    <Button type="submit">{m.copy}</Button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
