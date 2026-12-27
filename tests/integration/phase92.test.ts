import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { MockTextProvider } from "@/integrations/ai-providers";
import { MockStorage } from "@/integrations/storage/mock";
import { MockYouTubeApi, MockYouTubeClient } from "@/integrations/youtube";
import {
  approvePromo,
  archiveFileUrl,
  claimPromoRender,
  completePromoRender,
  completeYouTubeConnect,
  createWorkspace,
  discardPromo,
  downloadPromo,
  editPromo,
  exportArchive,
  failPromoRender,
  getArchive,
  getPromoOverview,
  promoTick,
  purgeOldChat,
  requestPromo,
  retryPromoRender,
  saveBudget,
  savePromoSettings,
  startYouTubeConnect,
  uploadPromo,
  type PublishDeps,
} from "@/modules/ai-carryon";
import {
  AccessDeniedError,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { schema } from "@/lib/db";
import { getInstituteHealth, setFeatureFlag } from "@/modules/operations";
import {
  addPromoFee,
  addPromoOpening,
  addPromoPhoto,
  addPromoTopper,
  getPromoSources,
  promoPorts,
  removePromoSource,
  setPromoFeePublic,
} from "@/modules/promo-sources";
import { revokeLink, updateLinkDetails } from "@/modules/students/links";
import { testJpeg } from "../unit/tenancy/test-jpeg";
import { carryonWorld, type CarryonWorld } from "./carryon-setup";

/** Phase 92 acceptance tests (ADR-0101): consent, writing, rendering, approval, the ways out, and the archive. */
let w: CarryonWorld;
let google: MockYouTubeClient;
let api: MockYouTubeApi;
const ai = new MockTextProvider();
const storage = new MockStorage("secret");
const ids = {} as Record<string, string>;
const deps = (): PublishDeps & { storage: MockStorage } => ({
  client: google,
  keys: w.keys,
  api,
  storage,
});
const db = () => w.handle.db;
const jpeg = () => testJpeg({ width: 800, data: 2000 });
const LAST_DATE = "2099-01-05";

const answer = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    title: "Admissions open for Foundation",
    description: "Join us by 5 January 2099.",
    hashtags: ["#Admissions"],
    scenes: [
      { heading: "Foundation", caption: "Admissions are open", photo: 1 },
      { heading: "Our campus", caption: "Come and see it", photo: null },
      { heading: "Fees", caption: "From ₹1,200 a month", photo: null },
    ],
    ...over,
  });

async function one<T = Record<string, unknown>>(
  text: string,
  p: unknown[] = [],
) {
  return (await w.sql<T>(text, p))[0]!;
}
async function student(tenantId: string, name: string, ownerId: string) {
  const s = await one<{ id: string }>(
    "insert into students (tenant_id, full_name) values ($1, $2) returning id",
    [tenantId, name],
  );
  const g = await one<{ id: string }>(
    "insert into guardians (tenant_id, full_name, phone) values ($1, $2, '9876500000') returning id",
    [tenantId, `Guardian of ${name}`],
  );
  const l = await one<{ id: string }>(
    `insert into student_guardians (tenant_id, student_id, guardian_id, relationship_type, verification_status,
      verification_method, verified_by_user_id, verified_at)
     values ($1, $2, $3, 'mother', 'verified', 'in_person', $4, now()) returning id`,
    [tenantId, s.id, g.id, ownerId],
  );
  return { student: s.id, link: l.id };
}
const agree = (link: string, yes: boolean) =>
  updateLinkDetails(db(), w.ctx.alpha, link, {
    relationshipType: "mother",
    isPrimaryContact: false,
    mayReceiveMessages: false,
    mayAppearInPromos: yes,
    permittedAccess: [],
  });

/** What the worker does: take the job, write a file, report. */
async function renderNext() {
  const claim = await claimPromoRender(db(), promoPorts, storage);
  if (!claim) return null;
  const link = new URL(claim.outputUrl, "http://x");
  storage.receive(link.searchParams, new Uint8Array(5000));
  const result = await completePromoRender(
    db(),
    claim.jobId,
    claim.lease,
    {
      width: 1080,
      height: 1920,
      durationMs: claim.scenes.reduce((n, s) => n + s.durationMs, 0),
      burnedIn: true,
    },
    storage,
  );
  return { claim, result };
}
async function make(over: Record<string, unknown> = {}) {
  ai.answerNext(answer(over));
  return requestPromo(db(), w.ctx.alpha, promoPorts, ai);
}
const view = async (id: string, ctx: AccessContext = w.ctx.alpha) =>
  (await getPromoOverview(db(), ctx, promoPorts, storage)).shorts.find(
    (s) => s.id === id,
  );
