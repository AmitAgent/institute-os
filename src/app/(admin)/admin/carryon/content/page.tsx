import Link from "next/link";
import { NewProjectForm } from "@/components/carryon/content-forms";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { prefillDateTime, prefillText, type SearchParams } from "@/lib/prefill";
import { messages } from "@/lib/messages";
import {
  formatWhen,
  getBrandingProfile,
  getChannelSettings,
  getWorkspace,
  listProjects,
} from "@/modules/ai-carryon";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import { requireTenant } from "@/modules/tenancy/current";
import { createProjectAction } from "./actions";

export const dynamic = "force-dynamic";

const m = messages.carryon.content;

/** Content projects (Phase 31B): the list and a new-project form. */
export default async function ContentProjectsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const query = await searchParams;
  const access = await requirePermission("carryon.read");
  const timeZone = (await requireTenant()).settings.timezone;
  const db = getDb();
  const canManage = can(access, "carryon.manage") && hasAllBranches(access);
  const workspace = await getWorkspace(db, access);
  const header = (
    <div>
      <Link
        href="/admin/carryon"
        className="inline-flex min-h-11 items-center underline"
      >
        {messages.carryon.youtube.back}
      </Link>
      <h1 className="text-2xl font-semibold">{m.title}</h1>
      <p className="mt-1 text-slate-700">{m.intro}</p>
    </div>
  );
  if (!workspace)
    return (
      <div className="flex max-w-4xl flex-col gap-6">
        {header}
        <Alert variant="info">{messages.carryon.errors.no_workspace}</Alert>
      </div>
    );
  const [projects, settings, branding] = await Promise.all([
    listProjects(db, access),
    getChannelSettings(db, access),
    getBrandingProfile(db, access),
  ]);
  const allowedTypes = (
    [
      settings.longFormEnabled ? "long_form" : null,
      settings.shortsEnabled ? "short" : null,
      settings.liveEnabled ? "live" : null,
    ] as const
  ).filter((t) => t !== null);

  return (
    <div className="flex max-w-5xl flex-col gap-8">
      {header}
      <Table
        caption={m.title}
        headers={[m.colTopic, m.colType, m.colTitle, m.colStatus, m.colUpdated]}
        emptyTitle={m.none}
        rows={projects.map((p) => [
          <Link
            key={p.id}
            href={`/admin/carryon/content/${p.id}`}
            className="underline"
          >
            {p.topic}
          </Link>,
          m.contentTypes[p.contentType],
          p.currentTitle ?? "–",
          m.statuses[p.status],
          formatWhen(p.updatedAt, timeZone),
        ])}
      />
      {canManage && allowedTypes.length > 0 ? (
        <section
          aria-labelledby="new-heading"
          className="flex flex-col gap-3 border-t border-slate-300 pt-4"
        >
          <h2 id="new-heading" className="text-xl font-semibold">
            {m.newHeading}
          </h2>
          <NewProjectForm
            action={createProjectAction}
            allowedTypes={allowedTypes}
            defaultLanguage={branding?.defaultLanguage ?? "en"}
            prefill={{
              type: prefillText(query, "type", 20),
              topic: prefillText(query, "topic", 200),
              classLabel: prefillText(query, "class", 80),
              subject: prefillText(query, "subject", 80),
              when: prefillDateTime(query, "when"),
            }}
          />
        </section>
      ) : null}
    </div>
  );
}
