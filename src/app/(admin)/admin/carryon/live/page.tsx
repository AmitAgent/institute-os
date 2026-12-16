import Link from "next/link";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { formatWhen, listLiveBroadcasts } from "@/modules/ai-carryon";
import { requirePermission } from "@/modules/identity-access/context";
import { requireTenant } from "@/modules/tenancy/current";

export const dynamic = "force-dynamic";

const l = messages.carryon.liveClasses;

/** Every live class of the institute and its state on YouTube (Phase 34B). Changes happen on the project page. */
export default async function LiveClassesPage() {
  const access = await requirePermission("carryon.read");
  const timeZone = (await requireTenant()).settings.timezone;
  const broadcasts = await listLiveBroadcasts(getDb(), access, { limit: 100 });
  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <div>
        <Link
          href="/admin/carryon"
          className="inline-flex min-h-11 items-center underline"
        >
          {messages.carryon.youtube.back}
        </Link>
        <h1 className="text-2xl font-semibold">{l.title}</h1>
        <p className="mt-1 text-slate-700">{l.intro}</p>
      </div>
      <Table
        caption={l.title}
        headers={[l.colWhen, l.colTopic, l.colState, l.colYouTube, l.colStream]}
        emptyTitle={l.none}
        rows={broadcasts.map((b) => [
          formatWhen(b.scheduledStartAt, timeZone),
          <Link
            key={b.id}
            href={`/admin/carryon/content/${b.projectId}`}
            className="underline"
          >
            {b.projectTopic}
          </Link>,
          `${l.states[b.state]}${b.association === "missing" ? ` · ${l.association.missing}` : ""}`,
          b.lifeCycleStatus
            ? (l.lifeCycle[b.lifeCycleStatus] ?? b.lifeCycleStatus)
            : "–",
          b.streamTitle ?? b.streamId,
        ])}
      />
    </div>
  );
}
