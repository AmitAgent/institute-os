import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { MockTextProvider } from "@/integrations/ai-providers";
import {
  MockYouTubeApi,
  MockYouTubeClient,
  YOUTUBE_PUBLISH_SCOPES,
} from "@/integrations/youtube";
import {
  approveMetadata,
  attachExistingVideo,
  cancelUpload,
  checkUpload,
  completeYouTubeConnect,
  createProject,
  createWorkspace,
  generateMetadata,
  getYouTubeStatus,
  listUploads,
  refreshProcessingUploads,
  reopenProject,
  reportUploadProgress,
  saveBudget,
  startUpload,
  startYouTubeConnect,
  submitForReview,
  type PublishDeps,
} from "@/modules/ai-carryon";
import {
  AccessDeniedError,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { carryonWorld, type CarryonWorld } from "./carryon-setup";

/** Phase 32 acceptance tests: resumable upload sessions, resume, completion, idempotent retry, attach, processing. */
let w: CarryonWorld;
let google: MockYouTubeClient;
let api: MockYouTubeApi;
const deps = (): PublishDeps => ({ client: google, keys: w.keys, api });
const ORIGIN = "http://alpha.localhost:3000";
const ai = new MockTextProvider();
const file = {
  fileName: "lesson.mp4",
  sizeBytes: 1000,
  contentType: "video/mp4",
};

async function connect(context: AccessContext, publish: boolean) {
  const started = await startYouTubeConnect(
    w.handle.db,
    context,
    { origin: ORIGIN, publish },
    deps(),
  );
  const back = new URL(started.authorizationUrl);
  return completeYouTubeConnect(
    w.handle.db,
    context,
    {
      cookie: started.stateCookie,
      state: back.searchParams.get("state"),
      code: back.searchParams.get("code"),
      error: null,
    },
    deps(),
  );
}

async function approvedProject(
  context: AccessContext,
  contentType: "long_form" | "short" | "live" = "long_form",
) {
  const { id } = await createProject(w.handle.db, context, {
    contentType,
    topic: "Ohm's law",
    language: "en",
  });
  ai.answerNext(
    JSON.stringify({
      title: "Ohm's law in 10 minutes",
      description: "Voltage, current and resistance.",
      tags: ["ohm"],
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
  w = await carryonWorld("p32");
  google = new MockYouTubeClient();
  api = new MockYouTubeApi();
  for (const c of [w.ctx.alpha, w.ctx.beta]) {
    await createWorkspace(w.handle.db, c, { name: "W" });
    await saveBudget(w.handle.db, c, { monthlyLimitUsd: "5" });
  }
});
afterAll(async () => w?.close());

describe("32A publishing access and the upload session", () => {
  it("needs publishing access, added to the connected channel without disconnecting it", async () => {
    await connect(w.ctx.alpha, false);
    const id = await approvedProject(w.ctx.alpha);
    await expect(
      startUpload(
        w.handle.db,
        w.ctx.alpha,
        id,
        { ...file, origin: ORIGIN },
        deps(),
      ),
    ).rejects.toMatchObject({ reason: "publish_access_missing" });
    // Read-only connection again is refused; adding publishing access is allowed.
    await expect(connect(w.ctx.alpha, false)).rejects.toMatchObject({
      reason: "channel_exists",
    });
    await connect(w.ctx.alpha, true);
    const status = await getYouTubeStatus(w.handle.db, w.ctx.alpha, deps());
    expect(status.channel?.scopes).toEqual(
      expect.arrayContaining([...YOUTUBE_PUBLISH_SCOPES]),
    );
    expect(google.revoked.size).toBe(0);
    await connect(w.ctx.beta, true);
  });

  it("refuses an unapproved project, a live class, a non-video and someone without carryon.manage", async () => {
    const { id } = await createProject(w.handle.db, w.ctx.alpha, {
      contentType: "long_form",
      topic: "Not approved",
      language: "en",
    });
    const start = (projectId: string, over = {}) =>
      startUpload(
        w.handle.db,
        w.ctx.alpha,
        projectId,
        { ...file, origin: ORIGIN, ...over },
        deps(),
      );
    await expect(start(id)).rejects.toMatchObject({ reason: "not_approved" });
    await expect(
      start(await approvedProject(w.ctx.alpha, "live")),
    ).rejects.toMatchObject({
      reason: "wrong_content_type",
    });
    const ok = await approvedProject(w.ctx.alpha);
    await expect(start(ok, { contentType: "image/png" })).rejects.toThrow();
    await expect(start(ok, { sizeBytes: 0 })).rejects.toThrow();
    await expect(
      startUpload(
        w.handle.db,
        w.ctx.principal,
        ok,
        { ...file, origin: ORIGIN },
        deps(),
      ),
    ).rejects.toThrow(AccessDeniedError);
  });

  it("opens a session with the approved metadata, private, and stores the address encrypted", async () => {
    const id = await approvedProject(w.ctx.alpha);
    const s = await startUpload(
      w.handle.db,
      w.ctx.alpha,
      id,
      { ...file, origin: ORIGIN },
      deps(),
    );
    expect(s.sessionUri).toMatch(
      /^http:\/\/alpha\.localhost:3000\/api\/carryon\/mock-upload\//,
    );
    const session = [...api.sessions.values()].at(-1)!;
    expect(session.metadata).toMatchObject({
      title: "Ohm's law in 10 minutes",
      privacy: "private",
    });
    const [row] = await w.sql<{ session_encrypted: string }>(
      "select session_encrypted from carryon_uploads where id = $1",
      [s.uploadId],
    );
    expect(row!.session_encrypted).toMatch(/^v1\./);
    expect(row!.session_encrypted).not.toContain("mock-upload");
    // A second start for the same project is refused: one upload at a time.
    await expect(
      startUpload(
        w.handle.db,
        w.ctx.alpha,
        id,
        { ...file, origin: ORIGIN },
        deps(),
      ),
    ).rejects.toMatchObject({ reason: "upload_exists" });
    // Another institute cannot see or use it.
    await expect(
      checkUpload(
        w.handle.db,
        w.ctx.beta,
        s.uploadId,
        { origin: ORIGIN },
        deps(),
      ),
    ).rejects.toMatchObject({ reason: "upload_not_found" });
    expect(await listUploads(w.handle.db, w.ctx.beta, id)).toEqual([]);
    expect(
      JSON.stringify(await listUploads(w.handle.db, w.ctx.alpha, id)),
    ).not.toContain("mock-upload");
  });
});

describe("32B resume, completion and retry", () => {
  it("an interrupted upload resumes from what YouTube has and completes once", async () => {
    const id = await approvedProject(w.ctx.alpha);
    const s = await startUpload(
      w.handle.db,
      w.ctx.alpha,
      id,
      { ...file, origin: ORIGIN },
      deps(),
    );
    api.receive(s.sessionUri, { start: 0, end: 399, total: 1000 });
    await reportUploadProgress(w.handle.db, w.ctx.alpha, s.uploadId, 400);
    // The connection drops; the browser asks where to carry on.
    const resumed = await checkUpload(
      w.handle.db,
      w.ctx.alpha,
      s.uploadId,
      { origin: ORIGIN },
      deps(),
    );
    expect(resumed).toMatchObject({
      state: "uploading",
      session: { sessionUri: s.sessionUri, received: 400 },
    });
    const videosBefore = api.videos.size;
    api.receive(s.sessionUri, { start: 400, end: 999, total: 1000 });
    const done = await checkUpload(
      w.handle.db,
      w.ctx.alpha,
      s.uploadId,
      { origin: ORIGIN },
      deps(),
    );
    expect(done.state).toBe("processing");
    // Asking again (a double click, a second tab) changes nothing and creates nothing.
    expect(
      await checkUpload(
        w.handle.db,
        w.ctx.alpha,
        s.uploadId,
        { origin: ORIGIN },
        deps(),
      ),
    ).toEqual(done);
    expect(api.videos.size).toBe(videosBefore + 1);
    const [row] = await w.sql<{ session_encrypted: string | null }>(
      "select session_encrypted from carryon_uploads where id = $1",
      [s.uploadId],
    );
    expect(row!.session_encrypted).toBeNull();
    // Its approval can no longer be taken back.
    await expect(
      reopenProject(w.handle.db, w.ctx.alpha, id),
    ).rejects.toMatchObject({
      reason: "project_in_use",
    });
  });

  it("a retry after the session expired opens one new session and never a second video", async () => {
    const id = await approvedProject(w.ctx.alpha);
    const s = await startUpload(
      w.handle.db,
      w.ctx.alpha,
      id,
      { ...file, origin: ORIGIN },
      deps(),
    );
    api.receive(s.sessionUri, { start: 0, end: 499, total: 1000 });
    api.expire(s.sessionUri);
    const videosBefore = api.videos.size;
    const retry = await checkUpload(
      w.handle.db,
      w.ctx.alpha,
      s.uploadId,
      { origin: ORIGIN },
      deps(),
    );
    expect(retry.state).toBe("uploading");
    const next = retry.state === "uploading" ? retry.session : null;
    expect(next!.sessionUri).not.toBe(s.sessionUri);
    expect(next!.received).toBe(0);
    api.receive(next!.sessionUri, { start: 0, end: 999, total: 1000 });
    await checkUpload(
      w.handle.db,
      w.ctx.alpha,
      s.uploadId,
      { origin: ORIGIN },
      deps(),
    );
    expect(api.videos.size).toBe(videosBefore + 1);
    const [row] = await w.sql<{ sessions_opened: number; state: string }>(
      "select sessions_opened, state from carryon_uploads where id = $1",
      [s.uploadId],
    );
    expect(row).toEqual({ sessions_opened: 2, state: "processing" });
  });

  it("YouTube being down changes nothing; a failed session start can be started again", async () => {
    const id = await approvedProject(w.ctx.alpha);
    api.failNext("startUpload", "provider_error", true);
    await expect(
      startUpload(
        w.handle.db,
        w.ctx.alpha,
        id,
        { ...file, origin: ORIGIN },
        deps(),
      ),
    ).rejects.toMatchObject({ reason: "youtube_unavailable" });
    const s = await startUpload(
      w.handle.db,
      w.ctx.alpha,
      id,
      { ...file, origin: ORIGIN },
      deps(),
    );
    api.failNext("uploadStatus", "network", true);
    await expect(
      checkUpload(
        w.handle.db,
        w.ctx.alpha,
        s.uploadId,
        { origin: ORIGIN },
        deps(),
      ),
    ).rejects.toMatchObject({ reason: "youtube_unavailable" });
    expect(
      (await listUploads(w.handle.db, w.ctx.alpha, id)).map((u) => u.state),
    ).toEqual(["uploading", "failed"]);
  });

  it("cancel records the video instead when the last byte already arrived", async () => {
    const id = await approvedProject(w.ctx.alpha);
    const s = await startUpload(
      w.handle.db,
      w.ctx.alpha,
      id,
      { ...file, origin: ORIGIN },
      deps(),
    );
    api.receive(s.sessionUri, { start: 0, end: 999, total: 1000 });
    expect(
      (await cancelUpload(w.handle.db, w.ctx.alpha, s.uploadId, deps())).state,
    ).toBe("processing");
    const id2 = await approvedProject(w.ctx.alpha);
    const s2 = await startUpload(
      w.handle.db,
      w.ctx.alpha,
      id2,
      { ...file, origin: ORIGIN },
      deps(),
    );
    expect(
      (await cancelUpload(w.handle.db, w.ctx.alpha, s2.uploadId, deps())).state,
    ).toBe("cancelled");
    await expect(
      w.sql("update carryon_uploads set state = 'uploading' where id = $1", [
        s2.uploadId,
      ]),
    ).rejects.toThrow(/cannot change/);
  });

  it("processing status follows YouTube, from the cron sweep too", async () => {
    const id = await approvedProject(w.ctx.alpha);
    const s = await startUpload(
      w.handle.db,
      w.ctx.alpha,
      id,
      { ...file, origin: ORIGIN },
      deps(),
    );
    const done = api.receive(s.sessionUri, { start: 0, end: 999, total: 1000 });
    await checkUpload(
      w.handle.db,
      w.ctx.alpha,
      s.uploadId,
      { origin: ORIGIN },
      deps(),
    );
    api.videos.get((done as { videoId: string }).videoId)!.uploadStatus =
      "processed";
    await w.sql(
      "update carryon_uploads set last_checked_at = now() - interval '1 hour' where state = 'processing'",
    );
    const swept = await refreshProcessingUploads(w.handle.db, {}, deps());
    expect(swept.checked).toBeGreaterThan(0);
    const [u] = await listUploads(w.handle.db, w.ctx.alpha, id);
    expect(u).toMatchObject({ state: "ready", youtubeStatus: "processed" });
  });
});

describe("32B attach an existing video", () => {
  it("attaches a Studio upload from this channel only, once", async () => {
    const id = await approvedProject(w.ctx.alpha);
    api.addVideo({ id: "abcdefghijk" });
    api.addVideo({ id: "otherchanne", channelId: "UCsomeoneelse000000001" });
    await expect(
      attachExistingVideo(
        w.handle.db,
        w.ctx.alpha,
        id,
        { video: "not a link" },
        deps(),
      ),
    ).rejects.toMatchObject({ reason: "video_not_found" });
    await expect(
      attachExistingVideo(
        w.handle.db,
        w.ctx.alpha,
        id,
        { video: "https://youtu.be/otherchanne" },
        deps(),
      ),
    ).rejects.toMatchObject({ reason: "video_not_on_channel" });
    const attached = await attachExistingVideo(
      w.handle.db,
      w.ctx.alpha,
      id,
      { video: "https://www.youtube.com/watch?v=abcdefghijk&t=3" },
      deps(),
    );
    expect(attached.state).toBe("ready");
    const id2 = await approvedProject(w.ctx.alpha);
    await expect(
      attachExistingVideo(
        w.handle.db,
        w.ctx.alpha,
        id2,
        { video: "abcdefghijk" },
        deps(),
      ),
    ).rejects.toMatchObject({ reason: "video_in_use" });
  });
});
