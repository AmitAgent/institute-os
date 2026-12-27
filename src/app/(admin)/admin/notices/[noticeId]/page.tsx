import { PageHeader } from "@/components/ui/page-header";
import { notFound } from "next/navigation";
import {
  ExpireForm,
  NoticeForm,
  PublishForm,
} from "@/components/notices/notice-forms";
import {
  NoticeStatusBadge,
  audienceSummary,
} from "@/components/notices/notice-parts";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  formatNoticeTime,
  getNotice,
  institutionTimeZone,
  listNoticeAudienceOptions,
  toLocalInput,
} from "@/modules/communications";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import {
  expireNoticeAction,
  publishNoticeAction,
  updateNoticeAction,
} from "../actions";

const m = messages.notices;

/** One notice. Managers edit and publish a draft here, or expire a published one; foreign ids are 404. */
export default async function NoticePage({
  params,
}: {
  params: Promise<{ noticeId: string }>;
}) {
  const access = await requirePermission("notices.read");
  const { noticeId } = await params;
  const db = getDb();
  const notice = await getNotice(db, access, noticeId);
  if (!notice) notFound();
  const timeZone = await institutionTimeZone(db, access.tenantId);
  const manages = can(access, "notices.manage");
  const options =
    manages && notice.status === "draft"
      ? await listNoticeAudienceOptions(db, access)
      : null;
  const chosen: Record<string, string[]> = {};
  for (const a of notice.audiences) {
    if (a.targetId) (chosen[a.scope] ??= []).push(a.targetId);
  }
  const when = (value: Date) => formatNoticeTime(value, timeZone);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/notices", label: m.back }}
        title={notice.title}
        description={
          <div className="flex flex-col gap-1">
            <div>
              <NoticeStatusBadge notice={notice} />
            </div>
            <p className="text-sm text-ink-muted">
              {[
                m.createdOn.replace("{date}", when(notice.createdAt)),
                notice.visibleFrom
                  ? m.visibleFrom.replace("{date}", when(notice.visibleFrom))
                  : null,
                notice.expiresAt
                  ? m.until.replace("{date}", when(notice.expiresAt))
                  : null,
                notice.expiredAt
                  ? m.expiredOn.replace("{date}", when(notice.expiredAt))
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            {notice.audiences.length ? (
              <p className="text-sm text-ink-muted">
                {m.audiencesLabel}: {audienceSummary(notice)}
              </p>
            ) : null}
          </div>
        }
      />
      {options ? (
        <>
          <NoticeForm
            action={updateNoticeAction}
            options={options}
            noticeId={notice.id}
            current={{
              title: notice.title,
              body: notice.body,
              expiresAt: toLocalInput(notice.expiresAt, timeZone),
              institute: notice.audiences.some((a) => a.scope === "institute"),
              chosen,
            }}
          />
          <section aria-labelledby="publish" className="flex flex-col gap-3">
            <h2 id="publish" className="text-lg font-semibold">
              {m.publishHeading}
            </h2>
            <PublishForm action={publishNoticeAction} noticeId={notice.id} />
          </section>
        </>
      ) : (
        <div className="whitespace-pre-line rounded-card border border-line bg-surface p-card shadow-card">
          {notice.body}
        </div>
      )}
      {manages && notice.status === "published" ? (
        <section aria-labelledby="expire" className="flex flex-col gap-3">
          <h2 id="expire" className="text-lg font-semibold">
            {m.expireHeading}
          </h2>
          <p className="text-ink-muted">{m.expireIntro}</p>
          <ExpireForm action={expireNoticeAction} noticeId={notice.id} />
        </section>
      ) : null}
    </div>
  );
}
