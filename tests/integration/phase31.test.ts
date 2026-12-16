import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { MockTextProvider } from "@/integrations/ai-providers";
import {
  approveMetadata,
  createProject,
  createWorkspace,
  generateMetadata,
  getProject,
  listProjects,
  reopenProject,
  saveBrandingProfile,
  saveBudget,
  saveMetadataEdit,
  submitForReview,
  updateProject,
} from "@/modules/ai-carryon";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import { carryonWorld, type CarryonWorld } from "./carryon-setup";

/** Phase 31 acceptance tests: content projects, AI metadata through the budget guard, review states and versions. */
let w: CarryonWorld;
const ai = new MockTextProvider();
const good = (title = "Newton's Laws of Motion | Class 9 Physics") =>
  JSON.stringify({
    title,
    description: "Learn the three laws of motion with everyday examples.",
    tags: ["newton", "laws of motion", "class 9 physics"],
    hashtags: ["#physics", "class9"],
    playlists: ["Class 9 Physics"],
  });
const lesson = {
  contentType: "long_form" as const,
  topic: "Newton's laws of motion",
  classLabel: "Class 9",
  subject: "Physics",
  chapter: "Force and laws of motion",
  language: "en" as const,
  notes: null,
};

beforeAll(async () => {
  w = await carryonWorld("p31");
  for (const [c, name] of [
    [w.ctx.alpha, "Alpha Academy"],
    [w.ctx.beta, "Beta Classes"],
  ] as const) {
    await createWorkspace(w.handle.db, c, { name });
    await saveBudget(w.handle.db, c, { monthlyLimitUsd: "5" });
    await saveBrandingProfile(w.handle.db, c, {
      displayName: name,
      teacherName: name === "Alpha Academy" ? "Mukesh Sir" : "Beta Teacher",
      contactPhone: name === "Alpha Academy" ? "+91 98765 43210" : "",
      defaultLanguage: "en",
      defaultHashtags: [
        name === "Alpha Academy" ? "alphaacademy" : "betaclasses",
      ],
      socialLinks: [],
    });
  }
});
afterAll(async () => w?.close());

describe("31A projects and generated metadata", () => {
  it("creates a project only with carryon.manage, and keeps other institutes out", async () => {
    await expect(
      createProject(w.handle.db, w.ctx.principal, lesson),
    ).rejects.toThrow(AccessDeniedError);
    const { id } = await createProject(w.handle.db, w.ctx.alpha, lesson);
    expect((await getProject(w.handle.db, w.ctx.alpha, id))?.status).toBe(
      "draft",
    );
    expect(await getProject(w.handle.db, w.ctx.beta, id)).toBeNull();
    expect(await listProjects(w.handle.db, w.ctx.beta)).toHaveLength(0);
    await expect(
      generateMetadata(w.handle.db, w.ctx.beta, id, ai),
    ).rejects.toMatchObject({ reason: "project_not_found" });
  });

  it("stores valid AI output as version 1 in state ai_generated, with this institute's branding only", async () => {
    const { id } = await createProject(w.handle.db, w.ctx.alpha, lesson);
    ai.answerNext(good());
    expect(await generateMetadata(w.handle.db, w.ctx.alpha, id, ai)).toEqual({
      version: 1,
    });
    const p = (await getProject(w.handle.db, w.ctx.alpha, id))!;
    expect(p.status).toBe("ai_generated");
    const v = p.versions[0]!;
    expect(v.source).toBe("ai");
    expect(v.description).toContain("Alpha Academy · Mukesh Sir");
    expect(v.description).toContain("+91 98765 43210");
    expect(v.description).not.toContain("Beta");
    expect(v.hashtags).toEqual(["#physics", "#class9", "#alphaacademy"]);
    // The prompt carried the lesson but no branding or contact details.
    const sent = ai.calls.at(-1)!;
    expect(sent.prompt).toContain("Newton's laws of motion");
    expect(sent.prompt + sent.system).not.toContain("98765");
    expect(sent.prompt + sent.system).not.toContain("Mukesh");
    const [usage] = await w.sql<{ purpose: string; status: string }>(
      "select purpose, status from ai_usage_logs where id = (select usage_id from carryon_metadata_drafts where project_id = $1)",
      [id],
    );
    expect(usage).toEqual({ purpose: "metadata", status: "succeeded" });
  });

  it("rejects invalid AI output and stores nothing", async () => {
    const { id } = await createProject(w.handle.db, w.ctx.alpha, lesson);
    for (const bad of [
      "Sure! Here is a title: Newton",
      JSON.stringify({ title: "", description: "x" }),
      good("x".repeat(101)),
      good("Click <here>"),
      JSON.stringify({ title: "Ok", description: "y".repeat(6000) }),
    ]) {
      ai.answerNext(bad);
      await expect(
        generateMetadata(w.handle.db, w.ctx.alpha, id, ai),
      ).rejects.toMatchObject({ reason: "ai_output_invalid" });
    }
    const p = (await getProject(w.handle.db, w.ctx.alpha, id))!;
    expect(p.status).toBe("draft");
    expect(p.versions).toHaveLength(0);
  });

  it("refuses when the budget is used up", async () => {
    const { id } = await createProject(w.handle.db, w.ctx.beta, lesson);
    await saveBudget(w.handle.db, w.ctx.beta, { monthlyLimitUsd: "0" });
    await expect(
      generateMetadata(w.handle.db, w.ctx.beta, id, ai),
    ).rejects.toMatchObject({ reason: "over_budget" });
    await saveBudget(w.handle.db, w.ctx.beta, { monthlyLimitUsd: "5" });
  });
});

