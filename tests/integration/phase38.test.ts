import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { MockTextProvider } from "@/integrations/ai-providers";
import { MockYouTubeApi, MockYouTubeClient } from "@/integrations/youtube";
import {
  approveAutopilotRun,
  approveMetadata,
  autopilotTick,
  completeYouTubeConnect,
  createWorkspace,
  disableAutopilot,
  enableAutopilot,
  getAutopilot,
  retryAutopilotRun,
  saveAutopilotSettings,
  saveBudget,
  skipAutopilotWeek,
  startUpload,
  startYouTubeConnect,
  submitForReview,
  type AutopilotSettingsInput,
} from "@/modules/ai-carryon";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import { carryonWorld, type CarryonWorld } from "./carryon-setup";

/**
 * Phase 38 acceptance tests: off by default, one run per week, stages to ready-for-approval on mocks, failures
 * recorded and never published, budget caps as hard stops, approval before upload, and disable that cancels pending
 * runs and leaves approved work alone.
 */
let w: CarryonWorld;
const google = new MockYouTubeClient();
const api = new MockYouTubeApi();
const ai = new MockTextProvider();
const deps = () => ({ provider: ai });
const ytDeps = () => ({ client: google, keys: w.keys, api });

// Wednesday 16 Dec 2026, 09:30 in India; the video is planned for Friday 17:00 (India).
const WED = new Date("2026-12-16T04:00:00Z");
const minutes = (date: Date, n: number) =>
  new Date(date.getTime() + n * 60_000);

const settings: AutopilotSettingsInput = {
  weekday: 5,
  publishTime: "17:00",
  format: "short",
  language: "en",
  topicCategories: ["science", "maths"],
  audience: "Class 9 and 10",
  visibility: "unlisted",
  runBudgetUsd: "0.50",
  monthBudgetUsd: "2",
  productionCapUsd: "0",
  pauseFrom: "",
  pauseUntil: "",
};

const SCRIPT = `HOOK\nWhy is the sky blue? [CHECK]\nMAIN\n${"Sunlight scatters off air molecules.\n".repeat(4)}RECAP\nBlue scatters most.`;
function answerWholeRun(topic = "Why is the sky blue?") {
  ai.answerNext(
    JSON.stringify({
      topics: [{ title: topic, category: "science", format: "short" }],
    }),
  );
  ai.answerNext(SCRIPT);
  ai.answerNext(
    JSON.stringify({
      title: topic,
      description: "Light scattering in one minute.",
      tags: [],
      hashtags: [],
      playlists: [],
    }),
  );
  ai.answerNext("Bright sky photo, big text: WHY BLUE?");
}

async function runs(context = w.ctx.alpha) {
  return (await getAutopilot(w.handle.db, context)).runs;
}

beforeAll(async () => {
  w = await carryonWorld("p38");
  for (const c of [w.ctx.alpha, w.ctx.beta]) {
    await createWorkspace(w.handle.db, c, { name: "W" });
    await saveBudget(w.handle.db, c, { monthlyLimitUsd: "5" });
  }
  const started = await startYouTubeConnect(
    w.handle.db,
    w.ctx.alpha,
    { origin: "http://alpha.localhost:3000", publish: true },
    ytDeps(),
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
    ytDeps(),
  );
});
afterAll(async () => w?.close());