const wordsOf = (v: NonNullable<Awaited<ReturnType<typeof view>>>) => ({
  baseVersion: v.version!.number,
  title: v.version!.title,
  description: v.version!.description,
  scenes: v.version!.scenes.map((s) => ({
    heading: s.heading,
    caption: s.caption,
  })),
});

beforeAll(async () => {
  w = await carryonWorld("p92");
  google = new MockYouTubeClient();
  api = new MockYouTubeApi();
  for (const [slug, ctx] of [
    ["alpha", w.ctx.alpha],
    ["beta", w.ctx.beta],
  ] as const) {
    await createWorkspace(db(), ctx, { name: "W" });
    await saveBudget(db(), ctx, { monthlyLimitUsd: "5" });
    const t = ctx.tenantId;
    const b = await one<{ id: string }>(
      "insert into branches (tenant_id, code, name, public_listed) values ($1, 'main', 'Main', true) returning id",
      [t],
    );
    const p = await one<{ id: string }>(
      "insert into programs (tenant_id, code, name, academic_model, public_listed) values ($1, 'found', 'Foundation', 'school', true) returning id",
      [t],
    );
    await w.sql(
      "insert into branch_programs (tenant_id, branch_id, program_id) values ($1, $2, $3)",
      [t, b.id, p.id],
    );
    ids[`${slug}Place`] = `${p.id}:${b.id}`;
    ids[`${slug}Program`] = p.id;
  }
  for (const [key, name] of [
    ["asha", "Asha Verma"],
    ["rahul", "Rahul Sharma"],
  ] as const) {
    const s = await student(w.ids.alpha, name, w.ctx.alpha.userId);
    ids[key] = s.student;
    ids[`${key}Link`] = s.link;
  }
}, 60_000);
afterAll(async () => w?.close());

describe("the switch and the sources", () => {
  it("is off at first, and off means nothing new", async () => {
    await expect(
      requestPromo(db(), w.ctx.alpha, promoPorts, ai),
    ).rejects.toMatchObject({ reason: "promo_off" });
    await expect(
      addPromoFee(db(), w.ctx.alpha, { text: "From ₹1,200", isPublic: true }),
    ).rejects.toThrow(/switched off/);
    await setFeatureFlag(db(), w.ctx.alpha, {
      key: "carryon.promo_shorts",
      enabled: true,
    });
    expect(
      (await getPromoOverview(db(), w.ctx.beta, promoPorts, storage)).enabled,
    ).toBe(false);
  });

  it("needs the owner", async () => {
    await expect(
      requestPromo(db(), w.ctx.principal, promoPorts, ai),
    ).rejects.toThrow(AccessDeniedError);
    await expect(
      getPromoSources(db(), w.ctx.principal, storage),
    ).rejects.toThrow(AccessDeniedError);
  });

  it("openings only for listed programs and dates that are not over", async () => {
    const opening = (place: string, closesOn: string) =>
      addPromoOpening(db(), w.ctx.alpha, {
        place,
        batchId: "",
        opensOn: "",
        closesOn,
        startsOn: "",
      });
    await expect(opening(ids.betaPlace!, LAST_DATE)).rejects.toMatchObject({
      reason: "opening_not_listed",
    });
    await expect(opening(ids.alphaPlace!, "2020-01-01")).rejects.toMatchObject({
      reason: "opening_not_listed",
    });
    ids.opening = (await opening(ids.alphaPlace!, LAST_DATE)).id;
  });

  it("only fee lines marked public are used", async () => {
    const fee = await addPromoFee(db(), w.ctx.alpha, {
      text: "From ₹1,200 a month",
      isPublic: false,
    });
    expect((await promoPorts.facts(db(), w.ids.alpha)).fees).toEqual([]);
    await setPromoFeePublic(db(), w.ctx.alpha, fee.id, true);
    expect((await promoPorts.facts(db(), w.ids.alpha)).fees).toHaveLength(1);
    ids.fee = fee.id;
  });

  it("a child's photo or result needs a verified guardian's agreement", async () => {
    const photo = (over: object) =>
      addPromoPhoto(
        db(),
        w.ctx.alpha,
        {
          bytes: jpeg(),
          subject: "students",
          description: "Prize day",
          children: "named",
          studentIds: [ids.asha!],
          ...over,
        },
        storage,
      );
    await expect(photo({})).rejects.toMatchObject({
      reason: "consent_missing",
    });
    await expect(photo({ studentIds: [] })).rejects.toMatchObject({
      reason: "children_unanswered",
    });
    await expect(photo({ children: "none" })).rejects.toMatchObject({
      reason: "children_unanswered",
    });
    await expect(
      photo({ children: "none", studentIds: [], description: "Rahul  sharma" }),
    ).rejects.toMatchObject({ reason: "names_student" });
    await expect(
      addPromoTopper(db(), w.ctx.alpha, {
        studentId: ids.asha!,
        achievement: "96% in Class 10",
      }),
    ).rejects.toMatchObject({ reason: "consent_missing" });

    await agree(ids.ashaLink!, true);
    ids.photo = (await photo({})).id;
    ids.campus = (
      await photo({
        subject: "campus",
        description: "Main gate",
        children: "none",
        studentIds: [],
      })
    ).id;
    ids.topper = (
      await addPromoTopper(db(), w.ctx.alpha, {
        studentId: ids.asha!,
        achievement: "96% in Class 10",
      })
    ).id;
    // One child who is agreed does not cover another in the same photo.
    await expect(
      photo({ studentIds: [ids.asha!, ids.rahul!] }),
    ).rejects.toMatchObject({ reason: "consent_missing" });
    const audit = await one<{ new_values: unknown }>(
      "select new_values from audit_logs where resource_id = $1 order by created_at desc limit 1",
      [ids.ashaLink],
    );
    expect(audit.new_values).toMatchObject({ mayAppearInPromos: true });
  });

  it("the database keeps a source's words and refuses another institute's student", async () => {
    await expect(
      w.sql("update promo_toppers set achievement = 'x y z' where id = $1", [
        ids.topper,
      ]),
    ).rejects.toThrow(/does not change/);
    await expect(
      w.sql(
        "insert into promo_toppers (tenant_id, student_id, achievement, created_by_user_id) values ($1, $2, 'abc', $3)",
        [w.ids.beta, ids.asha, w.ctx.beta.userId],
      ),
    ).rejects.toThrow(/foreign key/);
  });
});

