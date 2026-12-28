import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, type Auth } from "@/modules/identity-access/auth";
import type {
  InviteMail,
  InviteResult,
} from "@/modules/identity-access/mailer";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import {
  createPortalAccounts,
  createPortalInviter,
} from "@/modules/identity-access/users";
import { importStudents, previewImport } from "@/modules/student-import";
import {
  canOnboardGuardians,
  createGuardianLogins,
  listGuardianAccess,
  recordMessageAgreement,
  sendGuardianInvites,
  type AccessQuery,
} from "@/modules/students/guardian-access";
import {
  listLinksForStudent,
  updateLinkDetails,
} from "@/modules/students/links";
import {
  listUnverifiedGuardians,
  verifyLinks,
} from "@/modules/students/verify-queue";
import { educationWorld, type EducationWorld } from "./education-setup";

/** Phase 112 (ADR-0107): logins, invitations and message permission for many guardians, with the real sign-in system. */
const ORIGIN = "https://school.example.in";
let w: EducationWorld;
let auth: Auth;
const resets: string[] = [];
const invites: InviteMail[] = [];
let answer: () => InviteResult = () => "sent";
const db = () => w.handle.db;
const list = (query: AccessQuery = {}, context = w.ctx.owner) =>
  listGuardianAccess(db(), context, query);
const find = async (name: string) =>
  (await list({ search: name })).rows.find((r) => r.name === name)!;
const idsOf = async (...names: string[]) =>
  Promise.all(names.map(async (name) => (await find(name)).guardianId));
const logins = (ids: string[], areas = ["fees"], context = w.ctx.owner) =>
  createGuardianLogins(db(), context, createPortalAccounts(auth), ids, areas);
const inviter = () =>
  createPortalInviter(
    auth,
    {
      sendInvite: async (mail) => {
        const result = answer();
        if (result === "sent") invites.push(mail);
        return result;
      },
    },
    { origin: ORIGIN, name: "Demo School" },
  );
const send = (ids: string[], context = w.ctx.owner) =>
  sendGuardianInvites(db(), context, inviter(), ids);
const agree = (ids: string[], how = "in_person", context = w.ctx.owner) =>
  recordMessageAgreement(db(), context, ids, { agreed: true, how });
const audits = (action: string) =>
  w.sql<{ actor_user_id: string; new_values: Record<string, unknown> }>(
    "select actor_user_id, new_values from audit_logs where action = $1 and tenant_id = $2",
    [action, w.ctx.owner.tenantId],
  );
const call = (path: string, body: unknown) =>
  auth.handler(
    new Request(`${ORIGIN}/api/auth${path}`, {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        "x-forwarded-for": "198.51.100.7",
      },
      body: JSON.stringify(body),
    }),
  );

beforeAll(async () => {
  w = await educationWorld("p112");
  const { owner } = w.ctx;
  // What the shared world brings is not part of these tests.
  await w.asOwner(
    "update student_guardians set access_status = 'revoked', revoked_at = now(), revoked_by_user_id = $1",
    [owner.userId],
  );
  const [teacher] = await w.sql<{ email: string }>(
    "select email from users where id = $1",
    [w.ctx.teacherA.userId],
  );
  const rows = [
    ["Aarav", "Class 5 A", "Rekha One", "9811100001", "rekha@example.in"],
    ["Bina", "Class 5 B", "Rekha One", "9811100001", "rekha@example.in"],
    ["Chirag", "Class 5 B", "Mohan Two", "9811100002", "mohan@example.in"],
    ["Divya", "Class 5 B", "Sushila Three", "9811100003", ""],
    ["Esha", "Class 5 B", "Kiran Four", "9811100004", "family@example.in"],
    ["Farhan", "Class 5 B", "Salim Five", "9811100005", "family@example.in"],
    ["Gita", "Class 5 B", "Typo Six", "9811100006", teacher!.email],
    ["Hari", "Class 5 A", "Waits Seven", "9811100007", "waits@example.in"],
    ["Isha", "Class 5 A", "Lata Eight", "9811100008", "lata@example.in"],
  ].map(
    ([name, group, guardian, phone, email], i) =>
      `${name} Bulk,0${i + 1}/06/2014,Female,${group},,${guardian},Mother,${phone},${email}`,
  );
  const bytes = Buffer.from(
    [
      "Student name,Date of birth,Gender,Class,Admission number,Guardian name,Relation,Phone,Email",
      ...rows,
    ].join("\n"),
  );
  const ready = await previewImport(db(), owner, bytes);
  if (ready.status !== "ready") throw new Error(JSON.stringify(ready));
  await importStudents(db(), owner, bytes, ready.fingerprint);
  auth = createAuth({
    db: db(),
    secret: "test-secret-".padEnd(40, "x"),
    baseURL: ORIGIN,
    appEnv: "test",
    mailer: { sendPasswordReset: async (mail) => void resets.push(mail.to) },
    loadTenantOrigins: async () => [],
  });
  // Everybody but "Waits Seven" is verified.
  const queue = await listUnverifiedGuardians(db(), owner);
  expect(queue.rows).toHaveLength(9);
  await verifyLinks(
    db(),
    owner,
    queue.rows
      .filter((r) => r.guardianName !== "Waits Seven")
      .map((r) => r.linkId),
    "in_person",
  );
}, 120_000);
afterAll(() => w?.close());

