import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createReference,
  publishReference,
} from "@/modules/education/curriculum";
import {
  answerSupportRequest,
  closeSupportRequest,
  confirmOnboardingStep,
  copySharedResource,
  getOnboarding,
  getRunningCosts,
  getSupportRequest,
  listSharedLibrary,
  listSupportRequests,
  providerCostReport,
  raiseSupportRequest,
  shareReference,
  shareState,
  SupportInputError,
  SupportNotFoundError,
  withdrawShared,
} from "@/modules/growth";
import { resolveAccess } from "@/modules/identity-access/access";
import { AccessDeniedError, can } from "@/modules/identity-access/policy";
import {
  FeatureOffError,
  setFeatureFlag,
} from "@/modules/operations/feature-flags";
import {
  loadPresets,
  PresetError,
  readPresetFiles,
} from "@/modules/tenancy/presets";
import {
  provisionInstitute,
  ProvisionError,
} from "../../scripts/lib/provision-institute";
import { educationWorld, type EducationWorld } from "./education-setup";

vi.mock("server-only", () => ({}));

/**
 * Phase 66 (ADR-0071): a new institute is created and onboarded by command and configuration only; the shared
 * library never carries another institute's data; support requests stay with the institute; costs are the owner's.
 */
let w: EducationWorld;
const db = () => w.handle.db;

beforeAll(async () => {
  w = await educationWorld("p66");
}, 120_000);
afterAll(async () => {
  await w?.close();
});

const newUser = async (email: string, name: string) =>
  (
    await w.sql<{ id: string }>(
      "insert into users (name, email) values ($1, $2) returning id",
      [name, email],
    )
  )[0]!.id;

