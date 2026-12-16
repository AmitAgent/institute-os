import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("server-only", () => ({}));
import { MockTextProvider } from "@/integrations/ai-providers";
import { MockStorage } from "@/integrations/storage/mock";
import { MockYouTubeApi, MockYouTubeClient } from "@/integrations/youtube";
import {
  approveMetadata,
  approveTranscript,
  attachExistingVideo,
  attemptCaptionTranscript,
  CAPTION_RETRY_MINUTES,
  completeYouTubeConnect,
  createProject,
  createWorkspace,
  decideLearningDraft,
  discardTranscript,
  generateLearningDraft,
  generateMetadata,
  listLearningDrafts,
  listTranscripts,
  refreshWaitingTranscripts,
  requestCaptionTranscript,
  saveBudget,
  startYouTubeConnect,
  submitForReview,
  uploadTranscript,
  type PublishDeps,
} from "@/modules/ai-carryon";
import {
  createAcademicYear,
  createSchoolClass,
  createSchoolSection,
} from "@/modules/academics-school";
import { shiftDay } from "@/modules/attendance";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import { sendCarryonDraftToLibrary } from "@/modules/learning/carryon-link";
import {
  createBranch,
  createProgram,
  offerProgramAtBranch,
} from "@/modules/organisation";
import { institutionToday } from "@/modules/staff";
import { carryonWorld, type CarryonWorld } from "./carryon-setup";

/**
 * Phase 36 acceptance tests: captions retried while not ready, uploaded transcripts, approval before drafts, every
 * claim sourced, owner-only, and the explicit link that makes an UNPUBLISHED library item.
 */
let w: CarryonWorld;
const google = new MockYouTubeClient();
const api = new MockYouTubeApi();
const ai = new MockTextProvider();
const storage = new MockStorage("test-secret-for-learning");
const deps = (): PublishDeps => ({ client: google, keys: w.keys, api });

const VTT = `WEBVTT

00:00:00.000 --> 00:00:04.000
Namaste students, today we study trigonometric ratios.

00:00:15.000 --> 00:00:20.000
Sine of an angle is opposite side over hypotenuse.

00:00:31.000 --> 00:00:36.000
Sin 90 degrees equals 1 because opposite equals hypotenuse.

00:00:48.000 --> 00:00:53.000
Cos of an angle is adjacent side over hypotenuse.

00:01:05.000 --> 00:01:10.000
Remember sin squared plus cos squared equals one.
`;

const notesAnswer = JSON.stringify({
  title: "Trigonometric ratios",
  sections: [
    {
      heading: "Ratios",
      points: [
        { text: "Sine is opposite over hypotenuse.", sources: [1] },
        { text: "Cos is adjacent over hypotenuse.", sources: [3] },
        { text: "Tan is used in navigation.", sources: [] },
        { text: "Made-up line reference.", sources: [99] },
      ],
    },
  ],
});

async function videoProject(label: string) {
  const { id } = await createProject(w.handle.db, w.ctx.alpha, {
    contentType: "long_form",
    topic: `Trigonometry ${label}`,
    language: "en",
  });
  ai.answerNext(
    JSON.stringify({
      title: "Trig",
      description: "Ratios.",
      tags: [],
      hashtags: [],
      playlists: [],
    }),
  );
  await generateMetadata(w.handle.db, w.ctx.alpha, id, ai);
  await submitForReview(w.handle.db, w.ctx.alpha, id);
  await approveMetadata(w.handle.db, w.ctx.alpha, id, 1);
  const videoId = `vid${label.padEnd(8, "x")}`.slice(0, 11);
  api.addVideo({ id: videoId, title: "Trig" });
  await attachExistingVideo(
    w.handle.db,
    w.ctx.alpha,
    id,
    { video: videoId },
    deps(),
  );
  return { id, videoId };
}

beforeAll(async () => {
  w = await carryonWorld("p36");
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
});
beforeEach(() => ai.reset());
afterAll(async () => w?.close());