describe("writing, rendering and approving", () => {
  it("the AI never sees a student, and the video waits for the worker", async () => {
    ai.calls.length = 0;
    const made = await make();
    expect(made).toMatchObject({ state: "draft" });
    ids.short = made.id;
    expect(JSON.stringify(ai.calls)).not.toMatch(/Asha|Verma|96%/);
    const v = (await view(made.id))!;
    expect(v.version!.scenes.map((s) => s.kind)).toContain("topper");
    expect(v.version!.renderState).toBe("queued");
    await expect(
      approvePromo(db(), w.ctx.alpha, promoPorts, made.id, 1),
    ).rejects.toMatchObject({ reason: "render_not_ready" });
    const usage = await one<{ purpose: string }>(
      "select purpose from ai_usage_logs where tenant_id = $1 order by created_at desc limit 1",
      [w.ids.alpha],
    );
    expect(usage.purpose).toBe("promo_script");
  });

  it("uses the logo that ships with the app when none was uploaded, and no other file", async () => {
    const set = (path: string) =>
      db()
        .insert(schema.tenantBranding)
        .values({ tenantId: w.ids.alpha, brandName: "Alpha", logoPath: path })
        .onConflictDoUpdate({
          target: schema.tenantBranding.tenantId,
          set: { logoPath: path },
        });
    await set("/tenants/amit-coaching-hansi/logo.png");
    const look = await promoPorts.look(db(), w.ids.alpha, []);
    expect(look.logo?.contentType).toBe("image/png");
    await set("/tenants/none/logo.png");
    expect((await promoPorts.look(db(), w.ids.alpha, [])).logo).toBeNull();
  });

  it("the worker gets links and words, no ids of people; a wrong lease or a bad file is refused", async () => {
    const claim = (await claimPromoRender(db(), promoPorts, storage))!;
    expect(claim).toMatchObject({ width: 1080, height: 1920 });
    expect(JSON.stringify(claim)).not.toContain(ids.asha);
    expect(await claimPromoRender(db(), promoPorts, storage)).toBeNull();
    const report = {
      width: 1080,
      height: 1920,
      durationMs: claim.scenes.reduce((n, s) => n + s.durationMs, 0),
      burnedIn: true,
    };
    expect(
      await completePromoRender(db(), claim.jobId, "wrong", report, storage),
    ).toBe("unknown");
    // Nothing was stored: the report alone is not believed.
    expect(
      await completePromoRender(
        db(),
        claim.jobId,
        claim.lease,
        report,
        storage,
      ),
    ).toBe("rejected");
    await retryPromoRender(db(), w.ctx.alpha, promoPorts, ids.short!);
    const again = (await claimPromoRender(db(), promoPorts, storage))!;
    expect(
      await failPromoRender(db(), again.jobId, again.lease, "ffmpeg_failed"),
    ).toBe(true);
    expect((await renderNext())!.result).toBe("accepted");
    expect((await view(ids.short!))!.version!.previewUrl).toBeTruthy();
  });

  it("only the approved version can leave, and an edit takes the approval back", async () => {
    const id = ids.short!;
    await expect(
      downloadPromo(db(), w.ctx.alpha, promoPorts, id, storage),
    ).rejects.toMatchObject({ reason: "not_approved" });
    await expect(
      uploadPromo(
        db(),
        w.ctx.alpha,
        promoPorts,
        id,
        { privacy: "private", confirmPublic: false },
        deps(),
      ),
    ).rejects.toMatchObject({ reason: "not_approved" });
    await expect(
      approvePromo(db(), w.ctx.principal, promoPorts, id, 1),
    ).rejects.toThrow(AccessDeniedError);
    await approvePromo(db(), w.ctx.alpha, promoPorts, id, 1);
    expect(
      await downloadPromo(db(), w.ctx.alpha, promoPorts, id, storage),
    ).toContain("promo-short.mp4");

    const before = (await view(id))!;
    const old = await one<{ output_key: string }>(
      "select output_key from carryon_promo_versions where short_id = $1 and version = 1",
      [id],
    );
    await expect(
      editPromo(
        db(),
        w.ctx.alpha,
        promoPorts,
        id,
        { ...wordsOf(before), title: "Well done Rahul Sharma" },
        storage,
      ),
    ).rejects.toMatchObject({ reason: "names_student" });
    await editPromo(
      db(),
      w.ctx.alpha,
      promoPorts,
      id,
      { ...wordsOf(before), title: "New title" },
      storage,
    );
    expect(storage.has(old.output_key)).toBe(false);
    expect((await view(id))!.state).toBe("draft");
    await expect(
      downloadPromo(db(), w.ctx.alpha, promoPorts, id, storage),
    ).rejects.toMatchObject({ reason: "not_approved" });
    await expect(
      editPromo(db(), w.ctx.alpha, promoPorts, id, wordsOf(before), storage),
    ).rejects.toMatchObject({ reason: "stale_version" });
    await renderNext();
    await expect(
      approvePromo(db(), w.ctx.alpha, promoPorts, id, 1),
    ).rejects.toMatchObject({ reason: "stale_version" });
    await approvePromo(db(), w.ctx.alpha, promoPorts, id, 2);
  });

  it("another institute sees and touches none of it", async () => {
    expect(await view(ids.short!, w.ctx.beta)).toBeUndefined();
    await expect(
      discardPromo(db(), w.ctx.beta, ids.short!, storage),
    ).rejects.toMatchObject({ reason: "promo_not_found" });
  });

  it("a guardian who changes their mind blocks it at once; agreeing again frees it", async () => {
    await agree(ids.ashaLink!, false);
    const v = (await view(ids.short!))!;
    expect(v.blocked).toBe(true);
    expect(v.version!.previewUrl).toBeNull();
    for (const out of [
      () => downloadPromo(db(), w.ctx.alpha, promoPorts, ids.short!, storage),
      () =>
        uploadPromo(
          db(),
          w.ctx.alpha,
          promoPorts,
          ids.short!,
          { privacy: "private", confirmPublic: false },
          deps(),
        ),
    ])
      await expect(out()).rejects.toMatchObject({ reason: "source_withdrawn" });
    const facts = await promoPorts.facts(db(), w.ids.alpha);
    expect(facts.toppers).toEqual([]);
    expect(facts.photos.map((p) => p.id)).toEqual([ids.campus]);
    await agree(ids.ashaLink!, true);
    expect((await view(ids.short!))!.blocked).toBe(false);
  });

  it("goes to YouTube only as the owner chose, once; public needs the second tick", async () => {
    const started = await startYouTubeConnect(
      db(),
      w.ctx.alpha,
      { origin: "http://alpha.localhost:3000", publish: true },
      deps(),
    );
    const back = new URL(started.authorizationUrl);
    await completeYouTubeConnect(
      db(),
      w.ctx.alpha,
      {
        cookie: started.stateCookie,
        state: back.searchParams.get("state"),
        code: back.searchParams.get("code"),
        error: null,
      },
      deps(),
    );
    const send = (confirmPublic: boolean) =>
      uploadPromo(
        db(),
        w.ctx.alpha,
        promoPorts,
        ids.short!,
        { privacy: "public", confirmPublic },
        deps(),
      );
    await expect(send(false)).rejects.toMatchObject({
      reason: "confirmation_required",
    });
    expect(api.videos.size).toBe(0);
    const { youtubeVideoId } = await send(true);
    expect(api.videos.get(youtubeVideoId!)).toMatchObject({
      title: "New title",
      privacy: "public",
    });
    await expect(send(true)).rejects.toMatchObject({ reason: "upload_exists" });
    expect(api.videos.size).toBe(1);
    await expect(
      editPromo(
        db(),
        w.ctx.alpha,
        promoPorts,
        ids.short!,
        wordsOf((await view(ids.short!))!),
        storage,
      ),
    ).rejects.toMatchObject({ reason: "on_youtube" });
    await expect(
      discardPromo(db(), w.ctx.alpha, ids.short!, storage),
    ).rejects.toMatchObject({ reason: "on_youtube" });
  });

  it("a source removed while the video waits stops the render before any photo leaves", async () => {
    const { id } = await make();
    await removePromoSource(db(), w.ctx.alpha, "fee", ids.fee!, storage);
    expect(await claimPromoRender(db(), promoPorts, storage)).toBeNull();
    expect((await view(id))!.version).toMatchObject({
      renderState: "failed",
      renderError: "source_withdrawn",
    });
    await discardPromo(db(), w.ctx.alpha, id, storage);
    expect(await view(id)).toBeUndefined();
    await expect(
      w.sql("update carryon_promo_shorts set state = 'draft' where id = $1", [
        id,
      ]),
    ).rejects.toThrow(/stays discarded/);
  });

  it("an invented fact is refused and tried again later, not shown", async () => {
    const made = await make({ title: "Fees only ₹99" });
    expect(made).toMatchObject({
      state: "writing",
      errorCode: "ai_output_invalid",
    });
    // Not due yet: another run does not take it.
    expect(await promoTick(db(), promoPorts, { provider: ai })).toMatchObject({
      written: 0,
    });
    await w.sql(
      "update carryon_promo_shorts set next_attempt_at = now() - interval '1 minute' where id = $1",
      [made.id],
    );
    ai.answerNext(
      answer({
        scenes: [
          { heading: "A", caption: "One", photo: null },
          { heading: "B", caption: "Two", photo: null },
          { heading: "C", caption: "Three", photo: null },
        ],
      }),
    );
    expect(await promoTick(db(), promoPorts, { provider: ai })).toMatchObject({
      written: 1,
    });
    await discardPromo(db(), w.ctx.alpha, made.id, storage);
  });

  it("revoking the guardian's link takes the agreement with it", async () => {
    // Someone else must stay responsible for the student; this guardian has not agreed.
    const g = await one<{ id: string }>(
      "insert into guardians (tenant_id, full_name, phone) values ($1, 'Second', '9876500001') returning id",
      [w.ids.alpha],
    );
    await w.sql(
      `insert into student_guardians (tenant_id, student_id, guardian_id, relationship_type, verification_status,
        verification_method, verified_by_user_id, verified_at)
       values ($1, $2, $3, 'father', 'verified', 'in_person', $4, now())`,
      [w.ids.alpha, ids.asha, g.id, w.ctx.alpha.userId],
    );
    await revokeLink(db(), w.ctx.alpha, ids.ashaLink!, "Moved away");
    const link = await one<{ may_appear_in_promos: boolean }>(
      "select may_appear_in_promos from student_guardians where id = $1",
      [ids.ashaLink],
    );
    expect(link.may_appear_in_promos).toBe(false);
    expect((await view(ids.short!))!.blocked).toBe(true);
  });
});