describe("38A.1 settings", () => {
  it("are off by default, owner-only, capped and per institute", async () => {
    const view = await getAutopilot(w.handle.db, w.ctx.alpha);
    expect(view.settings).toMatchObject({
      enabled: false,
      saved: false,
    });
    expect(await autopilotTick(w.handle.db, deps(), WED)).toEqual({
      created: 0,
      advanced: 0,
      ready: 0,
      failed: 0,
    });
    await expect(
      enableAutopilot(w.handle.db, w.ctx.alpha, true),
    ).rejects.toMatchObject({
      reason: "autopilot_not_configured",
    });
    await expect(
      saveAutopilotSettings(w.handle.db, w.ctx.alpha, {
        ...settings,
        runBudgetUsd: "0",
      }),
    ).rejects.toThrow(/cap above zero/);
    await expect(
      saveAutopilotSettings(w.handle.db, w.ctx.alpha, {
        ...settings,
        monthBudgetUsd: "0.10",
      }),
    ).rejects.toThrow(/at least the cap per run/);
    await expect(
      saveAutopilotSettings(w.handle.db, w.ctx.principal, settings),
    ).rejects.toThrow(AccessDeniedError);
    await saveAutopilotSettings(w.handle.db, w.ctx.alpha, settings);
    await expect(
      enableAutopilot(w.handle.db, w.ctx.alpha, false),
    ).rejects.toMatchObject({
      reason: "confirmation_required",
    });
    await expect(
      enableAutopilot(w.handle.db, w.ctx.principal, true),
    ).rejects.toThrow(AccessDeniedError);
    expect(
      (await getAutopilot(w.handle.db, w.ctx.alpha)).settings,
    ).toMatchObject({
      enabled: false,
      saved: true,
      runBudgetMicroUsd: 500_000,
    });
    expect((await getAutopilot(w.handle.db, w.ctx.beta)).settings.saved).toBe(
      false,
    );
    // The database refuses an enabled row without caps, whatever the code does.
    await expect(
      w.sql(
        "update carryon_autopilot_settings set enabled = true, run_budget_micro_usd = 0 where tenant_id = $1",
        [w.ctx.alpha.tenantId],
      ),
    ).rejects.toThrow(/check constraint/);
    await expect(
      w.sql(
        "update carryon_autopilot_settings set approval_mode = 'auto_publish'",
      ),
    ).rejects.toThrow(/check constraint/);
  });
});

describe("38A.2 scheduler and stages", () => {
  it("two ticks make one run, which reaches ready for approval on mocks", async () => {
    await enableAutopilot(w.handle.db, w.ctx.alpha, true);
    answerWholeRun();
    const first = await autopilotTick(w.handle.db, deps(), WED);
    const second = await autopilotTick(w.handle.db, deps(), minutes(WED, 1));
    expect(first).toEqual({ created: 1, advanced: 1, ready: 1, failed: 0 });
    expect(second).toEqual({ created: 0, advanced: 0, ready: 0, failed: 0 });
    const [run] = await runs();
    expect(run).toMatchObject({
      week: "2026-W51",
      state: "ready_for_approval",
      stage: "done",
      topic: "Why is the sky blue?",
      contentType: "short",
      projectApproved: false,
    });
    expect(run!.plannedFor.toISOString()).toBe("2026-12-18T11:30:00.000Z");
    expect(run!.script).toContain("[CHECK]");
    expect(run!.stages.map((s) => [s.stage, s.outcome])).toEqual([
      ["topic", "succeeded"],
      ["script", "succeeded"],
      ["project", "succeeded"],
      ["metadata", "succeeded"],
      ["thumbnail", "succeeded"],
    ]);
    expect(run!.costMicroUsd).toBeGreaterThan(0);
    const [project] = await w.sql<{
      content_type: string;
      status: string;
      thumbnail_brief: string;
    }>(
      "select content_type, status, thumbnail_brief from carryon_content_projects where id = $1",
      [run!.projectId],
    );
    expect(project).toMatchObject({
      content_type: "short",
      status: "ai_generated",
    });
    expect(project!.thumbnail_brief).toContain("WHY BLUE");
    expect((await runs(w.ctx.beta)).length).toBe(0);
  });

  it("nothing is uploaded until the owner approves the week", async () => {
    const [run] = await runs();
    await expect(
      approveAutopilotRun(w.handle.db, w.ctx.alpha, run!.id),
    ).rejects.toMatchObject({
      reason: "not_approved",
    });
    await submitForReview(w.handle.db, w.ctx.alpha, run!.projectId!);
    await approveMetadata(w.handle.db, w.ctx.alpha, run!.projectId!, 1);
    const file = {
      fileName: "sky.mp4",
      sizeBytes: 1000,
      contentType: "video/mp4",
      origin: "http://alpha.localhost:3000",
    };
    await expect(
      startUpload(w.handle.db, w.ctx.alpha, run!.projectId!, file, ytDeps()),
    ).rejects.toMatchObject({
      reason: "autopilot_not_approved",
    });
    await expect(
      approveAutopilotRun(w.handle.db, w.ctx.beta, run!.id),
    ).rejects.toMatchObject({
      reason: "autopilot_run_not_found",
    });
    await approveAutopilotRun(w.handle.db, w.ctx.alpha, run!.id);
    const session = await startUpload(
      w.handle.db,
      w.ctx.alpha,
      run!.projectId!,
      file,
      ytDeps(),
    );
    const [upload] = await w.sql<{ privacy: string }>(
      "select privacy from carryon_uploads where id = $1",
      [session.uploadId],
    );
    expect(upload!.privacy).toBe("unlisted");
  });

  it("a failing stage is recorded, retried, then fails the run; the week can be skipped and never runs twice", async () => {
    const next = new Date("2026-12-21T04:00:00Z"); // Monday of 2026-W52
    ai.failNext("server_error", true, 3);
    expect(await autopilotTick(w.handle.db, deps(), next)).toMatchObject({
      created: 1,
      advanced: 1,
      failed: 0,
    });
    expect(
      await autopilotTick(w.handle.db, deps(), minutes(next, 5)),
    ).toMatchObject({ advanced: 0 });
    expect(
      await autopilotTick(w.handle.db, deps(), minutes(next, 11)),
    ).toMatchObject({ advanced: 1, failed: 0 });
    expect(
      await autopilotTick(w.handle.db, deps(), minutes(next, 45)),
    ).toMatchObject({ advanced: 1, failed: 1 });
    const [run] = await runs();
    expect(run).toMatchObject({
      week: "2026-W52",
      state: "failed",
      stage: "topic",
      errorCode: "provider_failed",
      projectId: null,
    });
    expect(
      run!.stages.map((s) => [s.stage, s.attempt, s.outcome, s.errorCode]),
    ).toEqual([
      ["topic", 1, "failed", "provider_failed"],
      ["topic", 2, "failed", "provider_failed"],
      ["topic", 3, "failed", "provider_failed"],
    ]);
    await skipAutopilotWeek(w.handle.db, w.ctx.alpha, run!.id);
    await expect(
      retryAutopilotRun(w.handle.db, w.ctx.alpha, run!.id),
    ).rejects.toMatchObject({ reason: "wrong_state" });
    expect(
      await autopilotTick(w.handle.db, deps(), minutes(next, 60)),
    ).toMatchObject({ created: 0, advanced: 0 });
    const [{ n }] = await w.sql<{ n: number }>(
      "select count(*)::int as n from carryon_autopilot_runs where tenant_id = $1 and week = '2026-W52'",
      [w.ctx.alpha.tenantId],
    );
    expect(n).toBe(1);
    await expect(
      w.sql("delete from carryon_autopilot_runs where id = $1", [run!.id]),
    ).rejects.toThrow(/never deleted/);
  });

  it("the budget cap is a hard stop, before anything is sent", async () => {
    const pricey = new MockTextProvider({
      inputUsdPerMTok: 1000,
      outputUsdPerMTok: 1000,
    });
    const week53 = new Date("2026-12-28T04:00:00Z");
    expect(
      await autopilotTick(w.handle.db, { provider: pricey }, week53),
    ).toMatchObject({ created: 1, failed: 1 });
    expect(pricey.calls).toHaveLength(0);
    const [run] = await runs();
    expect(run).toMatchObject({
      week: "2026-W53",
      state: "failed",
      errorCode: "run_budget_cap",
      costMicroUsd: 0,
    });
    expect(run!.stages).toHaveLength(1);
  });
});