describe("36A.1 transcripts", () => {
  it("waits while YouTube has no captions, retries on the cron, then stores them", async () => {
    const { id, videoId } = await videoProject("a");
    const started = await requestCaptionTranscript(
      w.handle.db,
      w.ctx.alpha,
      id,
      deps(),
    );
    expect(started.state).toBe("waiting");
    let [t] = await listTranscripts(w.handle.db, w.ctx.alpha, id);
    expect(t).toMatchObject({ attempts: 1, errorCode: "not_available" });
    expect(t!.nextAttemptAt!.getTime()).toBeGreaterThan(
      Date.now() + (CAPTION_RETRY_MINUTES[0]! - 1) * 60_000,
    );
    // Not due yet: the cron leaves it alone.
    expect(await refreshWaitingTranscripts(w.handle.db, {}, deps())).toEqual({
      checked: 0,
      ready: 0,
    });
    api.addCaptions(
      videoId,
      "WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nhello\n",
      { language: "hi", trackKind: "standard" },
    );
    api.addCaptions(videoId, VTT, { language: "en", trackKind: "asr" });
    api.addCaptions(videoId, VTT, {
      language: "en",
      trackKind: "standard",
      isDraft: true,
    });
    await w.sql(
      "update carryon_transcripts set next_attempt_at = now() - interval '1 minute' where id = $1",
      [started.id],
    );
    expect(await refreshWaitingTranscripts(w.handle.db, {}, deps())).toEqual({
      checked: 1,
      ready: 1,
    });
    [t] = await listTranscripts(w.handle.db, w.ctx.alpha, id);
    // The project's language wins over a teacher-made track in another language; drafts are never used.
    expect(t).toMatchObject({
      state: "ready",
      language: "en",
      trackKind: "asr",
      approved: false,
    });
    expect(t!.segments[0]).toMatchObject({
      s: 0,
      t: "Namaste students, today we study trigonometric ratios.",
    });
    await expect(
      requestCaptionTranscript(w.handle.db, w.ctx.alpha, id, deps()),
    ).rejects.toMatchObject({ reason: "transcript_exists" });
    await expect(
      w.sql("update carryon_transcripts set segments = '[]' where id = $1", [
        started.id,
      ]),
    ).rejects.toThrow(/keeps its text/);
  });

  it("gives up after the last wait, and needs a video first", async () => {
    const { id } = await videoProject("b");
    const { id: tid } = await requestCaptionTranscript(
      w.handle.db,
      w.ctx.alpha,
      id,
      deps(),
    );
    for (let i = 1; i < CAPTION_RETRY_MINUTES.length; i += 1) {
      await w.sql(
        "update carryon_transcripts set next_attempt_at = now() - interval '1 minute' where id = $1",
        [tid],
      );
      await attemptCaptionTranscript(
        w.handle.db,
        w.ctx.alpha.tenantId,
        tid,
        deps(),
      );
    }
    expect(
      (await listTranscripts(w.handle.db, w.ctx.alpha, id))[0],
    ).toMatchObject({
      state: "failed",
      errorCode: "not_available",
    });
    const bare = await createProject(w.handle.db, w.ctx.alpha, {
      contentType: "long_form",
      topic: "x",
      language: "en",
    });
    await expect(
      requestCaptionTranscript(w.handle.db, w.ctx.alpha, bare.id, deps()),
    ).rejects.toMatchObject({
      reason: "no_video_yet",
    });
  });

  it("accepts an uploaded caption file and refuses junk; other institutes and principals see nothing", async () => {
    const { id } = await createProject(w.handle.db, w.ctx.alpha, {
      contentType: "long_form",
      topic: "Upload",
      language: "en",
    });
    await expect(
      uploadTranscript(w.handle.db, w.ctx.alpha, id, { text: "not captions" }),
    ).rejects.toMatchObject({
      reason: "captions_unreadable",
    });
    const srt =
      "1\n00:00:01,000 --> 00:00:03,500\nHello class\n\n2\n00:00:20,000 --> 00:00:22,000\n<b>Bold</b> line\n";
    expect(
      await uploadTranscript(w.handle.db, w.ctx.alpha, id, { text: srt }),
    ).toMatchObject({ segments: 2 });
    expect(
      (await listTranscripts(w.handle.db, w.ctx.alpha, id))[0]!.segments[1]!.t,
    ).toBe("Bold line");
    expect(await listTranscripts(w.handle.db, w.ctx.beta, id)).toEqual([]);
    await expect(
      uploadTranscript(w.handle.db, w.ctx.principal, id, { text: srt }),
    ).rejects.toThrow(AccessDeniedError);
    await expect(
      uploadTranscript(w.handle.db, w.ctx.beta, id, { text: srt }),
    ).rejects.toMatchObject({
      reason: "project_not_found",
    });
  });
});

