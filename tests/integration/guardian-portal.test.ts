import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
import {
  createAuth,
  createTenantOriginLoader,
  type Auth,
} from "@/modules/identity-access/auth";
import { activeTenantDomains } from "@/modules/tenancy/domains";
import type { PasswordResetMail } from "@/modules/identity-access/mailer";
import {
  assignRoleUnchecked,
  bootstrapOwnerUnchecked,
  grantMembershipUnchecked,
  revokeMembershipUnchecked,
} from "@/modules/identity-access/membership-store";
import { resolveAccess } from "@/modules/identity-access/access";
import {
  AccessDeniedError,
  can,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { ensureRoleTemplates } from "@/modules/identity-access/role-sync";
import {
  createPortalAccounts,
  createUserWithPassword,
} from "@/modules/identity-access/users";
import { createGuardian } from "@/modules/students/guardians";
import { linkGuardian, revokeLink, verifyLink } from "@/modules/students/links";
import {
  GuardianAlreadyHasPortalError,
  GuardianNotVerifiedError,
  PortalAccountUnavailableError,
  createGuardianPortalAccess,
  getGuardianPortalAccess,
  revokeGuardianPortalAccess,
} from "@/modules/students/portal-access";
import { GuardianNotFoundError } from "@/modules/students/errors";
import { createStudent } from "@/modules/students/students";
import { templateClause } from "./template-db";

/**
 * Phase 19A.1: a guardian gets a parent-portal login by email (ADR-0024). Driven end to end through Better Auth's
 * HTTP handler on a throwaway database: setup link, choosing a password, signing in, and what that account may do.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");
const testDbName = `institute_os_portal_${process.pid}_${Date.now()}`;
const testUrl = (() => {
  const url = new URL(adminUrl);
  url.pathname = `/${testDbName}`;
  return url.toString();
})();
const ORIGIN = "https://school.example.in";
const script = { userId: null, source: "script" as const };

let handle: DbHandle;
let auth: Auth;
const mails: PasswordResetMail[] = [];
let ipCounter = 0;
const ids = {} as Record<string, string>;
let owner: AccessContext;
let ownerBeta: AccessContext;
let principal: AccessContext;
let assistant: AccessContext; // guardians.manage, no guardians.portal
let counter = 0;

async function sql<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
) {
  const { rows } = await handle.pool.query(text, params);
  return rows as T[];
}
async function call(path: string, body?: unknown) {
  return auth.handler(
    new Request(`${ORIGIN}/api/auth${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "x-forwarded-for": `198.51.100.${++ipCounter % 250}`,
        origin: ORIGIN,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}
const signIn = (email: string, password: string) =>
  call("/sign-in/email", { email, password });
async function waitForMail(count: number) {
  for (let i = 0; i < 50 && mails.length < count; i++)
    await new Promise((r) => setTimeout(r, 20));
  expect(mails.length).toBeGreaterThanOrEqual(count);
  return mails[count - 1]!;
}
const tokenFrom = (mail: PasswordResetMail) =>
  new URL(mail.resetUrl).pathname.split("/").pop()!;

async function makeUser(email: string) {
  const [row] = await sql<{ id: string }>(
    "insert into users (name, email) values ($1, $2) returning id",
    [email.split("@")[0], email],
  );
  return row!.id;
}
async function makeTenant(slug: string) {
  const [row] = await sql<{ id: string }>(
    "insert into tenants (slug, name) values ($1, $2) returning id",
    [slug, `Institute ${slug}`],
  );
  await sql("insert into tenant_settings (tenant_id) values ($1)", [row!.id]);
  await ensureRoleTemplates(handle.db, row!.id);
  return row!.id;
}
async function member(tenantId: string, email: string, roleKey: string) {
  const userId = await makeUser(email);
  await grantMembershipUnchecked(handle.db, { tenantId, userId }, script);
  await assignRoleUnchecked(handle.db, { tenantId, userId, roleKey }, script);
  return userId;
}
async function contextOf(userId: string, tenantId: string) {
  const result = await resolveAccess(handle.db, { userId, tenantId });
  if (!result.ok) throw new Error(`expected access, got ${result.reason}`);
  return result.context;
}
async function userIdOf(email: string) {
  const [row] = await sql<{ id: string }>(
    "select id from users where email = $1",
    [email],
  );
  return row!.id;
}

/** A guardian linked to a new student; verified unless `verified` is false. */
async function guardian(verified = true, context = owner) {
  const { id: studentId } = await createStudent(handle.db, context, {
    fullName: `Portal Student ${++counter}`,
    dateOfBirth: "2014-06-30",
  });
  const { id } = await createGuardian(handle.db, context, {
    fullName: `Portal Guardian ${counter}`,
    phone: "90000 12345",
  });
  const { id: linkId } = await linkGuardian(handle.db, context, {
    studentId,
    guardianId: id,
    details: {
      relationshipType: "mother",
      isPrimaryContact: true,
      mayReceiveMessages: false,
      permittedAccess: ["fees"],
    },
  });
  if (verified) await verifyLink(handle.db, context, linkId, "in_person");
  return { guardianId: id, linkId, studentId };
}
const accounts = () => createPortalAccounts(auth);
const give = (guardianId: string, email: string, context = owner) =>
  createGuardianPortalAccess(handle.db, context, accounts(), guardianId, {
    email,
  });

/** Setup link -> choose password -> sign in. Returns the sign-in response. */
async function setUpAndSignIn(email: string, password: string) {
  const mail = [...mails].reverse().find((m) => m.to === email);
  expect(mail, `setup mail for ${email}`).toBeDefined();
  const reset = await call("/reset-password", {
    newPassword: password,
    token: tokenFrom(mail!),
  });
  expect(reset.status).toBe(200);
  return signIn(email, password);
}

beforeAll(async () => {
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${testDbName}"${templateClause()}`);
  await admin.end();
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], {
    env: { ...process.env, DATABASE_URL: testUrl, APP_ENV: "test" },
    stdio: "ignore",
  });
  handle = createDb(testUrl, { max: 4 });
  ids.alpha = await makeTenant("alpha");
  ids.beta = await makeTenant("beta");
  await sql(
    "update tenants set primary_domain = 'school.example.in' where id = $1",
    [ids.alpha],
  );
  auth = createAuth({
    db: handle.db,
    secret: "test-secret-".padEnd(40, "x"),
    baseURL: ORIGIN,
    appEnv: "test",
    mailer: { sendPasswordReset: async (mail) => void mails.push(mail) },
    loadTenantOrigins: createTenantOriginLoader(
      () => activeTenantDomains(handle.db),
      0,
    ),
  });
  const ownerId = await makeUser("owner-alpha@example.in");
  await bootstrapOwnerUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: ownerId },
    script,
  );
  const ownerBetaId = await makeUser("owner-beta@example.in");
  await bootstrapOwnerUnchecked(
    handle.db,
    { tenantId: ids.beta, userId: ownerBetaId },
    script,
  );
  owner = await contextOf(ownerId, ids.alpha);
  ownerBeta = await contextOf(ownerBetaId, ids.beta);
  principal = await contextOf(
    await member(ids.alpha, "principal@example.in", "principal"),
    ids.alpha,
  );
  assistant = await contextOf(
    await member(ids.alpha, "assistant@example.in", "admission_assistant"),
    ids.alpha,
  );
}, 120_000);

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

