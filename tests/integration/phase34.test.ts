import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import {
  MockTextProvider,
  noThumbnailProvider,
} from "@/integrations/ai-providers";
import { MockStorage } from "@/integrations/storage";
import { MockYouTubeApi, MockYouTubeClient } from "@/integrations/youtube";
import {
  approveMetadata,
  approveThumbnail,
  cancelLiveClass,
  completeYouTubeConnect,
  createProject,
  createWorkspace,
  generateMetadata,
  getLiveBroadcast,
  listLiveBroadcasts,
  listLiveStreams,
  rebindLiveClass,
  refreshUpcomingBroadcasts,
  reopenProject,
  rescheduleLiveClass,
  saveBudget,
  saveChannelSettings,
  scheduleLiveClass,
  sendThumbnailToYouTube,
  startYouTubeConnect,
  submitForReview,
  THUMBNAIL_CHECKLIST,
  uploadThumbnail,
  type ThumbnailDeps,
} from "@/modules/ai-carryon";
import {
  AccessDeniedError,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { pngOf } from "../fixtures-images";
import { carryonWorld, type CarryonWorld } from "./carryon-setup";

/** Phase 34 acceptance tests: scheduling with approved metadata and confirmation, stream association, state, changes. */
let w: CarryonWorld;
const google = new MockYouTubeClient();
const api = new MockYouTubeApi();
const storage = new MockStorage("test-secret-for-live");
const ai = new MockTextProvider();
const ORIGIN = "http://alpha.localhost:3000";
const deps = (): ThumbnailDeps => ({
  client: google,
  keys: w.keys,
  api,
  storage,
  images: noThumbnailProvider,
});
const inHours = (h: number) => new Date(Date.now() + h * 3600_000);
const STREAM = "mockstream-obs-1080p";

async function liveProject(context: AccessContext, approve = true) {
  const { id } = await createProject(w.handle.db, context, {
    contentType: "live",
    topic: "Trigonometry live doubt class",
    language: "hi",
  });
  if (!approve) return id;
  ai.answerNext(
    JSON.stringify({
      title: "LIVE: Trigonometry doubts",
      description: "Bring your doubts.",
      tags: [],
      hashtags: [],
      playlists: [],
    }),
  );
  await generateMetadata(w.handle.db, context, id, ai);
  await submitForReview(w.handle.db, context, id);
  await approveMetadata(w.handle.db, context, id, 1);
  return id;
}

beforeAll(async () => {
  w = await carryonWorld("p34");
  for (const c of [w.ctx.alpha, w.ctx.beta]) {
    await createWorkspace(w.handle.db, c, { name: "W" });
    await saveBudget(w.handle.db, c, { monthlyLimitUsd: "5" });
  }
  const started = await startYouTubeConnect(
    w.handle.db,
    w.ctx.alpha,
    { origin: ORIGIN, publish: true },
    deps(),
  );
  const back = new URL(started.authorizationUrl);
  await completeYouTubeConnect(
    w.handle.db,
    w.ctx.alpha,
    {
      cookie: started.stateCookie,
      state: back.searchParams.get("state"),
      code: back.searchParams.get("code"),
      error: null,
    },
    deps(),
  );
});
afterAll(async () => w?.close());

describe("34A scheduling", () => {
  it("lists stream settings without any stream key", async () => {
    const streams = await listLiveStreams(w.handle.db, w.ctx.alpha, deps());
    expect(streams).toEqual([
      { id: STREAM, title: "OBS 1080p", status: "ready" },
    ]);
    await expect(
      listLiveStreams(w.handle.db, w.ctx.principal, deps()),
    ).rejects.toThrow(AccessDeniedError);
  });

  it("refuses without confirmation, approval, the live type, a sensible time or a real stream", async () => {
    const id = await liveProject(w.ctx.alpha);
    const go = (
      projectId: string,
      over: Partial<{
        scheduledStartAt: Date;
        streamId: string;
        confirm: boolean;
      }> = {},
    ) =>
      scheduleLiveClass(
        w.handle.db,
        w.ctx.alpha,
        projectId,
        {
          scheduledStartAt: inHours(3),
          streamId: STREAM,
          confirm: true,
          ...over,
        },
        deps(),
      );
    await expect(go(id, { confirm: false })).rejects.toMatchObject({
      reason: "confirmation_required",
    });
    await expect(
      go(await liveProject(w.ctx.alpha, false)),
    ).rejects.toMatchObject({ reason: "not_approved" });
    const video = await createProject(w.handle.db, w.ctx.alpha, {
      contentType: "long_form",
      topic: "x",
      language: "en",
    });
    ai.answerNext(
      JSON.stringify({
        title: "x",
        description: "y",
        tags: [],
        hashtags: [],
        playlists: [],
      }),
    );
    await generateMetadata(w.handle.db, w.ctx.alpha, video.id, ai);
    await submitForReview(w.handle.db, w.ctx.alpha, video.id);
    await approveMetadata(w.handle.db, w.ctx.alpha, video.id, 1);
    await expect(go(video.id)).rejects.toMatchObject({
      reason: "wrong_content_type",
    });
    await expect(
      go(id, { scheduledStartAt: new Date(Date.now() + 60_000) }),
    ).rejects.toMatchObject({ reason: "bad_schedule" });
    await expect(
      go(id, { streamId: "someone-elses-stream" }),
    ).rejects.toMatchObject({ reason: "stream_not_found" });
    expect(api.broadcasts.size).toBe(0);
  });

  it("creates the broadcast with the approved metadata, binds it and verifies the association", async () => {
    const id = await liveProject(w.ctx.alpha);
    const view = await scheduleLiveClass(
      w.handle.db,
      w.ctx.alpha,
      id,
      { scheduledStartAt: inHours(5), streamId: STREAM, confirm: true },
      deps(),
    );
    expect(view).toMatchObject({
      state: "scheduled",
      association: "bound",
      lifeCycleStatus: "ready",
      privacy: "private",
      hasLiveChat: true,
    });
    const b = api.broadcasts.get(view.youtubeBroadcastId!)!;
    expect(b).toMatchObject({
      title: "LIVE: Trigonometry doubts",
      boundStreamId: STREAM,
      privacy: "private",
    });
    // One per project; the approval is now in use.
    await expect(
      scheduleLiveClass(
        w.handle.db,
        w.ctx.alpha,
        id,
        { scheduledStartAt: inHours(6), streamId: STREAM, confirm: true },
        deps(),
      ),
    ).rejects.toMatchObject({ reason: "broadcast_exists" });
    await expect(
      reopenProject(w.handle.db, w.ctx.alpha, id),
    ).rejects.toMatchObject({ reason: "project_in_use" });
    // Other institutes see nothing.
    expect(await getLiveBroadcast(w.handle.db, w.ctx.beta, view.id)).toBeNull();
    expect(await listLiveBroadcasts(w.handle.db, w.ctx.beta)).toEqual([]);
    await expect(
      cancelLiveClass(
        w.handle.db,
        w.ctx.beta,
        view.id,
        { confirm: true },
        deps(),
      ),
    ).rejects.toMatchObject({ reason: "not_connected" });
  });

  it("reports a missing association, and fixes it by binding again", async () => {
    const id = await liveProject(w.ctx.alpha);
    api.bindSilentlyFails = true;
    const view = await scheduleLiveClass(
      w.handle.db,
      w.ctx.alpha,
      id,
      { scheduledStartAt: inHours(7), streamId: STREAM, confirm: true },
      deps(),
    );
    api.bindSilentlyFails = false;
    expect(view.association).toBe("missing");
    expect(
      await rebindLiveClass(
        w.handle.db,
        w.ctx.alpha,
        view.id,
        { streamId: STREAM },
        deps(),
      ),
    ).toBe("bound");
  });

  it("a YouTube refusal (live not enabled) marks it failed and a new try is allowed", async () => {
    const id = await liveProject(w.ctx.alpha);
    api.failNext("insertBroadcast", "forbidden_or_quota");
    await expect(
      scheduleLiveClass(
        w.handle.db,
        w.ctx.alpha,
        id,
        { scheduledStartAt: inHours(8), streamId: STREAM, confirm: true },
        deps(),
      ),
    ).rejects.toMatchObject({ reason: "live_not_enabled" });
    const again = await scheduleLiveClass(
      w.handle.db,
      w.ctx.alpha,
      id,
      { scheduledStartAt: inHours(8), streamId: STREAM, confirm: true },
      deps(),
    );
    expect(
      (
        await listLiveBroadcasts(w.handle.db, w.ctx.alpha, { projectId: id })
      ).map((b) => b.state),
    ).toEqual(["scheduled", "failed"]);
    expect(again.state).toBe("scheduled");
  });

  it("refuses when live classes are turned off", async () => {
    const id = await liveProject(w.ctx.alpha);
    await saveChannelSettings(w.handle.db, w.ctx.alpha, {
      shortsEnabled: true,
      longFormEnabled: true,
      liveEnabled: false,
      defaultVisibility: "private",
      topics: null,
    });
    await expect(
      scheduleLiveClass(
        w.handle.db,
        w.ctx.alpha,
        id,
        { scheduledStartAt: inHours(9), streamId: STREAM, confirm: true },
        deps(),
      ),
    ).rejects.toMatchObject({ reason: "live_disabled" });
    await saveChannelSettings(w.handle.db, w.ctx.alpha, {
      shortsEnabled: true,
      longFormEnabled: true,
      liveEnabled: true,
      defaultVisibility: "private",
      topics: null,
    });
  });
});

describe("34B state, changes and the thumbnail", () => {
  it("follows YouTube's state, reschedules and cancels only before it starts", async () => {
    const id = await liveProject(w.ctx.alpha);
    const view = await scheduleLiveClass(
      w.handle.db,
      w.ctx.alpha,
      id,
      { scheduledStartAt: inHours(1), streamId: STREAM, confirm: true },
      deps(),
    );
    await rescheduleLiveClass(
      w.handle.db,
      w.ctx.alpha,
      view.id,
      { scheduledStartAt: inHours(1.5), confirm: true },
      deps(),
    );
    expect(
      api.broadcasts.get(view.youtubeBroadcastId!)!.scheduledStartTime,
    ).toBe(
      (await getLiveBroadcast(
        w.handle.db,
        w.ctx.alpha,
        view.id,
      ))!.scheduledStartAt.toISOString(),
    );
    // The teacher starts streaming in OBS; YouTube says live.
    api.broadcasts.get(view.youtubeBroadcastId!)!.lifeCycleStatus = "live";
    await w.sql(
      "update carryon_live_broadcasts set last_synced_at = now() - interval '1 hour' where state = 'scheduled'",
    );
    expect(
      (await refreshUpcomingBroadcasts(w.handle.db, {}, deps())).checked,
    ).toBeGreaterThan(0);
    expect(
      (await getLiveBroadcast(w.handle.db, w.ctx.alpha, view.id))!
        .lifeCycleStatus,
    ).toBe("live");
    await expect(
      cancelLiveClass(
        w.handle.db,
        w.ctx.alpha,
        view.id,
        { confirm: true },
        deps(),
      ),
    ).rejects.toMatchObject({ reason: "broadcast_started" });
    await expect(
      rescheduleLiveClass(
        w.handle.db,
        w.ctx.alpha,
        view.id,
        { scheduledStartAt: inHours(3), confirm: true },
        deps(),
      ),
    ).rejects.toMatchObject({ reason: "broadcast_started" });
  });

  it("cancel deletes a broadcast that has not started and keeps the history", async () => {
    const id = await liveProject(w.ctx.alpha);
    const view = await scheduleLiveClass(
      w.handle.db,
      w.ctx.alpha,
      id,
      { scheduledStartAt: inHours(10), streamId: STREAM, confirm: true },
      deps(),
    );
    await expect(
      cancelLiveClass(
        w.handle.db,
        w.ctx.alpha,
        view.id,
        { confirm: false },
        deps(),
      ),
    ).rejects.toMatchObject({
      reason: "confirmation_required",
    });
    await cancelLiveClass(
      w.handle.db,
      w.ctx.alpha,
      view.id,
      { confirm: true },
      deps(),
    );
    expect(api.broadcasts.has(view.youtubeBroadcastId!)).toBe(false);
    expect(
      (await getLiveBroadcast(w.handle.db, w.ctx.alpha, view.id))!.state,
    ).toBe("cancelled");
    await expect(
      w.sql("delete from carryon_live_broadcasts where id = $1", [view.id]),
    ).rejects.toThrow(/never deleted/);
    // The approval is free again once nothing uses it.
    await reopenProject(w.handle.db, w.ctx.alpha, id);
  });

  it("the approved live thumbnail goes to the broadcast", async () => {
    const id = await liveProject(w.ctx.alpha);
    const view = await scheduleLiveClass(
      w.handle.db,
      w.ctx.alpha,
      id,
      { scheduledStartAt: inHours(11), streamId: STREAM, confirm: true },
      deps(),
    );
    const t = await uploadThumbnail(
      w.handle.db,
      w.ctx.alpha,
      id,
      { bytes: pngOf(1280, 720) },
      deps(),
    );
    await approveThumbnail(w.handle.db, w.ctx.alpha, t.id, [
      ...THUMBNAIL_CHECKLIST,
    ]);
    expect(
      await sendThumbnailToYouTube(w.handle.db, w.ctx.alpha, t.id, deps()),
    ).toEqual({
      youtubeId: view.youtubeBroadcastId,
    });
  });
});
