import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { AutoRefresh } from "@/components/carryon/auto-refresh";
import {
  ApprovePromoForm,
  EditPromoForm,
  MakePromoForm,
  PromoButton,
  PromoScheduleForm,
  PromoSwitchForm,
  UploadPromoForm,
} from "@/components/carryon/promo-forms";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  formatWhen,
  getPromoOverview,
  getWorkspace,
  type PromoView,
} from "@/modules/ai-carryon";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import { promoPorts } from "@/modules/promo-sources";
import { requireTenant } from "@/modules/tenancy/current";
import {
  approvePromoAction,
  checkPromoUploadAction,
  discardPromoAction,
  editPromoAction,
  makePromoAction,
  retryPromoAction,
  savePromoScheduleAction,
  switchPromosAction,
  uploadPromoAction,
} from "./actions";

export const dynamic = "force-dynamic";
/** "Make one now" waits for the AI's answer. */
export const maxDuration = 120;

const m = messages.carryon.promos;
const errors = messages.carryon.errors as Record<string, string>;

const day = (date: string) =>
  new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));

function Short({
  short,
  timeZone,
  enabled,
  canManage,
}: {
  short: PromoView;
  timeZone: string;
  enabled: boolean;
  canManage: boolean;
}) {
  const { version, upload } = short;
  const sent =
    upload && ["uploading", "processing", "ready"].includes(upload.state)
      ? upload
      : null;
  const usable = canManage && enabled && !short.blocked;
  return (
    <li className="flex flex-col gap-4 rounded-control border border-line p-4 bg-surface">
      <div>
        <h3 className="text-lg font-semibold">
          {version?.title ??
            (short.slotDate
              ? m.scheduledFor.replace("{date}", day(short.slotDate))
              : m.states[short.state])}
        </h3>
        <p className="text-sm text-ink-muted">
          {m.states[short.state]} ·{" "}
          {m.madeOn.replace("{date}", formatWhen(short.createdAt, timeZone))}
        </p>
      </div>
      {short.errorCode && !version ? (
        <Alert variant={short.state === "failed" ? "error" : "info"}>
          {short.state === "failed"
            ? (errors[short.errorCode] ?? errors.provider_failed)
            : m.makingLater}
        </Alert>
      ) : null}
      {short.blocked ? (
        <Alert variant="error">
          {m.blocked}
          {sent ? ` ${m.blockedOnYouTube}` : ""}
        </Alert>
      ) : null}
      {version ? (
        <div className="grid gap-4 md:grid-cols-[14rem_1fr]">
          <div className="flex flex-col gap-2">
            {version.previewUrl ? (
              <video
                controls
                playsInline
                preload="metadata"
                src={version.previewUrl}
                aria-label={m.preview.replace("{title}", version.title)}
                className="aspect-[9/16] w-full max-w-56 rounded-control bg-ink"
              />
            ) : (
              <p>
                {m.renderStates[version.renderState].replace(
                  "{code}",
                  version.renderError ?? "",
                )}
              </p>
            )}
            {usable &&
            short.state === "draft" &&
            version.renderState === "failed" ? (
              <PromoButton
                action={retryPromoAction}
                id={short.id}
                label={m.retry}
                pending={m.saving}
              />
            ) : null}
          </div>
          <div className="flex flex-col gap-4">
            <ol className="list-decimal pl-5">
              {version.scenes.map((scene, i) => (
                <li key={i}>
                  <strong>{scene.heading}</strong>: {scene.caption}
                </li>
              ))}
            </ol>
            {usable && !sent ? (
              <details>
                <summary className="min-h-11 cursor-pointer py-2 font-medium text-brand underline underline-offset-4">
                  {m.editHeading}
                </summary>
                <EditPromoForm
                  key={version.number}
                  action={editPromoAction}
                  id={short.id}
                  version={version.number}
                  words={version}
                />
              </details>
            ) : null}
            {usable && short.state === "draft" && version.previewUrl ? (
              <ApprovePromoForm
                action={approvePromoAction}
                id={short.id}
                version={version.number}
              />
            ) : null}
            {usable && short.state === "approved" ? (
              <a
                href={`/api/carryon/promos/${short.id}/download`}
                className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
              >
                {m.download}
              </a>
            ) : null}
            {upload ? (
              <p>
                {m.uploadStates[upload.state] ?? upload.state}
                {upload.errorCode ? ` (${upload.errorCode})` : ""}
                {upload.youtubeVideoId ? (
                  <>
                    {" · "}
                    <a
                      href={`https://www.youtube.com/watch?v=${upload.youtubeVideoId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline"
                    >
                      {m.watch}
                    </a>
                  </>
                ) : null}
              </p>
            ) : null}
            {canManage && sent && sent.state !== "ready" ? (
              <PromoButton
                action={checkPromoUploadAction}
                id={short.id}
                label={m.check}
                pending={m.checking}
              />
            ) : null}
            {usable && short.state === "approved" && !sent ? (
              <section className="flex flex-col gap-2">
                <h4 className="font-semibold">{m.uploadHeading}</h4>
                <UploadPromoForm action={uploadPromoAction} id={short.id} />
              </section>
            ) : null}
          </div>
        </div>
      ) : null}
      {canManage && !sent ? (
        <PromoButton
          action={discardPromoAction}
          id={short.id}
          label={m.discard}
          pending={m.discarding}
          variant="danger"
        />
      ) : null}
    </li>
  );
}

/** Promo Shorts (Phase 92, ADR-0101): the switch, the schedule, and every Short with its preview and decisions. */
export default async function PromoShortsPage() {
  const access = await requirePermission("carryon.read");
  const timeZone = (await requireTenant()).settings.timezone;
  const db = getDb();
  const everywhere = hasAllBranches(access);
  const canManage = can(access, "carryon.manage") && everywhere;
  const header = (
    <PageHeader
      back={{ href: "/admin/carryon", label: m.back }}
      title={m.title}
      description={m.intro}
    />
  );
  if (!(await getWorkspace(db, access)))
    return (
      <div className="flex max-w-4xl flex-col gap-6">
        {header}
        <Alert variant="info">{m.needsWorkspace}</Alert>
      </div>
    );
  const { enabled, settings, shorts } = await getPromoOverview(
    db,
    access,
    promoPorts,
  );
  const busy = shorts.some(
    (s) =>
      s.state === "writing" ||
      ["queued", "claimed"].includes(s.version?.renderState ?? ""),
  );
  return (
    <div className="flex max-w-4xl flex-col gap-8">
      {header}
      <section aria-labelledby="switch" className="flex flex-col gap-3">
        <h2 id="switch" className="text-lg font-semibold">
          {m.switchHeading.replace("{state}", enabled ? m.on : m.off)}
        </h2>
        {enabled ? null : <p className="text-ink-muted">{m.offNote}</p>}
        {can(access, "features.manage") && everywhere ? (
          <PromoSwitchForm action={switchPromosAction} enabled={enabled} />
        ) : null}
        {canManage ? (
          <Link
            href="/admin/carryon/promos/sources"
            className="inline-flex min-h-11 items-center self-start font-medium text-brand underline underline-offset-4"
          >
            {m.sourcesLink}
          </Link>
        ) : null}
      </section>

      {canManage && enabled ? (
        <>
          <section
            aria-labelledby="schedule"
            className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
          >
            <h2 id="schedule" className="text-lg font-semibold">
              {m.scheduleHeading}
            </h2>
            <p className="text-sm text-ink-muted">
              {m.scheduleIntro.replace("{timeZone}", timeZone)}
            </p>
            {settings ? null : <Alert variant="info">{m.noSchedule}</Alert>}
            <PromoScheduleForm
              action={savePromoScheduleAction}
              current={
                settings ?? {
                  frequency: "weekly",
                  weekday: 1,
                  time: "09:00",
                  language: "hinglish",
                }
              }
            />
          </section>
          <section
            aria-labelledby="make"
            className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
          >
            <h2 id="make" className="text-lg font-semibold">
              {m.makeHeading}
            </h2>
            <p className="text-sm text-ink-muted">{m.makeIntro}</p>
            <MakePromoForm action={makePromoAction} />
          </section>
        </>
      ) : null}

      <section
        aria-labelledby="shorts"
        className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
      >
        <h2 id="shorts" className="text-lg font-semibold">
          {m.listHeading}
        </h2>
        {busy ? <AutoRefresh seconds={20} label={m.refresh} /> : null}
        {shorts.length ? (
          <ul className="flex flex-col gap-4">
            {shorts.map((short) => (
              <Short
                key={short.id}
                short={short}
                timeZone={timeZone}
                enabled={enabled}
                canManage={canManage}
              />
            ))}
          </ul>
        ) : (
          <p>{m.empty}</p>
        )}
      </section>
    </div>
  );
}
