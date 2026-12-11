import Link from "next/link";
import {
  NoticeStatusBadge,
  audienceSummary,
} from "@/components/notices/notice-parts";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  formatNoticeTime,
  institutionTimeZone,
  listNotices,
} from "@/modules/communications";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";

const m = messages.notices;
const FILTERS = ["draft", "published", "expired"] as const;

/** Notices (Phase 21A.2): drafts, published and expired, newest first, within the person's branches. */
export default async function NoticesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await requirePermission("notices.read");
  const db = getDb();
  const { status } = await searchParams;
  const filter = FILTERS.find((f) => f === status);
  const [notices, timeZone] = await Promise.all([
    listNotices(db, access, filter ? { status: filter } : {}),
    institutionTimeZone(db, access.tenantId),
  ]);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{m.title}</h1>
          <p className="mt-1 text-slate-700">{m.intro}</p>
        </div>
        {can(access, "notices.manage") ? (
          <Link
            href="/admin/notices/new"
            className="inline-flex min-h-11 items-center rounded-md bg-indigo-700 px-4 font-medium text-white hover:bg-indigo-800"
          >
            {m.newNotice}
          </Link>
        ) : null}
      </div>
      <nav aria-label={m.title} className="flex flex-wrap gap-2">
        {[undefined, ...FILTERS].map((f) => (
          <Link
            key={f ?? "all"}
            href={f ? `/admin/notices?status=${f}` : "/admin/notices"}
            aria-current={f === filter ? "page" : undefined}
            className="inline-flex min-h-11 items-center rounded-md border border-slate-400 px-3 aria-[current=page]:border-indigo-700 aria-[current=page]:bg-indigo-50"
          >
            {f ? m.status[f] : m.filterAll}
          </Link>
        ))}
      </nav>
      {notices.length === 0 ? (
        <EmptyState title={m.empty} body="" />
      ) : (
        <ul className="flex flex-col gap-2">
          {notices.map((notice) => (
            <li key={notice.id}>
              <Link
                href={`/admin/notices/${notice.id}`}
                className="flex min-h-11 flex-col gap-1 rounded-md border border-slate-300 p-3 hover:bg-slate-50"
              >
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{notice.title}</span>
                  <NoticeStatusBadge notice={notice} />
                </span>
                <span className="text-sm text-slate-700">
                  {m.createdOn.replace(
                    "{date}",
                    formatNoticeTime(notice.createdAt, timeZone),
                  )}
                  {notice.audiences.length
                    ? ` · ${m.audiencesLabel}: ${audienceSummary(notice)}`
                    : ""}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