describe("the list", () => {
  it("has verified guardians only, once each, with nothing given by the import or by verifying", async () => {
    const all = await list();
    expect(all.rows.map((r) => [r.name, r.login])).toEqual([
      ["Kiran Four", "shared_email"],
      ["Lata Eight", "none"],
      ["Mohan Two", "none"],
      ["Rekha One", "none"],
      ["Salim Five", "shared_email"],
      ["Sushila Three", "no_email"],
      ["Typo Six", "none"],
    ]);
    for (const row of all.rows)
      expect(row, row.name).toMatchObject({
        messages: "no",
        areas: [],
        needsAreas: true,
      });
    expect((await find("Rekha One")).students.map((s) => s.name)).toEqual([
      "Aarav Bulk",
      "Bina Bulk",
    ]);
    expect(all.groups.map((g) => [g.label, g.count])).toEqual([
      ["Class 5 A", 2],
      ["Class 5 B", 6],
    ]);
  });

  it("filters by class, state, name and phone", async () => {
    const { groups } = await list();
    const names = async (query: AccessQuery) =>
      (await list(query)).rows.map((r) => r.name);
    expect(await names({ group: groups[0]!.value })).toEqual([
      "Lata Eight",
      "Rekha One",
    ]);
    expect(await names({ status: "no_email" })).toEqual([
      "Kiran Four",
      "Salim Five",
      "Sushila Three",
    ]);
    expect(await names({ search: "bina" })).toEqual(["Rekha One"]);
    expect(await names({ search: "11100002" })).toEqual(["Mohan Two"]);
    expect(await names({ status: "invited" })).toEqual([]);
  });

  it("everything is for the owner only, in all branches, and institutes stay apart", async () => {
    const [id] = await idsOf("Mohan Two");
    const north = {
      ...w.ctx.owner,
      branchScope: {
        kind: "limited" as const,
        branchIds: new Set([w.ids.north!]),
      },
    };
    for (const context of [
      w.ctx.principal,
      w.ctx.coordinator,
      w.ctx.accountant,
      w.ctx.teacherA,
      north,
    ]) {
      expect(canOnboardGuardians(context)).toBe(false);
      for (const work of [
        () => list({}, context),
        () => logins([id!], ["fees"], context),
        () => send([id!], context),
        () => agree([id!], "in_person", context),
      ])
        await expect(work()).rejects.toBeInstanceOf(AccessDeniedError);
    }
    const beta = w.ctx.ownerBeta;
    expect((await list({}, beta)).total).toBe(0);
    expect(await logins([id!], ["fees"], beta)).toEqual({
      created: 0,
      skipped: [],
    });
    expect(await agree([id!], "in_person", beta)).toEqual({ guardians: 0 });
    expect(await find("Mohan Two")).toMatchObject({
      login: "none",
      messages: "no",
    });
  });
});

