import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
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
      <PageHeader
        title={m.title}
        description={m.intro}
        actions={
          can(access, "notices.manage") ? (
            <Link href="/admin/notices/new" className={buttonClass("primary")}>
              {m.newNotice}
            </Link>
          ) : null
        }
      />
      <nav aria-label={m.title} className="flex flex-wrap gap-2">
        {[undefined, ...FILTERS].map((f) => (
          <Link
            key={f ?? "all"}
            href={f ? `/admin/notices?status=${f}` : "/admin/notices"}
            aria-current={f === filter ? "page" : undefined}
            className={buttonClass("secondary")}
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
                className="flex min-h-11 flex-col gap-1 rounded-control border border-line p-3 transition-colors hover:border-brand hover:bg-brand-soft bg-surface"
              >
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{notice.title}</span>
                  <NoticeStatusBadge notice={notice} />
                </span>
                <span className="text-sm text-ink-muted">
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
