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
  checkUpload,
  completeYouTubeConnect,
  createProject,
  createWorkspace,
  generateMetadata,
  generateThumbnailBrief,
  generateThumbnailImage,
  getProject,
  listThumbnails,
  rejectThumbnail,
  saveBudget,
  sendThumbnailToYouTube,
  startUpload,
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
import { jpegOf, pngOf } from "../fixtures-images";
import { carryonWorld, type CarryonWorld } from "./carryon-setup";

/** Phase 33 acceptance tests: briefs, private versioned uploads, checklist approval, only the approved one goes out. */
let w: CarryonWorld;
const google = new MockYouTubeClient();
const api = new MockYouTubeApi();
const storage = new MockStorage("test-secret-for-thumbnails");
const ai = new MockTextProvider();
const ORIGIN = "http://alpha.localhost:3000";
const deps = (): ThumbnailDeps => ({
  client: google,
  keys: w.keys,
  api,
  storage,
  images: noThumbnailProvider,
});
const all = [...THUMBNAIL_CHECKLIST];

async function project(
  context: AccessContext,
  contentType: "long_form" | "short" = "long_form",
) {
  const { id } = await createProject(w.handle.db, context, {
    contentType,
    topic: "Photosynthesis",
    language: "en",
  });
  return id;
}