describe("36A.2 / 36B learning drafts", () => {
  let projectId: string;
  let transcriptId: string;
  beforeAll(async () => {
    const p = await createProject(w.handle.db, w.ctx.alpha, {
      contentType: "long_form",
      topic: "Trig ratios",
      language: "en",
    });
    projectId = p.id;
    transcriptId = (
      await uploadTranscript(w.handle.db, w.ctx.alpha, projectId, { text: VTT })
    ).id;
  });

  it("needs an approved transcript", async () => {
    await expect(
      generateLearningDraft(w.handle.db, w.ctx.alpha, projectId, "notes", ai),
    ).rejects.toMatchObject({
      reason: "transcript_not_approved",
    });
    expect(ai.calls).toHaveLength(0);
    await approveTranscript(w.handle.db, w.ctx.alpha, transcriptId);
  });

  it("keeps only sourced claims and refuses an answer with none", async () => {
    ai.answerNext(notesAnswer);
    const made = await generateLearningDraft(
      w.handle.db,
      w.ctx.alpha,
      projectId,
      "notes",
      ai,
    );
    expect(made).toMatchObject({ version: 1, dropped: 2 });
    expect(ai.calls[0]!.prompt).toContain("[2] 00:31 Sin 90 degrees equals 1");
    const [draft] = await listLearningDrafts(
      w.handle.db,
      w.ctx.alpha,
      projectId,
    );
    expect(draft).toMatchObject({
      kind: "notes",
      state: "needs_review",
      droppedClaims: 2,
    });
    expect(JSON.stringify(draft!.content)).not.toMatch(/navigation|Made-up/);

    ai.answerNext(
      JSON.stringify({
        title: "x",
        sections: [{ heading: "h", points: [{ text: "no source" }] }],
      }),
    );
    await expect(
      generateLearningDraft(w.handle.db, w.ctx.alpha, projectId, "notes", ai),
    ).rejects.toMatchObject({
      reason: "ai_output_invalid",
    });
  });

  it("chapters start at 00:00, ascend at least 10 seconds apart; quizzes need four options and a source", async () => {
    ai.answerNext(
      JSON.stringify({
        chapters: [
          { segment: 0, title: "Intro" },
          { segment: 1, title: "Sine" },
          { segment: 1, title: "Duplicate" },
          { segment: 3, title: "Cos" },
          { segment: 4, title: "Identity" },
        ],
      }),
    );
    await generateLearningDraft(
      w.handle.db,
      w.ctx.alpha,
      projectId,
      "chapters",
      ai,
    );
    ai.answerNext(
      JSON.stringify({
        questions: [
          {
            question: "sin 90?",
            options: ["0", "1", "2", "-1"],
            answer: 1,
            explanation: "Opposite equals hypotenuse.",
            sources: [2],
          },
          {
            question: "Unsourced?",
            options: ["a", "b", "c", "d"],
            answer: 0,
            explanation: "x",
            sources: [],
          },
          {
            question: "Three options?",
            options: ["a", "b", "c"],
            answer: 0,
            explanation: "x",
            sources: [1],
          },
        ],
      }),
    );
    await generateLearningDraft(
      w.handle.db,
      w.ctx.alpha,
      projectId,
      "quiz",
      ai,
    );
    const drafts = await listLearningDrafts(
      w.handle.db,
      w.ctx.alpha,
      projectId,
    );
    const chapters = drafts.find((d) => d.kind === "chapters")!;
    expect(
      (
        chapters.content as { chapters: { startMs: number; title: string }[] }
      ).chapters.map((c) => [c.startMs, c.title]),
    ).toEqual([
      [0, "Intro"],
      [15000, "Sine"],
      [48000, "Cos"],
      [65000, "Identity"],
    ]);
    const quiz = drafts.find((d) => d.kind === "quiz")!;
    expect(quiz.droppedClaims).toBe(2);
  });

  it("reaches the learning library only when approved, through the explicit link, as an unpublished item", async () => {
    const drafts = await listLearningDrafts(
      w.handle.db,
      w.ctx.alpha,
      projectId,
    );
    const notes = drafts.find((d) => d.kind === "notes")!;
    const quiz = drafts.find((d) => d.kind === "quiz")!;

    // A class to give it to.
    const owner = w.ctx.alpha;
    const today = await institutionToday(w.handle.db, owner.tenantId);
    const branch = (
      await createBranch(w.handle.db, owner, { code: "main", name: "Main" })
    ).id;
    const program = (
      await createProgram(w.handle.db, owner, {
        code: "school",
        name: "School",
        academicModel: "school",
      })
    ).id;
    const pair = (
      await offerProgramAtBranch(w.handle.db, owner, {
        branchId: branch,
        programId: program,
      })
    ).id;
    const year = (
      await createAcademicYear(w.handle.db, owner, {
        name: "Now",
        startsOn: shiftDay(today, -30),
        endsOn: shiftDay(today, 300),
      })
    ).id;
    const classId = (
      await createSchoolClass(w.handle.db, owner, {
        branchProgramId: pair,
        name: "Class 10",
      })
    ).id;
    const section = (
      await createSchoolSection(w.handle.db, owner, {
        classId,
        academicYearId: year,
        name: "A",
      })
    ).id;
    const groupKey = `section:${section}`;

    await expect(
      sendCarryonDraftToLibrary(w.handle.db, storage, owner, {
        draftId: notes.id,
        groupKey,
      }),
    ).rejects.toMatchObject({ reason: "learning_not_approved" });
    await expect(
      decideLearningDraft(w.handle.db, w.ctx.principal, notes.id, "approve"),
    ).rejects.toThrow(AccessDeniedError);
    await decideLearningDraft(w.handle.db, owner, notes.id, "approve");
    await decideLearningDraft(w.handle.db, owner, quiz.id, "approve");
    await expect(
      decideLearningDraft(w.handle.db, owner, quiz.id, "reject"),
    ).rejects.toMatchObject({ reason: "wrong_state" });

    // Another institute cannot use this draft.
    await expect(
      sendCarryonDraftToLibrary(w.handle.db, storage, w.ctx.beta, {
        draftId: notes.id,
        groupKey,
      }),
    ).rejects.toMatchObject({ reason: "learning_not_found" });
    // The principal (no CarryON rights) cannot either.
    await expect(
      sendCarryonDraftToLibrary(w.handle.db, storage, w.ctx.principal, {
        draftId: notes.id,
        groupKey,
      }),
    ).rejects.toThrow(AccessDeniedError);

    const { itemId } = await sendCarryonDraftToLibrary(
      w.handle.db,
      storage,
      owner,
      { draftId: notes.id, groupKey },
    );
    const [item] = await w.sql<{
      status: string;
      kind: string;
      key: string;
      title: string;
    }>(
      "select i.status, i.kind, f.storage_key as key, i.title from learning_items i join stored_files f on f.id = i.file_id where i.id = $1",
      [itemId],
    );
    expect(item).toMatchObject({
      status: "draft",
      kind: "resource",
      title: "Trig ratios: notes",
    });
    const bytes = await storage.get(item!.key);
    expect(Buffer.from(bytes!.slice(0, 5)).toString()).toBe("%PDF-");
    expect(
      (await listLearningDrafts(w.handle.db, owner, projectId)).find(
        (d) => d.id === notes.id,
      )!.libraryItemId,
    ).toBe(itemId);
    await expect(
      sendCarryonDraftToLibrary(w.handle.db, storage, owner, {
        draftId: notes.id,
        groupKey,
      }),
    ).rejects.toMatchObject({ reason: "learning_linked" });
    expect(
      (
        await sendCarryonDraftToLibrary(w.handle.db, storage, owner, {
          draftId: quiz.id,
          groupKey,
        })
      ).itemId,
    ).toBeTruthy();
    // Chapters are for YouTube, not the library.
    const chapters = (
      await listLearningDrafts(w.handle.db, owner, projectId)
    ).find((d) => d.kind === "chapters")!;
    await decideLearningDraft(w.handle.db, owner, chapters.id, "approve");
    await expect(
      sendCarryonDraftToLibrary(w.handle.db, storage, owner, {
        draftId: chapters.id,
        groupKey,
      }),
    ).rejects.toMatchObject({ reason: "wrong_content_type" });
  });

  it("a discarded transcript makes room for a new one; drafts stay", async () => {
    await discardTranscript(w.handle.db, w.ctx.alpha, transcriptId);
    await uploadTranscript(w.handle.db, w.ctx.alpha, projectId, { text: VTT });
    expect(
      (await listLearningDrafts(w.handle.db, w.ctx.alpha, projectId)).length,
    ).toBeGreaterThanOrEqual(3);
  });
});