describe("Phase 66: institutes from configuration", () => {
  it("loads presets from the files, checks them, and versions a change", async () => {
    const presets = readPresetFiles("config/institute-presets");
    expect(presets.map((p) => p.key)).toEqual([
      "bihar-board-school",
      "cbse-school",
      "haryana-board-nursery-10",
      "haryana-board-school",
      "icse-school",
      "school-and-coaching",
    ]);
    expect(
      (await loadPresets(db(), presets)).every((r) => r.change === "new"),
    ).toBe(true);
    expect(
      (await loadPresets(db(), presets)).every((r) => r.change === "same"),
    ).toBe(true);
    const changed = presets.map((p) =>
      p.key === "icse-school"
        ? {
            ...p,
            programs: [
              {
                ...p.programs[0]!,
                subjects: [...p.programs[0]!.subjects, "Art"],
              },
            ],
          }
        : p,
    );
    expect(
      (await loadPresets(db(), changed)).find((r) => r.key === "icse-school"),
    ).toEqual({ key: "icse-school", version: 2, change: "updated" });

    const dir = mkdtempSync(join(tmpdir(), "presets-"));
    writeFileSync(
      join(dir, "bad.json"),
      JSON.stringify({
        ...presets[0],
        key: "bad",
        features: ["education.insights"],
      }),
    );
    expect(() => readPresetFiles(dir)).toThrow(PresetError);
    writeFileSync(
      join(dir, "bad.json"),
      JSON.stringify({ ...presets[0], key: "bad", features: ["education.ai"] }),
    );
    expect(() => readPresetFiles(dir)).toThrow(PresetError);
    await expect(
      w.sql("delete from institute_presets where key = 'cbse-school'"),
    ).rejects.toMatchObject({ constraint: "institute_presets_kept" });
  });

  it("creates a new institute by command and configuration only, and refuses to do it twice", async () => {
    const ownerId = await newUser("gamma-owner@example.in", "Gamma Owner");
    const result = await provisionInstitute(db(), {
      slug: "gamma-school",
      name: "Gamma School",
      presetKey: "haryana-board-school",
      domain: "www.Gamma-School.in",
      branchName: "Hisar",
      startYear: 2026,
      ownerUserId: ownerId,
    });
    expect(result).toMatchObject({
      resumed: false,
      presetVersion: 1,
      counts: {
        programs: 1,
        classes: 12,
        sections: 24,
        subjects: 6,
        features: 2,
      },
    });
    const [tenant] = await w.sql<{
      primary_domain: string;
      default_language: string;
      board: string;
      languages: string[];
    }>(
      `select t.primary_domain, s.default_language, p.board, p.languages
       from tenants t join tenant_settings s on s.tenant_id = t.id join institute_profiles p on p.tenant_id = t.id
       where t.id = $1`,
      [result.tenantId],
    );
    expect(tenant).toEqual({
      primary_domain: "gamma-school.in",
      default_language: "hi",
      board: "Haryana Board (BSEH)",
      languages: ["hi", "en"],
    });
    const flags = await w.sql<{ key: string }>(
      "select key from institute_feature_flags where tenant_id = $1 and enabled order by key",
      [result.tenantId],
    );
    expect(flags.map((f) => f.key)).toEqual([
      "education.concepts",
      "education.lessons",
    ]);

    const access = await resolveAccess(db(), {
      userId: ownerId,
      tenantId: result.tenantId,
    });
    expect(access.ok).toBe(true);
    if (!access.ok) return;
    expect(can(access.context, "features.manage")).toBe(true);
    const onboarding = await getOnboarding(db(), access.context);
    expect(onboarding.profile).toMatchObject({
      presetKey: "haryana-board-school",
      board: "Haryana Board (BSEH)",
    });
    const step = (s: string) => onboarding.steps.find((x) => x.step === s);
    expect(step("structure")).toMatchObject({ done: true, count: 12 });
    expect(step("students")).toMatchObject({ done: false, count: 0 });
    expect(step("backups")).toMatchObject({ done: false, confirmation: null });

    await expect(
      provisionInstitute(db(), {
        slug: "gamma-school",
        name: "Gamma School",
        presetKey: "haryana-board-school",
        startYear: 2026,
        ownerUserId: ownerId,
      }),
    ).rejects.toMatchObject({ code: "already_created" });
    await expect(
      provisionInstitute(db(), {
        slug: "other-school",
        name: "Other",
        presetKey: "cbse-school",
        domain: "gamma-school.in",
        startYear: 2026,
        ownerUserId: ownerId,
      }),
    ).rejects.toMatchObject({ code: "domain_taken" });
    await expect(
      provisionInstitute(db(), {
        slug: "x-school",
        name: "Xavier School",
        presetKey: "no-such-preset",
        startYear: 2026,
        ownerUserId: ownerId,
      }),
    ).rejects.toBeInstanceOf(ProvisionError);
    await expect(
      w.sql(
        "update institute_profiles set preset_key = 'cbse-school' where tenant_id = $1",
        [result.tenantId],
      ),
    ).rejects.toMatchObject({ constraint: "institute_profiles_frozen" });
  });

  it("creates Nursery to Class 10 with subjects for each class", async () => {
    const ownerId = await newUser("nursery-owner@example.in", "Nursery Owner");
    const result = await provisionInstitute(db(), {
      slug: "nursery-school",
      name: "Nursery School",
      presetKey: "haryana-board-nursery-10",
      startYear: 2027,
      ownerUserId: ownerId,
    });
    expect(result.counts).toMatchObject({ classes: 13, sections: 26 });
    const rows = await w.sql<{ name: string }>(
      `select s.name from class_subjects k
       join school_classes c on c.id = k.class_id join subjects s on s.id = k.subject_id
       where k.tenant_id = $1 and c.name = 'Nursery' order by s.sort_order`,
      [result.tenantId],
    );
    expect(rows.map((r) => r.name)).toEqual([
      "Hindi",
      "English",
      "Mathematics",
      "Surroundings",
      "Art and Play",
    ]);
  });

  it("finishes an institute an earlier run left half made, and never takes another institute's slug", async () => {
    const ownerId = await newUser("delta-owner@example.in", "Delta Owner");
    await w.sql(
      "insert into tenants (slug, name) values ('delta-coaching', 'Delta Coaching')",
    );
    await expect(
      provisionInstitute(db(), {
        slug: "delta-coaching",
        name: "Someone Else",
        presetKey: "school-and-coaching",
        startYear: 2026,
        ownerUserId: ownerId,
      }),
    ).rejects.toMatchObject({ code: "slug_taken" });
    const result = await provisionInstitute(db(), {
      slug: "delta-coaching",
      name: "Delta Coaching",
      presetKey: "school-and-coaching",
      startYear: 2026,
      ownerUserId: ownerId,
    });
    expect(result).toMatchObject({
      resumed: true,
      counts: { programs: 2, classes: 10, sections: 30, subjects: 9 },
    });
  });
});