beforeAll(async () => {
  w = await carryonWorld("p33");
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

describe("33A brief, upload and versions", () => {
  it("writes a brief with the text provider and keeps it on the project", async () => {
    const id = await project(w.ctx.alpha);
    ai.answerNext("Headline: PHOTOSYNTHESIS <in 5 min>\nGreen leaf, sun rays.");
    const { brief } = await generateThumbnailBrief(
      w.handle.db,
      w.ctx.alpha,
      id,
      ai,
    );
    expect(brief).not.toMatch(/[<>]/);
    expect(
      (await getProject(w.handle.db, w.ctx.alpha, id))!.thumbnailBrief,
    ).toBe(brief);
    // No image provider: the brief is never turned into an image by the text model.
    await expect(
      generateThumbnailImage(w.handle.db, w.ctx.alpha, id, deps()),
    ).rejects.toMatchObject({ reason: "no_image_provider" });
  });

  it("keeps every version, private under the institute's prefix, with the brief it was made from", async () => {
    const id = await project(w.ctx.alpha);
    const a = await uploadThumbnail(
      w.handle.db,
      w.ctx.alpha,
      id,
      { bytes: pngOf(1280, 720) },
      deps(),
    );
    const b = await uploadThumbnail(
      w.handle.db,
      w.ctx.alpha,
      id,
      { bytes: jpegOf(1920, 1080), provider: "template" },
      deps(),
    );
    expect([a.version, b.version]).toEqual([1, 2]);
    const list = await listThumbnails(w.handle.db, w.ctx.alpha, id, deps());
    expect(list.map((t) => [t.version, t.width, t.provider])).toEqual([
      [2, 1920, "template"],
      [1, 1280, "manual"],
    ]);
    expect(list[0]!.previewUrl).toMatch(/expires=/);
    const keys = await w.sql<{ storage_key: string }>(
      "select storage_key from carryon_thumbnails where project_id = $1",
      [id],
    );
    for (const k of keys)
      expect(
        k.storage_key.startsWith(`tenants/${w.ids.alpha}/thumbnail/`),
      ).toBe(true);
    // Another institute sees nothing and cannot act on them.
    expect(await listThumbnails(w.handle.db, w.ctx.beta, id, deps())).toEqual(
      [],
    );
    await expect(
      approveThumbnail(w.handle.db, w.ctx.beta, a.id, all),
    ).rejects.toMatchObject({
      reason: "thumbnail_not_found",
    });
    await expect(
      uploadThumbnail(
        w.handle.db,
        w.ctx.beta,
        id,
        { bytes: pngOf(1280, 720) },
        deps(),
      ),
    ).rejects.toMatchObject({ reason: "project_not_found" });
    await expect(
      uploadThumbnail(
        w.handle.db,
        w.ctx.principal,
        id,
        { bytes: pngOf(1280, 720) },
        deps(),
      ),
    ).rejects.toThrow(AccessDeniedError);
  });

  it("rejects wrong types, sizes and shapes, and stores nothing for them", async () => {
    const id = await project(w.ctx.alpha);
    const cases: [Uint8Array, string][] = [
      [new TextEncoder().encode("%PDF-1.4 not an image"), "thumbnail_type"],
      [pngOf(400, 225), "thumbnail_too_small"],
      [pngOf(1000, 1000), "thumbnail_shape"],
      [new Uint8Array(), "thumbnail_empty"],
    ];
    for (const [bytes, reason] of cases)
      await expect(
        uploadThumbnail(w.handle.db, w.ctx.alpha, id, { bytes }, deps()),
      ).rejects.toMatchObject({ reason });
    const short = await project(w.ctx.alpha, "short");
    await expect(
      uploadThumbnail(
        w.handle.db,
        w.ctx.alpha,
        short,
        { bytes: pngOf(1280, 720) },
        deps(),
      ),
    ).rejects.toMatchObject({ reason: "thumbnail_shape" });
    expect(await listThumbnails(w.handle.db, w.ctx.alpha, id, deps())).toEqual(
      [],
    );
  });
});

describe("33B approval, checklist and sending", () => {
  it("approves only with the full checklist; a new approval replaces the old", async () => {
    const id = await project(w.ctx.alpha);
    const a = await uploadThumbnail(
      w.handle.db,
      w.ctx.alpha,
      id,
      { bytes: pngOf(1280, 720) },
      deps(),
    );
    const b = await uploadThumbnail(
      w.handle.db,
      w.ctx.alpha,
      id,
      { bytes: pngOf(1280, 720) },
      deps(),
    );
    await expect(
      approveThumbnail(w.handle.db, w.ctx.alpha, a.id, all.slice(1)),
    ).rejects.toMatchObject({ reason: "checklist_incomplete" });
    await approveThumbnail(w.handle.db, w.ctx.alpha, a.id, all);
    await approveThumbnail(w.handle.db, w.ctx.alpha, b.id, all);
    const states = (
      await listThumbnails(w.handle.db, w.ctx.alpha, id, deps())
    ).map((t) => t.state);
    expect(states).toEqual(["approved", "replaced"]);
    await expect(
      approveThumbnail(w.handle.db, w.ctx.alpha, a.id, all),
    ).rejects.toMatchObject({
      reason: "wrong_state",
    });
    const c = await uploadThumbnail(
      w.handle.db,
      w.ctx.alpha,
      id,
      { bytes: pngOf(1280, 720) },
      deps(),
    );
    await rejectThumbnail(w.handle.db, w.ctx.alpha, c.id);
    await expect(
      w.sql(
        "update carryon_thumbnails set state = 'approved', approved_at = now(), approved_by_user_id = created_by_user_id, checklist = $2 where id = $1",
        [c.id, all],
      ),
    ).rejects.toThrow(/cannot be approved again/);
    await expect(
      w.sql(
        "update carryon_thumbnails set storage_key = storage_key || 'x' where id = $1",
        [c.id],
      ),
    ).rejects.toThrow(/keeps its image/);
  });

  it("sends only the approved version, and only once the video exists", async () => {
    const id = await project(w.ctx.alpha);
    ai.answerNext(
      JSON.stringify({
        title: "Photosynthesis",
        description: "How plants make food.",
        tags: [],
        hashtags: [],
        playlists: [],
      }),
    );
    await generateMetadata(w.handle.db, w.ctx.alpha, id, ai);
    await submitForReview(w.handle.db, w.ctx.alpha, id);
    await approveMetadata(w.handle.db, w.ctx.alpha, id, 1);
    const draft = await uploadThumbnail(
      w.handle.db,
      w.ctx.alpha,
      id,
      { bytes: pngOf(1280, 720) },
      deps(),
    );
    await expect(
      sendThumbnailToYouTube(w.handle.db, w.ctx.alpha, draft.id, deps()),
    ).rejects.toMatchObject({
      reason: "thumbnail_not_approved",
    });
    await approveThumbnail(w.handle.db, w.ctx.alpha, draft.id, all);
    await expect(
      sendThumbnailToYouTube(w.handle.db, w.ctx.alpha, draft.id, deps()),
    ).rejects.toMatchObject({
      reason: "no_video_yet",
    });
    const s = await startUpload(
      w.handle.db,
      w.ctx.alpha,
      id,
      {
        fileName: "v.mp4",
        sizeBytes: 10,
        contentType: "video/mp4",
        origin: ORIGIN,
      },
      deps(),
    );
    const done = api.receive(s.sessionUri, { start: 0, end: 9, total: 10 }) as {
      videoId: string;
    };
    await checkUpload(
      w.handle.db,
      w.ctx.alpha,
      s.uploadId,
      { origin: ORIGIN },
      deps(),
    );
    expect(
      await sendThumbnailToYouTube(w.handle.db, w.ctx.alpha, draft.id, deps()),
    ).toEqual({
      youtubeId: done.videoId,
    });
    expect(api.thumbnails.get(done.videoId)).toEqual({
      size: 100,
      contentType: "image/png",
    });
    const [t] = await listThumbnails(w.handle.db, w.ctx.alpha, id, deps());
    expect(t).toMatchObject({
      youtubeStatus: "sent",
      youtubeTargetId: done.videoId,
    });
    // YouTube refusing is recorded and reported; the earlier success stands.
    api.failNext("setThumbnail", "forbidden_or_quota");
    await expect(
      sendThumbnailToYouTube(w.handle.db, w.ctx.alpha, draft.id, deps()),
    ).rejects.toMatchObject({
      reason: "youtube_unavailable",
    });
    const [after] = await listThumbnails(w.handle.db, w.ctx.alpha, id, deps());
    expect(after).toMatchObject({
      youtubeStatus: "sent",
      youtubeErrorCode: "forbidden_or_quota",
    });
  });
});