describe("38B disable", () => {
  it("cancels pending runs, creates nothing new, and leaves approved and uploaded work alone", async () => {
    const before = await runs();
    const approved = before.find((r) => r.week === "2026-W51")!;
    const [uploadBefore] = await w.sql(
      "select * from carryon_uploads where project_id = $1",
      [approved.projectId],
    );
    expect(await disableAutopilot(w.handle.db, w.ctx.alpha)).toEqual({
      cancelled: 1,
    });
    expect(
      await autopilotTick(
        w.handle.db,
        deps(),
        new Date("2027-01-04T04:00:00Z"),
      ),
    ).toEqual({
      created: 0,
      advanced: 0,
      ready: 0,
      failed: 0,
    });
    const after = await runs();
    expect(after.map((r) => [r.week, r.state])).toEqual([
      ["2026-W53", "cancelled"],
      ["2026-W52", "skipped"],
      ["2026-W51", "approved"],
    ]);
    const [uploadAfter] = await w.sql(
      "select * from carryon_uploads where project_id = $1",
      [approved.projectId],
    );
    expect(uploadAfter).toEqual(uploadBefore);
    const audit = await w.sql<{ action: string }>(
      "select action from audit_logs where tenant_id = $1 and action like 'carryon.autopilot_%abled' order by created_at",
      [w.ctx.alpha.tenantId],
    );
    expect(audit.map((a) => a.action)).toEqual([
      "carryon.autopilot_enabled",
      "carryon.autopilot_disabled",
    ]);
  });
});
