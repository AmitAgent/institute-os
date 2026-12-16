import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { MockTextProvider } from "@/integrations/ai-providers";
import { MockStorage } from "@/integrations/storage/mock";
import { MockYouTubeApi, MockYouTubeClient } from "@/integrations/youtube";
import {
  addShortCandidate,
  approveMetadata,
  approveTranscript,
  claimRenderJob,
  completeRenderJob,
  completeYouTubeConnect,
  confirmRecording,
  createProject,
  createWorkspace,
  dismissShortCandidate,
  failRenderJob,
  generateMetadata,
  listShorts,
  requestShortRender,
  reviewShortRender,
  saveBudget,
  selectShortCandidate,
  startRecordingUpload,
  startYouTubeConnect,
  submitForReview,
  suggestShortCandidates,
  uploadApprovedShort,
  uploadTranscript,
  type ShortsDeps,
} from "@/modules/ai-carryon";
import {
  AccessDeniedError,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { carryonWorld, type CarryonWorld } from "./carryon-setup";

/**
 * Phase 37 acceptance tests: candidates only from approved transcripts, exclusive and idempotent render jobs bound to
 * a lease, other institutes kept out, and no upload until a person approved the preview.
 */
let w: CarryonWorld;
const google = new MockYouTubeClient();
const api = new MockYouTubeApi();
const ai = new MockTextProvider();
const storage = new MockStorage("test-secret-for-shorts");
const deps = (): ShortsDeps => ({ client: google, keys: w.keys, api, storage });

const VTT = ["WEBVTT", ""]
  .concat(
    Array.from({ length: 12 }, (_, i) => {
      const t = (s: number) =>
        `00:${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}.000`;
      return `${t(i * 15)} --> ${t(i * 15 + 12)}\nPart ${i}: sine and cosine explained step ${i}.\n`;
    }),
  )
  .join("\n");

let lecture: string;

/** Puts bytes behind a signed upload link exactly as a browser or the worker would. */
function putTo(url: string, bytes: Uint8Array) {
  expect(storage.receive(new URL(url, "http://x").searchParams, bytes)).toBe(
    true,
  );
}

async function approveShortProject(context: AccessContext, projectId: string) {
  ai.answerNext(
    JSON.stringify({
      title: "Sine in 30 seconds",
      description: "A quick trick.",
      tags: [],
      hashtags: [],
      playlists: [],
    }),
  );
  await generateMetadata(w.handle.db, context, projectId, ai);
  await submitForReview(w.handle.db, context, projectId);
  await approveMetadata(w.handle.db, context, projectId, 1);
}

beforeAll(async () => {
  w = await carryonWorld("p37");
  for (const c of [w.ctx.alpha, w.ctx.beta]) {
    await createWorkspace(w.handle.db, c, { name: "W" });
    await saveBudget(w.handle.db, c, { monthlyLimitUsd: "5" });
  }
  const started = await startYouTubeConnect(
    w.handle.db,
    w.ctx.alpha,
    { origin: "http://alpha.localhost:3000", publish: true },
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
  lecture = (
    await createProject(w.handle.db, w.ctx.alpha, {
      contentType: "long_form",
      topic: "Trigonometry",
      language: "en",
    })
  ).id;
});
afterAll(async () => w?.close());

describe("37A.1 candidates", () => {
  it("come only from an approved transcript", async () => {
    await expect(
      suggestShortCandidates(w.handle.db, w.ctx.alpha, lecture, ai),
    ).rejects.toMatchObject({
      reason: "transcript_not_approved",
    });
    const { id } = await uploadTranscript(w.handle.db, w.ctx.alpha, lecture, {
      text: VTT,
    });
    await expect(
      addShortCandidate(w.handle.db, w.ctx.alpha, lecture, {
        start: 1,
        end: 2,
        title: "x",
      }),
    ).rejects.toMatchObject({ reason: "transcript_not_approved" });
    await approveTranscript(w.handle.db, w.ctx.alpha, id);
    ai.answerNext(
      JSON.stringify({
        candidates: [
          { start: 1, end: 2, title: "Sine trick", reason: "Self-contained" },
          { start: 2, end: 3, title: "Overlap" },
          { start: 5, end: 6, title: "Cos trick" },
        ],
      }),
    );
    expect(
      await suggestShortCandidates(w.handle.db, w.ctx.alpha, lecture, ai),
    ).toEqual({ created: 2, dropped: 1 });
    await expect(
      addShortCandidate(w.handle.db, w.ctx.alpha, lecture, {
        start: 3,
        end: 2,
        title: "Backwards",
      }),
    ).rejects.toMatchObject({ reason: "bad_clip" });
    await addShortCandidate(w.handle.db, w.ctx.alpha, lecture, {
      start: 8,
      end: 9,
      title: "Manual pick",
    });
    const { candidates } = await listShorts(
      w.handle.db,
      w.ctx.alpha,
      lecture,
      deps(),
    );
    expect(
      candidates.map((c) => [c.title, c.startMs, c.endMs, c.state]),
    ).toEqual([
      ["Sine trick", 15000, 42000, "suggested"],
      ["Cos trick", 75000, 102000, "suggested"],
      ["Manual pick", 120000, 147000, "suggested"],
    ]);
    expect(
      (await listShorts(w.handle.db, w.ctx.beta, lecture, deps())).candidates,
    ).toEqual([]);
    await expect(
      suggestShortCandidates(w.handle.db, w.ctx.principal, lecture, ai),
    ).rejects.toThrow(AccessDeniedError);
  });
});

describe("37A.2 / 37B jobs, preview, approval, upload", () => {
  let candidateId: string;
  let shortProjectId: string;
  let jobId: string;

  it("selecting makes a Short project; rendering needs the recording in storage", async () => {
    const { candidates } = await listShorts(
      w.handle.db,
      w.ctx.alpha,
      lecture,
      deps(),
    );
    candidateId = candidates[0]!.id;
    await dismissShortCandidate(w.handle.db, w.ctx.alpha, candidates[1]!.id);
    await expect(
      requestShortRender(w.handle.db, w.ctx.alpha, candidates[1]!.id),
    ).rejects.toMatchObject({
      reason: "wrong_state",
    });
    ({ shortProjectId } = await selectShortCandidate(
      w.handle.db,
      w.ctx.alpha,
      candidateId,
    ));
    const [project] = await w.sql<{ content_type: string; topic: string }>(
      "select content_type, topic from carryon_content_projects where id = $1",
      [shortProjectId],
    );
    expect(project).toEqual({ content_type: "short", topic: "Sine trick" });
    await expect(
      requestShortRender(w.handle.db, w.ctx.alpha, candidateId),
    ).rejects.toMatchObject({
      reason: "recording_missing",
    });

    const rec = await startRecordingUpload(
      w.handle.db,
      w.ctx.alpha,
      lecture,
      { fileName: "lecture.mp4", sizeBytes: 5, contentType: "video/mp4" },
      deps(),
    );
    expect(new URL(rec.uploadUrl, "http://x").searchParams.get("key")).toMatch(
      new RegExp(`^tenants/${w.ctx.alpha.tenantId}/recording/`),
    );
    await expect(
      confirmRecording(w.handle.db, w.ctx.alpha, rec.recordingId, deps()),
    ).rejects.toMatchObject({
      reason: "recording_missing",
    });
    putTo(rec.uploadUrl, new Uint8Array([1, 2, 3, 4, 5]));
    expect(
      await confirmRecording(w.handle.db, w.ctx.alpha, rec.recordingId, deps()),
    ).toBe("ready");
  });

  it("render requests are idempotent and a claim is exclusive and bound to its lease", async () => {
    const first = await requestShortRender(
      w.handle.db,
      w.ctx.alpha,
      candidateId,
    );
    const again = await requestShortRender(
      w.handle.db,
      w.ctx.alpha,
      candidateId,
    );
    expect(first.created).toBe(true);
    expect(again).toEqual({ jobId: first.jobId, created: false });
    jobId = first.jobId;

    const [a, b] = await Promise.all([
      claimRenderJob(w.handle.db, deps()),
      claimRenderJob(w.handle.db, deps()),
    ]);
    const claims = [a, b].filter(Boolean);
    expect(claims).toHaveLength(1);
    const claim = claims[0]!;
    expect(claim).toMatchObject({
      jobId,
      startMs: 15000,
      endMs: 42000,
      width: 1080,
      height: 1920,
    });
    expect(claim.captions).toContain("Part 1: sine and cosine");
    expect(
      new URL(claim.outputUrl, "http://x").searchParams.get("key"),
    ).toMatch(new RegExp(`^tenants/${w.ctx.alpha.tenantId}/short/`));
    // A wrong lease, or a lease for another job, gets nothing.
    const report = {
      width: 1080,
      height: 1920,
      durationMs: 27000,
      burnedIn: false,
    };
    expect(
      await completeRenderJob(
        w.handle.db,
        jobId,
        "x".repeat(43),
        report,
        deps(),
      ),
    ).toBe("unknown");
    expect(await failRenderJob(w.handle.db, jobId, "y".repeat(43), "x")).toBe(
      false,
    );
    // A failure puts it back in the queue for another try.
    expect(
      await failRenderJob(w.handle.db, jobId, claim.lease, "ffmpeg_failed"),
    ).toBe(true);
    const retry = (await claimRenderJob(w.handle.db, deps()))!;
    expect(retry.jobId).toBe(jobId);
    expect(retry.lease).not.toBe(claim.lease);
    expect(
      await completeRenderJob(w.handle.db, jobId, claim.lease, report, deps()),
    ).toBe("unknown");
    // Claimed and finished: the clip must really be in storage, at 9:16, of the right length.
    expect(
      await completeRenderJob(w.handle.db, jobId, retry.lease, report, deps()),
    ).toBe("rejected");
  });

  it("nothing is uploaded until the preview is approved", async () => {
    const { jobId: next } = await requestShortRender(
      w.handle.db,
      w.ctx.alpha,
      candidateId,
    );
    expect(next).not.toBe(jobId);
    jobId = next;
    const claim = (await claimRenderJob(w.handle.db, deps()))!;
    putTo(claim.outputUrl, new Uint8Array(4096).fill(7));
    expect(
      await completeRenderJob(
        w.handle.db,
        jobId,
        claim.lease,
        { width: 1080, height: 1920, durationMs: 26900, burnedIn: false },
        deps(),
      ),
    ).toBe("accepted");
    expect(await claimRenderJob(w.handle.db, deps())).toBeNull();

    const view = (await listShorts(w.handle.db, w.ctx.alpha, lecture, deps()))
      .candidates[0]!.renders[0]!;
    expect(view).toMatchObject({
      state: "succeeded",
      review: null,
      burnedIn: false,
    });
    expect(view.previewUrl).toMatch(/^\/api\/storage\/mock\?/);

    await expect(
      uploadApprovedShort(w.handle.db, w.ctx.alpha, jobId, deps()),
    ).rejects.toMatchObject({
      reason: "render_not_approved",
    });
    await expect(
      reviewShortRender(w.handle.db, w.ctx.beta, jobId, "approve"),
    ).rejects.toMatchObject({
      reason: "render_not_found",
    });
    await reviewShortRender(w.handle.db, w.ctx.alpha, jobId, "approve");
    // The Short's own details must be approved too.
    await expect(
      uploadApprovedShort(w.handle.db, w.ctx.alpha, jobId, deps()),
    ).rejects.toMatchObject({
      reason: "not_approved",
    });
    await approveShortProject(w.ctx.alpha, shortProjectId);
    const sent = await uploadApprovedShort(
      w.handle.db,
      w.ctx.alpha,
      jobId,
      deps(),
    );
    expect(sent.youtubeVideoId).toMatch(/^[A-Za-z0-9_-]{11}$/);
    const [upload] = await w.sql<{
      source: string;
      state: string;
      project_id: string;
    }>("select source, state, project_id from carryon_uploads where id = $1", [
      sent.uploadId,
    ]);
    expect(upload).toEqual({
      source: "rendered",
      state: "processing",
      project_id: shortProjectId,
    });
    await expect(
      uploadApprovedShort(w.handle.db, w.ctx.alpha, jobId, deps()),
    ).rejects.toMatchObject({
      reason: "upload_exists",
    });
    await expect(
      w.sql("delete from carryon_render_jobs where id = $1", [jobId]),
    ).rejects.toThrow(/never deleted/);
  });
});