describe("logins, then invitations", () => {
  it("makes logins from the recorded emails, sends nothing, and names who got none", async () => {
    // An earlier choice for one child stays.
    const [aarav] = await w.sql<{ id: string }>(
      "select id from students where full_name = 'Aarav Bulk'",
    );
    const [link] = await listLinksForStudent(db(), w.ctx.owner, aarav!.id);
    await updateLinkDetails(db(), w.ctx.owner, link!.id, {
      relationshipType: "mother",
      permittedAccess: ["results"],
    });
    const [waits] = await w.sql<{ id: string }>(
      "select id from guardians where full_name = 'Waits Seven'",
    );
    const everyone = (await list()).rows
      .filter((r) => r.name !== "Lata Eight")
      .map((r) => r.guardianId);
    const result = await logins([...everyone, waits!.id], ["fees", "notices"]);
    expect(result).toEqual({
      created: 2,
      skipped: [
        { name: "Kiran Four", reason: "shared_email" },
        { name: "Salim Five", reason: "shared_email" },
        { name: "Sushila Three", reason: "no_email" },
        { name: "Typo Six", reason: "unavailable" },
        { name: "Waits Seven", reason: "changed" },
      ],
    });
    expect([resets, invites]).toEqual([[], []]);
    expect((await list({ status: "waiting" })).rows.map((r) => r.name)).toEqual(
      ["Mohan Two", "Rekha One"],
    );
    const areas = await w.sql<{ name: string; areas: string[] }>(
      `select s.full_name as name, l.permitted_access as areas from student_guardians l
       join students s on s.id = l.student_id join guardians g on g.id = l.guardian_id
       where g.full_name in ('Rekha One', 'Typo Six') order by 1`,
    );
    expect(areas).toEqual([
      { name: "Aarav Bulk", areas: ["results"] },
      { name: "Bina Bulk", areas: ["fees", "notices"] },
      { name: "Gita Bulk", areas: [] },
    ]);
    // A staff account did not become a parent.
    expect(
      await w.sql(
        `select 1 from user_role_assignments mr join roles r on r.id = mr.role_id
         join tenant_memberships m on m.id = mr.membership_id where m.user_id = $1 and r.key = 'parent'`,
        [w.ctx.teacherA.userId],
      ),
    ).toEqual([]);
    expect(await logins(await idsOf("Mohan Two"))).toEqual({
      created: 0,
      skipped: [{ name: "Mohan Two", reason: "changed" }],
    });
  });

  it("a failed or impossible invitation stays waiting", async () => {
    const ids = await idsOf("Mohan Two", "Rekha One");
    answer = () => "failed";
    expect(await send(ids)).toEqual({
      sent: 0,
      failed: 2,
      notConfigured: false,
    });
    answer = () => "not_configured";
    expect(await send(ids)).toEqual({
      sent: 0,
      failed: 0,
      notConfigured: true,
    });
    answer = () => "sent";
    expect((await list({ status: "waiting" })).total).toBe(2);
    expect(await audits("guardian.portal_invited")).toEqual([]);
  });

  it("sends one email each, however often it is pressed, and only to waiting logins", async () => {
    const ids = await idsOf("Mohan Two", "Rekha One", "Lata Eight");
    const twice = await Promise.all([send(ids), send(ids)]);
    expect(twice[0].sent + twice[1].sent).toBe(2);
    expect(invites.map((x) => x.to).sort()).toEqual([
      "mohan@example.in",
      "rekha@example.in",
    ]);
    expect(await send(ids)).toMatchObject({ sent: 0, failed: 0 });
    expect((await list({ status: "invited" })).rows.map((r) => r.name)).toEqual(
      ["Mohan Two", "Rekha One"],
    );
    const entries = await audits("guardian.portal_invited");
    expect(entries.map((x) => x.actor_user_id)).toEqual([
      w.ctx.owner.userId,
      w.ctx.owner.userId,
    ]);
    expect(JSON.stringify(entries)).not.toContain("@");
  });

  it("the link chooses a password once, within 7 days, and that ends every other open link", async () => {
    const mohan = invites.find((x) => x.to === "mohan@example.in")!;
    const token = new URL(mohan.setupUrl!).searchParams.get("token")!;
    const [life] = await w.sql<{ days: number }>(
      "select extract(epoch from expires_at - now())::int / 86400.0 as days from verifications where identifier = $1",
      [`reset-password:${token}`],
    );
    expect(Number(life!.days)).toBeGreaterThan(6.9);
    expect(Number(life!.days)).toBeLessThanOrEqual(7);
    // The parent also asked for a reset.
    await call("/request-password-reset", { email: "mohan@example.in" });
    const open = () =>
      w.sql(
        "select 1 from verifications v join users u on u.id::text = v.value where u.email = 'mohan@example.in'",
      );
    // This invitation, the two that did not go out, and the reset.
    expect((await open()).length).toBeGreaterThan(2);
    const newPassword = "a-good-long-password";
    const choose = () => call("/reset-password", { newPassword, token });
    expect((await choose()).status).toBe(200);
    expect((await choose()).status).toBe(400);
    expect(await open()).toHaveLength(0);
    const signedIn = await call("/sign-in/email", {
      email: "mohan@example.in",
      password: newPassword,
    });
    expect(signedIn.status).toBe(200);
  });

  it("someone who already has a password is told to sign in, without a link that opens the account", async () => {
    const [user] = await w.sql<{ id: string }>(
      "select id from users where email = 'mohan@example.in'",
    );
    expect(
      await inviter().send({ userId: user!.id, email: "mohan@example.in" }),
    ).toBe("sent");
    expect(invites.at(-1)).toMatchObject({
      setupUrl: null,
      signInUrl: `${ORIGIN}/sign-in`,
    });
  });
});

