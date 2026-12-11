import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { listMyNotices } from "@/modules/parent-portal";
import { formatDate } from "@/modules/students/format";
import { requireTenant } from "@/modules/tenancy/current";

export const dynamic = "force-dynamic";

const m = messages.parentPortal;

/** Notices for this parent's children (Phase 21B). Which ones is worked out on the server on every request. */
export default async function ParentNoticesPage() {
  const access = await requirePermission("portal.parent.access");
  const [notices, tenant] = await Promise.all([
    listMyNotices(getDb(), access),
    requireTenant(),
  ]);
  const zone = tenant.settings.timezone;
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.noticesTitle}</h1>
        <p className="text-slate-700">{m.noticesIntro}</p>
      </div>
      {notices.length === 0 ? (
        <EmptyState title={m.noticesNone} />
      ) : (
        <ul className="flex flex-col gap-3">
          {notices.map((notice) => (
            <li key={notice.id}>
              <article className="flex flex-col gap-2 rounded-md border border-slate-300 p-4">
                <h2 className="text-wrap-name text-lg font-semibold">
                  {notice.title}
                </h2>
                <p className="text-sm text-slate-700">
                  {m.noticePosted.replace(
                    "{date}",
                    formatDate(notice.visibleFrom, zone),
                  )}
                  {notice.expiresAt
                    ? ` · ${m.noticeUntil.replace("{date}", formatDate(notice.expiresAt, zone))}`
                    : ""}
                </p>
                <p className="whitespace-pre-line">{notice.body}</p>
              </article>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