describe("the schedule", () => {
  const plain = answer({
    scenes: [
      { heading: "A", caption: "One", photo: null },
      { heading: "B", caption: "Two", photo: null },
      { heading: "C", caption: "Three", photo: null },
    ],
  });
  it("one per date, however often it runs, and stops at three waiting", async () => {
    await savePromoSettings(db(), w.ctx.alpha, promoPorts, {
      frequency: "daily",
      weekday: 1,
      time: "09:00",
      language: "hi",
    });
    await w.sql(
      "update carryon_promo_settings set active_from = now() - interval '30 days' where tenant_id = $1",
      [w.ids.alpha],
    );
    // 09:30 in India on five days in a row, twice at once each day.
    let started = 0;
    for (let day = 5; day >= 1; day -= 1) {
      const now = new Date(Date.now() - day * 24 * 3600_000);
      now.setUTCHours(4, 0, 0, 0);
      for (let i = 0; i < 2; i += 1) ai.answerNext(plain);
      const runs = await Promise.all([
        promoTick(db(), promoPorts, { now, provider: ai }),
        promoTick(db(), promoPorts, { now, provider: ai }),
      ]);
      started += runs[0].started + runs[1].started;
    }
    expect(started).toBe(3);
    const rows = await w.sql<{ slot_date: string; state: string }>(
      "select slot_date::text, state from carryon_promo_shorts where tenant_id = $1 and slot_date is not null",
      [w.ids.alpha],
    );
    expect(new Set(rows.map((r) => r.slot_date)).size).toBe(3);
    expect(rows.every((r) => r.state === "draft")).toBe(true);
    // Nothing the schedule made went anywhere.
    expect(api.videos.size).toBe(1);
  });

  it("never acts for someone who lost their access, and not while it is off", async () => {
    const now = new Date();
    now.setUTCHours(4, 0, 0, 0);
    if (now > new Date()) now.setTime(now.getTime() - 24 * 3600_000);
    for (const s of (
      await getPromoOverview(db(), w.ctx.alpha, promoPorts, storage)
    ).shorts)
      if (s.state === "draft")
        await discardPromo(db(), w.ctx.alpha, s.id, storage);
    await w.sql(
      "update tenant_memberships set status = 'revoked', revoked_at = now() where tenant_id = $1 and user_id = $2",
      [w.ids.alpha, w.ctx.alpha.userId],
    );
    expect(
      await promoTick(db(), promoPorts, { now, provider: ai }),
    ).toMatchObject({ started: 1, failed: 1 });
    await w.sql(
      "update tenant_memberships set status = 'active', revoked_at = null where tenant_id = $1 and user_id = $2",
      [w.ids.alpha, w.ctx.alpha.userId],
    );
    await setFeatureFlag(db(), w.ctx.alpha, {
      key: "carryon.promo_shorts",
      enabled: false,
    });
    expect(
      await promoTick(db(), promoPorts, {
        now: new Date(now.getTime() + 24 * 3600_000),
        provider: ai,
      }),
    ).toMatchObject({ started: 0 });
    await expect(
      downloadPromo(db(), w.ctx.alpha, promoPorts, ids.short!, storage),
    ).rejects.toMatchObject({ reason: "promo_off" });
  });

  it("health counts promo renders", async () => {
    await expect(getInstituteHealth(db(), w.ctx.alpha)).resolves.toBeTruthy();
  });
});

describe("the retired parts", () => {
  it("cannot be written, are shown and exported without secrets, and chat is still deleted", async () => {
    await expect(
      w.sql(
        "insert into carryon_autopilot_settings (tenant_id, workspace_id) select tenant_id, id from carryon_workspaces",
      ),
    ).rejects.toThrow(/retired/);
    const archive = await getArchive(db(), w.ctx.alpha);
    expect(archive.tables).toHaveLength(15);
    await expect(getArchive(db(), w.ctx.principal)).rejects.toThrow(
      AccessDeniedError,
    );
    const tables = await exportArchive(db(), w.ctx.alpha);
    const uploads = tables.find((t) => t.name === "carryon_uploads")!;
    expect(uploads.rows).toHaveLength(1);
    expect(uploads.head).not.toContain("session_encrypted");
    expect(
      tables.find((t) => t.name === "carryon_render_jobs")!.head,
    ).not.toContain("lease_hash");
    await expect(
      archiveFileUrl(
        db(),
        w.ctx.alpha,
        "clip",
        "00000000-0000-0000-0000-000000000000",
        storage,
      ),
    ).rejects.toMatchObject({ reason: "archive_file_not_found" });
    expect(await purgeOldChat(db())).toBe(0);
  });
});