describe("giving a guardian portal access (19A.1)", () => {
  it("a verified guardian gets an account with only the parent role, chooses a password from the setup link and signs in", async () => {
    const { guardianId } = await guardian();
    expect(await getGuardianPortalAccess(handle.db, owner, guardianId)).toEqual(
      {
        status: "none",
        mayCreate: true,
      },
    );
    const before = mails.length;
    expect(await give(guardianId, "  Parent.One@Example.IN ")).toEqual({
      change: "created",
    });
    const mail = await waitForMail(before + 1);
    expect(mail.to).toBe("parent.one@example.in");

    const access = await getGuardianPortalAccess(handle.db, owner, guardianId);
    expect(access).toMatchObject({
      status: "active",
      email: "parent.one@example.in",
    });
    const userId = await userIdOf("parent.one@example.in");
    // No password yet: signing in fails until the setup link is used.
    expect(
      (await signIn("parent.one@example.in", "anything at all")).status,
    ).toBe(401);
    const signedIn = await setUpAndSignIn(
      "parent.one@example.in",
      "a parent passphrase",
    );
    expect(signedIn.status).toBe(200);

    const context = await contextOf(userId, ids.alpha);
    expect([...context.permissions]).toEqual(["portal.parent.access"]);
    expect(can(context, "portal.parent.access")).toBe(true);
    expect(can(context, "portal.admin.access")).toBe(false);
    // Nothing for another institute.
    expect(
      (await resolveAccess(handle.db, { userId, tenantId: ids.beta })).ok,
    ).toBe(false);
    const [audit] = await sql<{ new_values: Record<string, unknown> }>(
      "select new_values from audit_logs where action = 'guardian.portal_access_created' and resource_id = $1",
      [guardianId],
    );
    expect(audit!.new_values).toMatchObject({ accountCreated: true });
    expect(JSON.stringify(audit!.new_values)).not.toContain("@");
  });

  it("only a guardian with a verified, active link can be given access", async () => {
    const unverified = await guardian(false);
    await expect(
      give(unverified.guardianId, "parent.two@example.in"),
    ).rejects.toBeInstanceOf(GuardianNotVerifiedError);
    expect(
      await getGuardianPortalAccess(handle.db, owner, unverified.guardianId),
    ).toEqual({ status: "none", mayCreate: false });
    const revoked = await guardian();
    // A student must keep one guardian with access, so a second verified guardian is linked first.
    const { id: backupId } = await createGuardian(handle.db, owner, {
      fullName: `Portal Backup Guardian ${++counter}`,
      phone: "90000 12346",
    });
    const { id: backupLink } = await linkGuardian(handle.db, owner, {
      studentId: revoked.studentId,
      guardianId: backupId,
      details: {
        relationshipType: "father",
        isPrimaryContact: false,
        mayReceiveMessages: false,
        permittedAccess: ["fees"],
      },
    });
    await verifyLink(handle.db, owner, backupLink, "in_person");
    await revokeLink(handle.db, owner, revoked.linkId, "moved away");
    await expect(
      give(revoked.guardianId, "parent.two@example.in"),
    ).rejects.toBeInstanceOf(GuardianNotVerifiedError);
    expect(
      await sql("select 1 from users where email = 'parent.two@example.in'"),
    ).toEqual([]);
  });

  it("needs guardians.portal across all branches; other institutes' and unknown guardians are not found", async () => {
    const { guardianId } = await guardian();
    await expect(
      give(guardianId, "parent.three@example.in", assistant),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      getGuardianPortalAccess(handle.db, assistant, guardianId),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      give(guardianId, "parent.three@example.in", ownerBeta),
    ).rejects.toBeInstanceOf(GuardianNotFoundError);
    await expect(
      revokeGuardianPortalAccess(handle.db, ownerBeta, guardianId),
    ).rejects.toBeInstanceOf(GuardianNotFoundError);
    await expect(
      give("not-an-id", "parent.three@example.in"),
    ).rejects.toBeInstanceOf(GuardianNotFoundError);
    await expect(give(guardianId, "not an email")).rejects.toThrow();
    // The principal has it.
    await give(guardianId, "parent.three@example.in", principal);
    await expect(
      give(guardianId, "parent.three.b@example.in"),
    ).rejects.toBeInstanceOf(GuardianAlreadyHasPortalError);
  });

  it("an email already used by another guardian, or by an account removed from the institute, is refused", async () => {
    const first = await guardian();
    const second = await guardian();
    await give(first.guardianId, "shared.parent@example.in");
    await expect(
      give(second.guardianId, "shared.parent@example.in"),
    ).rejects.toBeInstanceOf(PortalAccountUnavailableError);

    const formerStaff = await member(
      ids.alpha,
      "former.teacher@example.in",
      "teacher",
    );
    await revokeMembershipUnchecked(
      handle.db,
      { tenantId: ids.alpha, userId: formerStaff },
      script,
    );
    await expect(
      give(second.guardianId, "former.teacher@example.in"),
    ).rejects.toBeInstanceOf(PortalAccountUnavailableError);
    // The old membership stays revoked, so the old teacher role does not come back.
    expect(
      (
        await resolveAccess(handle.db, {
          userId: formerStaff,
          tenantId: ids.alpha,
        })
      ).ok,
    ).toBe(false);
  });

  it("an existing account (a teacher who is also a parent) keeps its password and gains only the parent role", async () => {
    const teacherId = await member(
      ids.alpha,
      "teacher.parent@example.in",
      "teacher",
    );
    await sql("update users set email_verified = true where id = $1", [
      teacherId,
    ]);
    const { guardianId } = await guardian();
    await give(guardianId, "teacher.parent@example.in");
    const context = await contextOf(teacherId, ids.alpha);
    expect(can(context, "portal.parent.access")).toBe(true);
    expect(can(context, "portal.admin.access")).toBe(true);
    // Removing parent access keeps the teacher's membership and role.
    expect(
      await revokeGuardianPortalAccess(handle.db, owner, guardianId),
    ).toEqual({ change: "revoked" });
    const after = await contextOf(teacherId, ids.alpha);
    expect(can(after, "portal.parent.access")).toBe(false);
    expect(can(after, "portal.admin.access")).toBe(true);
  });
});

