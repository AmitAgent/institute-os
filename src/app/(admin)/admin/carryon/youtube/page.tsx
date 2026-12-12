import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  formatWhen,
  getWorkspace,
  getYouTubeStatus,
} from "@/modules/ai-carryon";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import { requireTenant } from "@/modules/tenancy/current";

export const dynamic = "force-dynamic";

const m = messages.carryon.youtube;
const errors = messages.carryon.errors;

/** YouTube channel connection (Phase 30): status, connect. Tokens never reach this page. */
export default async function YouTubePage({
  searchParams,
}: {
  searchParams: Promise<{ connected?: string; error?: string }>;
}) {
  const access = await requirePermission("carryon.read");
  const timeZone = (await requireTenant()).settings.timezone;
  const db = getDb();
  const params = await searchParams;
  const canManage = can(access, "carryon.manage") && hasAllBranches(access);
  const workspace = await getWorkspace(db, access);
  const header = (
    <div>
      <Link
        href="/admin/carryon"
        className="inline-flex min-h-11 items-center underline"
      >
        {m.back}
      </Link>
      <h1 className="text-2xl font-semibold">{m.title}</h1>
      <p className="mt-1 text-slate-700">{m.intro}</p>
    </div>
  );
  if (!workspace)
    return (
      <div className="flex max-w-4xl flex-col gap-6">
        {header}
        <Alert variant="info">{errors.no_workspace}</Alert>
      </div>
    );

  const status = await getYouTubeStatus(db, access);
  const channel = status.channel;
  const errorText =
    params.error && params.error in errors
      ? errors[params.error as keyof typeof errors]
      : null;

  return (
    <div className="flex max-w-4xl flex-col gap-8">
      {header}
      {params.connected && channel ? (
        <Alert variant="success">
          {m.connected.replace("{title}", channel.title)}
        </Alert>
      ) : null}
      {errorText ? <Alert variant="error">{errorText}</Alert> : null}
      {!status.ready ? <Alert variant="info">{m.off}</Alert> : null}
      {status.driver === "mock" ? (
        <Alert variant="info">{m.mockNote}</Alert>
      ) : null}

      <section
        aria-labelledby="channel-heading"
        className="flex flex-col gap-3"
      >
        <h2 id="channel-heading" className="text-xl font-semibold">
          {channel ? channel.title : m.none}
        </h2>
        {channel ? (
          <>
            <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[max-content_1fr]">
              <dt className="font-medium">{m.statusLabel}</dt>
              <dd>{m.statuses[channel.status]}</dd>
              <dt className="font-medium">{m.channelId}</dt>
              <dd className="break-all">{channel.youtubeChannelId}</dd>
              <dt className="font-medium">{m.access}</dt>
              <dd>
                {channel.scopes.map((s) => m.scopeNames[s] ?? s).join(", ")}
              </dd>
              <dt className="font-medium">{m.connectedOn}</dt>
              <dd>{formatWhen(channel.connectedAt, timeZone)}</dd>
              {channel.lastCheckedAt ? (
                <>
                  <dt className="font-medium">{m.lastChecked}</dt>
                  <dd>{formatWhen(channel.lastCheckedAt, timeZone)}</dd>
                </>
              ) : null}
              {channel.accessExpiresAt ? (
                <>
                  <dt className="font-medium">{m.tokenValidUntil}</dt>
                  <dd>{formatWhen(channel.accessExpiresAt, timeZone)}</dd>
                </>
              ) : null}
              {channel.lastErrorCode ? (
                <>
                  <dt className="font-medium">{m.lastError}</dt>
                  <dd>{channel.lastErrorCode}</dd>
                </>
              ) : null}
            </dl>
            <p className="text-sm text-slate-700">{m.tokensNote}</p>
          </>
        ) : null}
        {canManage && status.ready && channel?.status !== "connected" ? (
          <form
            method="post"
            action="/api/carryon/youtube/connect"
            className="flex flex-col gap-2"
          >
            <p className="text-sm text-slate-700">{m.connectHint}</p>
            <Button type="submit">
              {channel?.status === "needs_reconnect" ? m.reconnect : m.connect}
            </Button>
          </form>
        ) : null}
      </section>
    </div>
  );
}
