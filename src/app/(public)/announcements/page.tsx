import type { Metadata } from "next";
import { EmptyNote, PageHeading } from "@/components/public/parts";
import { messages } from "@/lib/messages";
import { loadPublicAnnouncements } from "@/modules/public-site/current";

const m = messages.familyDesk;

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: m.publicTitle };

/** Website announcements (Phase 46): published and not expired, newest first. Never names a student. */
export default async function AnnouncementsPage() {
  const announcements = await loadPublicAnnouncements();
  return (
    <div className="flex flex-col gap-8">
      <PageHeading title={m.publicTitle} intro={m.publicIntro} />
      {announcements.length === 0 ? (
        <EmptyNote>{m.publicNone}</EmptyNote>
      ) : (
        <ul className="flex flex-col gap-4">
          {announcements.map((a) => (
            <li
              key={`${a.publishedAt.toISOString()}-${a.title}`}
              className="flex flex-col gap-2 rounded-lg border border-slate-200 p-4"
            >
              <h2 className="text-xl font-semibold text-slate-950">
                {a.title}
              </h2>
              <p className="text-sm text-slate-700">
                {a.publishedAt.toISOString().slice(0, 10)}
              </p>
              <p className="whitespace-pre-line text-slate-900">{a.body}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
