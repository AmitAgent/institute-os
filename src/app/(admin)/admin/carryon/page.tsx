import {
  BrandingForm,
  BudgetForm,
  ChannelSettingsForm,
  CreateWorkspaceForm,
  WorkspaceForm,
} from "@/components/carryon/carryon-forms";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  formatMicroUsd,
  getBrandingProfile,
  getBudgetLimit,
  getChannelSettings,
  getWorkspace,
} from "@/modules/ai-carryon";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import { requireTenant } from "@/modules/tenancy/current";
import {
  createWorkspaceAction,
  saveBrandingAction,
  saveBudgetAction,
  saveChannelSettingsAction,
  updateWorkspaceAction,
} from "./actions";

export const dynamic = "force-dynamic";

const m = messages.carryon;

function Section({
  id,
  title,
  intro,
  children,
}: {
  id: string;
  title: string;
  intro?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-labelledby={`${id}-heading`}
      className="flex flex-col gap-3 border-t border-slate-300 pt-4"
    >
      <h2 id={`${id}-heading`} className="text-xl font-semibold">
        {title}
      </h2>
      {intro ? <p className="text-sm text-slate-700">{intro}</p> : null}
      {children}
    </section>
  );
}

/** AI CarryON settings (Phase 29A): workspace, channel settings, branding profile and AI budget. */
export default async function CarryonPage() {
  const access = await requirePermission("carryon.read");
  const tenant = await requireTenant();
  const db = getDb();
  const canManage = can(access, "carryon.manage") && hasAllBranches(access);
  const workspace = await getWorkspace(db, access);

  if (!workspace)
    return (
      <div className="flex max-w-4xl flex-col gap-6">
        <div>
          <h1 className="text-2xl font-semibold">{m.title}</h1>
          <p className="mt-1 text-slate-700">{m.intro}</p>
        </div>
        {canManage ? (
          <Section id="setup" title={m.setupHeading} intro={m.setupIntro}>
            <CreateWorkspaceForm
              action={createWorkspaceAction}
              suggestedName={tenant.name.slice(0, 120)}
            />
          </Section>
        ) : (
          <Alert variant="info">{m.notSetUp}</Alert>
        )}
      </div>
    );

  const [channel, branding, limit] = await Promise.all([
    getChannelSettings(db, access),
    getBrandingProfile(db, access),
    getBudgetLimit(db, access),
  ]);

  return (
    <div className="flex max-w-4xl flex-col gap-8">
      <div>
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="mt-1 text-slate-700">{m.intro}</p>
      </div>
      {canManage ? null : <Alert variant="info">{m.readOnly}</Alert>}

      <Section id="workspace" title={m.workspaceHeading}>
        {canManage ? (
          <WorkspaceForm action={updateWorkspaceAction} current={workspace} />
        ) : (
          <p>
            {workspace.name} · {m.statuses[workspace.status]}
          </p>
        )}
      </Section>

      <Section id="budget" title={m.budgetHeading} intro={m.budgetIntro}>
        <p>
          {m.limitLabel}: <strong>{formatMicroUsd(limit)}</strong>
        </p>
        {canManage ? (
          <BudgetForm
            action={saveBudgetAction}
            currentUsd={(limit / 1_000_000).toFixed(2)}
          />
        ) : null}
      </Section>

      <Section id="channel" title={m.channelHeading} intro={m.channelIntro}>
        {canManage ? (
          <ChannelSettingsForm
            action={saveChannelSettingsAction}
            current={channel}
          />
        ) : (
          <ul className="list-disc pl-6">
            {channel.shortsEnabled ? <li>{m.shorts}</li> : null}
            {channel.longFormEnabled ? <li>{m.longForm}</li> : null}
            {channel.liveEnabled ? <li>{m.live}</li> : null}
            <li>
              {m.defaultVisibility}: {m.visibilities[channel.defaultVisibility]}
            </li>
          </ul>
        )}
      </Section>

      <Section id="branding" title={m.brandingHeading} intro={m.brandingIntro}>
        {canManage ? (
          <BrandingForm
            action={saveBrandingAction}
            current={
              branding ?? {
                displayName: tenant.name.slice(0, 120),
                teacherName: null,
                address: null,
                contactPhone: null,
                contactEmail: null,
                websiteUrl: null,
                socialLinks: [],
                standardDescription: null,
                disclaimer: null,
                defaultLanguage: "en",
                defaultHashtags: [],
                playlistPreferences: null,
              }
            }
          />
        ) : branding ? (
          <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[max-content_1fr]">
            <dt className="font-medium">{m.displayName}</dt>
            <dd>{branding.displayName}</dd>
            <dt className="font-medium">{m.defaultLanguage}</dt>
            <dd>{m.languages[branding.defaultLanguage]}</dd>
            <dt className="font-medium">{m.defaultHashtags}</dt>
            <dd>{branding.defaultHashtags.join(" ") || "–"}</dd>
          </dl>
        ) : (
          <p>{m.noBranding}</p>
        )}
      </Section>
    </div>
  );
}
