import Link from "next/link";
import { NoticeForm } from "@/components/notices/notice-forms";
import { getDb } from "@/lib/db";
import { prefillText, type SearchParams } from "@/lib/prefill";
import { messages } from "@/lib/messages";
import { listNoticeAudienceOptions } from "@/modules/communications";
import { requirePermission } from "@/modules/identity-access/context";
import { createNoticeAction } from "../actions";

const m = messages.notices;

export default async function NewNoticePage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const query = await searchParams;
  const access = await requirePermission("notices.manage");
  const options = await listNoticeAudienceOptions(getDb(), access);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href="/admin/notices"
        className="inline-flex min-h-11 items-center underline"
      >
        {m.back}
      </Link>
      <h1 className="text-2xl font-semibold">{m.newTitle}</h1>
      <NoticeForm
        action={createNoticeAction}
        options={options}
        current={{
          title: prefillText(query, "title", 150),
          body: prefillText(query, "body", 2000),
          expiresAt: "",
          institute: false,
          chosen: {},
        }}
      />
    </div>
  );
}