describe("message permission", () => {
  it("is recorded only with the ticked box and how they agreed", async () => {
    const ids = await idsOf("Mohan Two");
    for (const input of [
      { agreed: false, how: "in_person" },
      { agreed: true, how: "" },
      { agreed: true, how: "import" },
    ])
      await expect(
        recordMessageAgreement(db(), w.ctx.owner, ids, input),
      ).rejects.toThrow();
    expect((await find("Mohan Two")).messages).toBe("no");
  });

  it("covers every verified child of the ticked guardians, nobody else, and says who and how", async () => {
    const [waits] = await w.sql<{ id: string }>(
      "select id from guardians where full_name = 'Waits Seven'",
    );
    const ids = await idsOf("Rekha One", "Mohan Two");
    expect(await agree([...ids, waits!.id], "admission_form")).toEqual({
      guardians: 2,
    });
    const agreed = await w.sql<{ name: string }>(
      `select distinct g.full_name as name from student_guardians l join guardians g on g.id = l.guardian_id
       where l.may_receive_messages and l.access_status = 'active' order by 1`,
    );
    expect(agreed.map((x) => x.name)).toEqual(["Mohan Two", "Rekha One"]);
    const entries = await audits("student_guardian.messages_agreed");
    expect(entries).toHaveLength(3);
    for (const entry of entries)
      expect(entry).toEqual({
        actor_user_id: w.ctx.owner.userId,
        new_values: {
          mayReceiveMessages: true,
          how: "admission_form",
          together: 2,
        },
      });
    expect(await agree(ids)).toEqual({ guardians: 0 });
  });

  it("does not switch it on again where it was taken back or the link was revoked", async () => {
    const [chirag] = await w.sql<{ id: string }>(
      "select id from students where full_name = 'Chirag Bulk'",
    );
    const [link] = await listLinksForStudent(db(), w.ctx.owner, chirag!.id);
    await updateLinkDetails(db(), w.ctx.owner, link!.id, {
      relationshipType: "mother",
      mayReceiveMessages: false,
      permittedAccess: ["fees"],
    });
    const [lata] = await w.sql<{ id: string }>(
      "select l.id from student_guardians l join guardians g on g.id = l.guardian_id where g.full_name = 'Lata Eight'",
    );
    await w.sql(
      "insert into audit_logs (tenant_id, actor_user_id, action, resource_type, resource_id) values ($1, $2, 'student_guardian.revoked', 'student_guardian', $3)",
      [w.ctx.owner.tenantId, w.ctx.owner.userId, lata!.id],
    );
    expect((await find("Mohan Two")).messages).toBe("stopped");
    expect((await find("Lata Eight")).messages).toBe("stopped");
    expect(await agree(await idsOf("Mohan Two", "Lata Eight"))).toEqual({
      guardians: 0,
    });
  });
});

it("1,000 guardians are listed quickly", async () => {
  const { tenantId, userId } = w.ctx.owner;
  await w.asOwner(
    `with s as (insert into students (tenant_id, full_name) select $1, 'Many ' || i from generate_series(1, 1000) i returning id, full_name),
      g as (insert into guardians (tenant_id, full_name, phone) select $1, full_name, '9000000000' from s returning id, full_name)
     insert into student_guardians (tenant_id, student_id, guardian_id, relationship_type, verification_status, verification_method, verified_by_user_id, verified_at)
     select $1, s.id, g.id, 'mother', 'verified', 'in_person', $2, now() from s join g using (full_name)`,
    [tenantId, userId],
  );
  const started = Date.now();
  const all = await list({ status: "no_messages" });
  expect(all.total).toBeGreaterThan(1000);
  expect(all.rows).toHaveLength(50);
  expect(Date.now() - started).toBeLessThan(3000);
});