describe("taking portal access away (19A.1)", () => {
  it("a revoked guardian has no access at all, and the same email can be given access again later", async () => {
    const { guardianId } = await guardian();
    const email = "parent.revoked@example.in";
    await give(guardianId, email);
    expect((await setUpAndSignIn(email, "first passphrase ok")).status).toBe(
      200,
    );
    const userId = await userIdOf(email);
    expect(
      await revokeGuardianPortalAccess(handle.db, owner, guardianId),
    ).toEqual({ change: "revoked" });
    expect(
      await revokeGuardianPortalAccess(handle.db, owner, guardianId),
    ).toEqual({ change: "none" });
    const result = await resolveAccess(handle.db, {
      userId,
      tenantId: ids.alpha,
    });
    expect(result.ok).toBe(false);
    expect(await getGuardianPortalAccess(handle.db, owner, guardianId)).toEqual(
      {
        status: "none",
        mayCreate: true,
      },
    );
    const actions = await sql<{ action: string }>(
      "select action from audit_logs where resource_id = $1 order by created_at",
      [guardianId],
    );
    expect(actions.map((a) => a.action)).toContain(
      "guardian.portal_access_revoked",
    );
    // The removed account cannot simply be reused: the owner decides.
    await expect(give(guardianId, email)).rejects.toBeInstanceOf(
      PortalAccountUnavailableError,
    );
  });
});

describe("signing in stays enumeration-safe (19A.1)", () => {
  it("a guardian account, a wrong password and an unknown email get the same answer", async () => {
    const { guardianId } = await guardian();
    const email = "parent.enum@example.in";
    await give(guardianId, email);
    await setUpAndSignIn(email, "the right passphrase");
    const wrong = await signIn(email, "the wrong passphrase");
    const unknown = await signIn(
      "nobody.here@example.in",
      "the wrong passphrase",
    );
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(wrong.status);
    expect(await unknown.json()).toEqual(await wrong.json());
    const reset = (address: string) =>
      call("/request-password-reset", {
        email: address,
        redirectTo: "/reset-password",
      });
    const known = await reset(email);
    const ghost = await reset("ghost.parent@example.in");
    expect(ghost.status).toBe(known.status);
    expect(await ghost.json()).toEqual(await known.json());
  });
});

it("createUserWithPassword still refuses an email a portal account already uses", async () => {
  await expect(
    createUserWithPassword(auth, {
      name: "Someone",
      email: "parent.one@example.in",
      password: "some long passphrase",
    }),
  ).rejects.toThrow();
});