describe("Phase 66: getting started", () => {
  it("is the owner's, worked out from records, with the steps the system cannot see confirmed by a note", async () => {
    await expect(getOnboarding(db(), w.ctx.teacherA)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
    let view = await getOnboarding(db(), w.ctx.owner);
    expect(view.profile).toBeNull();
    expect(view.steps.find((s) => s.step === "students")).toMatchObject({
      done: true,
      count: 1,
    });
    await confirmOnboardingStep(db(), w.ctx.owner, {
      step: "backups",
      note: "Restore drill on 20 Dec passed",
    });
    await expect(
      confirmOnboardingStep(db(), w.ctx.principal, {
        step: "training",
        note: "Teachers trained",
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    view = await getOnboarding(db(), w.ctx.owner);
    expect(view.steps.find((s) => s.step === "backups")).toMatchObject({
      done: true,
      confirmation: { note: "Restore drill on 20 Dec passed" },
    });
    await expect(
      w.sql("update onboarding_confirmations set note = 'x'"),
    ).rejects.toMatchObject({
      constraint: "onboarding_confirmations_append_only",
    });
  });
});

describe("Phase 66: support requests", () => {
  it("stay with the institute: own requests for staff, all for the owner; the question is fixed; closed is final", async () => {
    const { id } = await raiseSupportRequest(db(), w.ctx.teacherA, {
      topic: "problem",
      subject: "Lesson record will not save",
      body: "The save button on the lesson record does nothing for Class 5A.",
      screen: "/admin/lessons/new",
    });
    await expect(
      raiseSupportRequest(db(), w.ctx.teacherA, {
        topic: "problem",
        subject: "x",
        body: "short",
        screen: "https://evil.example",
      }),
    ).rejects.toThrow();
    expect(await listSupportRequests(db(), w.ctx.principal)).toEqual([]);
    expect(await getSupportRequest(db(), w.ctx.principal, id)).toBeNull();
    expect(
      (await listSupportRequests(db(), w.ctx.owner)).map((r) => r.id),
    ).toEqual([id]);
    expect(await listSupportRequests(db(), w.ctx.ownerBeta)).toEqual([]);
    expect(await getSupportRequest(db(), w.ctx.ownerBeta, id)).toBeNull();

    await answerSupportRequest(db(), {
      id,
      response: "Fixed in today's update; please try again.",
    });
    expect(await getSupportRequest(db(), w.ctx.teacherA, id)).toMatchObject({
      status: "answered",
      response: "Fixed in today's update; please try again.",
      mine: true,
    });
    await expect(
      w.sql("update support_requests set body = 'changed' where id = $1", [id]),
    ).rejects.toMatchObject({ constraint: "support_requests_question_frozen" });
    await closeSupportRequest(db(), w.ctx.teacherA, id);
    await expect(
      answerSupportRequest(db(), { id, response: "Again" }),
    ).rejects.toBeInstanceOf(SupportNotFoundError);
    await expect(
      w.sql("delete from support_requests where id = $1", [id]),
    ).rejects.toMatchObject({ constraint: "support_requests_kept" });
    const audit = await w.sql<{ action: string }>(
      "select action from audit_logs where resource_id = $1 order by created_at",
      [id],
    );
    expect(audit.map((a) => a.action)).toEqual([
      "support_request.raised",
      "support_request.answered",
      "support_request.closed",
    ]);
  });

  it("limits how many one person sends in a day", async () => {
    for (let i = 0; i < 9; i += 1)
      await raiseSupportRequest(db(), w.ctx.teacherA, {
        topic: "question",
        subject: `Question ${i}`,
        body: "How do I print the timetable for a class?",
        screen: "",
      });
    await expect(
      raiseSupportRequest(db(), w.ctx.teacherA, {
        topic: "question",
        subject: "One more",
        body: "How do I print the timetable for a class?",
        screen: "",
      }),
    ).rejects.toBeInstanceOf(SupportInputError);
    await expect(
      raiseSupportRequest(db(), w.ctx.ownerBeta, {
        topic: "question",
        subject: "Beta asks",
        body: "Another institute is not limited by alpha's requests.",
        screen: "",
      }),
    ).resolves.toHaveProperty("id");
  });
});

describe("Phase 66: the shared library", () => {
  const worksheet = (title: string, excerpt: string) =>
    createReference(db(), w.ctx.teacherA, {
      kind: "worksheet",
      title,
      subjectId: w.ids.maths,
      board: "CBSE",
      edition: "",
      excerpt,
      note: "",
      url: "",
      ownWork: true,
    });
  const published = async (title: string, excerpt: string) => {
    const { id } = await worksheet(title, excerpt);
    await publishReference(db(), w.ctx.teacherA, id);
    return id;
  };

  beforeAll(async () => {
    await w.enable("education.lessons", "education.concepts");
    for (const key of [
      "education.lessons",
      "education.concepts",
      "education.sharing",
    ] as const)
      await setFeatureFlag(db(), w.ctx.ownerBeta, { key, enabled: true });
  });

  it("is off until the owner switches it on", async () => {
    const id = await published(
      "Halves and quarters",
      "Add 1/2 and 1/4. Shade the parts.",
    );
    w.ids.clean = id;
    expect(await shareState(db(), w.ctx.teacherA, id)).toBeNull();
    await expect(
      shareReference(db(), w.ctx.teacherA, id),
    ).rejects.toBeInstanceOf(FeatureOffError);
    await w.enable("education.sharing");
    expect(await shareState(db(), w.ctx.teacherA, id)).toEqual({
      shareable: true,
      sharedId: null,
    });
  });

  it("refuses material holding a name, phone number or email of the institute, and what is not the teacher's own", async () => {
    const named = await published(
      "Practice for one child",
      "Aarav kumarswamy: add 1/2 and 1/4.",
    );
    await expect(
      shareReference(db(), w.ctx.teacherA, named),
    ).rejects.toMatchObject({
      code: "personal_data",
      findings: ["name"],
    });
    await w.sql(
      "insert into guardians (tenant_id, full_name, phone) values ($1, 'Sunita Devi', '90000 11111')",
      [w.ids.alpha],
    );
    const guardian = await published(
      "Note home",
      "Dear SUNITA  devi, please help with fractions.",
    );
    await expect(
      shareReference(db(), w.ctx.teacherA, guardian),
    ).rejects.toMatchObject({
      code: "personal_data",
    });
    const phone = await published("Call me", "Questions? Call 98765-43210.");
    await expect(
      shareReference(db(), w.ctx.teacherA, phone),
    ).rejects.toMatchObject({
      code: "personal_data",
      findings: ["phone"],
    });
    const email = await published(
      "Mail me",
      "Send answers to answers@school.in",
    );
    await expect(
      shareReference(db(), w.ctx.teacherA, email),
    ).rejects.toMatchObject({
      code: "personal_data",
      findings: ["email"],
    });
    await expect(
      shareReference(db(), w.ctx.teacherB, w.ids.clean!),
    ).rejects.toMatchObject({ code: "not_yours" });
    const { id: draft } = await worksheet("Still a draft", "Add 1/3 and 1/3.");
    await expect(
      shareReference(db(), w.ctx.teacherA, draft),
    ).rejects.toMatchObject({
      code: "not_published",
    });
    const { id: book } = await createReference(db(), w.ctx.teacherA, {
      kind: "textbook",
      title: "Maths Class 5",
      subjectId: w.ids.maths,
      board: "CBSE",
      edition: "2024",
      excerpt: "",
      note: "",
      url: "",
    });
    await publishReference(db(), w.ctx.teacherA, book);
    await expect(
      shareReference(db(), w.ctx.teacherA, book),
    ).rejects.toMatchObject({
      code: "kind",
    });
    await expect(
      shareReference(db(), w.ctx.accountant, w.ids.clean!),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });

  it("another institute sees only the material, never where it came from, and can copy it as a draft", async () => {
    const { id: sharedId } = await shareReference(
      db(),
      w.ctx.teacherA,
      w.ids.clean!,
    );
    await expect(
      shareReference(db(), w.ctx.teacherA, w.ids.clean!),
    ).rejects.toMatchObject({ code: "already" });

    const library = await listSharedLibrary(db(), w.ctx.ownerBeta);
    expect(library).toHaveLength(1);
    expect(Object.keys(library[0]!).sort()).toEqual(
      [
        "authorisedUse",
        "board",
        "excerpt",
        "fromHere",
        "id",
        "kind",
        "sharedOn",
        "subjectName",
        "title",
        "url",
      ].sort(),
    );
    expect(library[0]).toMatchObject({
      id: sharedId,
      title: "Halves and quarters",
      subjectName: "Mathematics",
      authorisedUse: "teacher_authored",
      fromHere: false,
    });
    const text = JSON.stringify(library);
    for (const secret of [
      w.ids.alpha!,
      w.ctx.teacherA.userId,
      "alpha",
      "Teacher A",
      "Kumarswamy",
      w.ids.clean!,
    ])
      expect(text).not.toContain(secret);

    const { referenceId } = await copySharedResource(
      db(),
      w.ctx.ownerBeta,
      sharedId,
    );
    const [copy] = await w.sql<{
      tenant_id: string;
      status: string;
      authorised_use: string | null;
      note: string;
    }>(
      "select tenant_id, status, authorised_use, note from resource_references where id = $1",
      [referenceId],
    );
    expect(copy).toMatchObject({
      tenant_id: w.ids.beta,
      status: "draft",
      authorised_use: null,
    });
    expect(copy!.note).toMatch(/shared library/);
    await expect(
      copySharedResource(db(), w.ctx.owner, sharedId),
    ).rejects.toMatchObject({ code: "already" });

    await expect(
      w.sql("update shared_resources set title = 'x' where id = $1", [
        sharedId,
      ]),
    ).rejects.toMatchObject({ constraint: "shared_resources_frozen" });
    await expect(
      w.sql("delete from shared_resources where id = $1", [sharedId]),
    ).rejects.toMatchObject({ constraint: "shared_resources_kept" });

    await setFeatureFlag(db(), w.ctx.ownerBeta, {
      key: "education.sharing",
      enabled: false,
    });
    expect(await listSharedLibrary(db(), w.ctx.ownerBeta)).toEqual([]);
    await expect(
      copySharedResource(db(), w.ctx.ownerBeta, sharedId),
    ).rejects.toBeInstanceOf(FeatureOffError);
    await setFeatureFlag(db(), w.ctx.ownerBeta, {
      key: "education.sharing",
      enabled: true,
    });

    await expect(
      withdrawShared(db(), w.ctx.teacherB, sharedId),
    ).rejects.toMatchObject({
      code: "not_yours",
    });
    await withdrawShared(db(), w.ctx.teacherA, sharedId);
    expect(await listSharedLibrary(db(), w.ctx.ownerBeta)).toEqual([]);
    expect(await shareState(db(), w.ctx.teacherA, w.ids.clean!)).toEqual({
      shareable: true,
      sharedId: null,
    });
  });
});

describe("Phase 66: running costs", () => {
  it("shows the owner six months against the caps; the provider sees every institute", async () => {
    await expect(getRunningCosts(db(), w.ctx.principal)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
    const costs = await getRunningCosts(db(), w.ctx.owner);
    expect(costs.months).toHaveLength(6);
    expect(costs.months[0]!.month).toBe(w.today.slice(0, 7));
    expect(costs.months[0]).toMatchObject({
      educationAiMicroUsd: 0,
      whatsappSent: 0,
      onlinePayments: 0,
    });
    const all = await providerCostReport(db(), 2);
    expect(all.map((i) => i.slug)).toEqual(
      expect.arrayContaining(["alpha", "beta", "gamma-school"]),
    );
    expect(all.find((i) => i.slug === "alpha")!.months).toHaveLength(2);
  });
});