describe("31B review states and version history", () => {
  it("goes ai_generated → needs_review → approved, approving the exact version", async () => {
    const { id } = await createProject(w.handle.db, w.ctx.alpha, lesson);
    ai.answerNext(good());
    await generateMetadata(w.handle.db, w.ctx.alpha, id, ai);
    // The AI's own output cannot be approved without review.
    await expect(
      approveMetadata(w.handle.db, w.ctx.alpha, id, 1),
    ).rejects.toMatchObject({ reason: "wrong_state" });
    await submitForReview(w.handle.db, w.ctx.alpha, id);
    await expect(
      approveMetadata(w.handle.db, w.ctx.principal, id, 1),
    ).rejects.toThrow(AccessDeniedError);
    await approveMetadata(w.handle.db, w.ctx.alpha, id, 1);
    const p = (await getProject(w.handle.db, w.ctx.alpha, id))!;
    expect(p).toMatchObject({ status: "approved", approvedVersion: 1 });
    // Approved: nothing changes until the approval is taken back.
    ai.answerNext(good());
    await expect(
      generateMetadata(w.handle.db, w.ctx.alpha, id, ai),
    ).rejects.toMatchObject({ reason: "project_approved" });
    await expect(
      updateProject(w.handle.db, w.ctx.alpha, id, { ...lesson, topic: "x" }),
    ).rejects.toMatchObject({ reason: "project_approved" });
    await reopenProject(w.handle.db, w.ctx.alpha, id);
    expect((await getProject(w.handle.db, w.ctx.alpha, id))!).toMatchObject({
      status: "needs_review",
      approvedVersion: null,
    });
  });

  it("an edit is a new version in needs_review; a stale edit or approval is refused", async () => {
    const { id } = await createProject(w.handle.db, w.ctx.alpha, lesson);
    ai.answerNext(good());
    await generateMetadata(w.handle.db, w.ctx.alpha, id, ai);
    const edit = {
      title: "Newton's laws, simply explained",
      description: "Edited by Sir.",
      tags: ["newton"],
      hashtags: ["physics"],
      playlistSuggestions: [],
    };
    expect(
      await saveMetadataEdit(w.handle.db, w.ctx.alpha, id, {
        ...edit,
        baseVersion: 1,
      }),
    ).toEqual({ version: 2 });
    await expect(
      saveMetadataEdit(w.handle.db, w.ctx.alpha, id, {
        ...edit,
        baseVersion: 1,
      }),
    ).rejects.toMatchObject({ reason: "stale_version" });
    await expect(
      approveMetadata(w.handle.db, w.ctx.alpha, id, 1),
    ).rejects.toMatchObject({ reason: "stale_version" });
    const p = (await getProject(w.handle.db, w.ctx.alpha, id))!;
    expect(p.status).toBe("needs_review");
    expect(p.versions.map((v) => [v.version, v.source])).toEqual([
      [2, "edit"],
      [1, "ai"],
    ]);
    expect(p.versions[0]!.hashtags).toEqual(["#physics"]);
    await approveMetadata(w.handle.db, w.ctx.alpha, id, 2);
  });

  it("refuses edits YouTube would refuse", async () => {
    const { id } = await createProject(w.handle.db, w.ctx.alpha, lesson);
    const base = {
      title: "Ok",
      description: "Ok",
      tags: [],
      hashtags: [],
      playlistSuggestions: [],
      baseVersion: 0,
    };
    for (const bad of [
      { title: "a".repeat(101) },
      { description: "<b>bold</b>" },
      { tags: Array.from({ length: 60 }, (_, i) => `tag number ${i}`) },
    ])
      await expect(
        saveMetadataEdit(w.handle.db, w.ctx.alpha, id, { ...base, ...bad }),
      ).rejects.toThrow();
  });

  it("the database keeps versions unchangeable and projects undeletable", async () => {
    const [row] = await w.sql<{ id: string; project_id: string }>(
      "select id, project_id from carryon_metadata_drafts limit 1",
    );
    await expect(
      w.sql("update carryon_metadata_drafts set title = 'x' where id = $1", [
        row!.id,
      ]),
    ).rejects.toThrow(/never change/);
    await expect(
      w.sql("delete from carryon_metadata_drafts where id = $1", [row!.id]),
    ).rejects.toThrow(/never change/);
    await expect(
      w.sql("delete from carryon_content_projects where id = $1", [
        row!.project_id,
      ]),
    ).rejects.toThrow(/never deleted/);
    await expect(
      w.sql(
        "update carryon_content_projects set tenant_id = $2 where id = $1",
        [row!.project_id, w.ids.beta],
      ),
    ).rejects.toThrow();
    await expect(
      w.sql(
        "update carryon_content_projects set status = 'approved' where id = $1",
        [row!.project_id],
      ),
    ).rejects.toThrow(/approval_valid/);
  });

  it("no service of this phase talks to YouTube", async () => {
    const source = await import("node:fs").then((fs) =>
      fs.readFileSync("src/modules/ai-carryon/content.ts", "utf8"),
    );
    expect(source).not.toMatch(/integrations\/youtube|getYouTube/);
  });
});
