import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { ZodError } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
import { resolveAccess } from "@/modules/identity-access/access";
import {
  assignRoleUnchecked,
  bootstrapOwnerUnchecked,
  grantMembershipUnchecked,
  setBranchScopeUnchecked,
} from "@/modules/identity-access/membership-store";
import {
  AccessDeniedError,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { ensureRoleTemplates } from "@/modules/identity-access/role-sync";
import {
  createBranch,
  createProgram,
  archiveBranch,
  archiveProgram,
  offerProgramAtBranch,
  withdrawProgramFromBranch,
} from "@/modules/organisation";
import {
  findPublicBranch,
  findPublicProgram,
  getPublicSite,
  setBranchPublic,
  setProgramPublic,
  updateInstituteContact,
  updatePublicSite,
} from "@/modules/public-site";
import { templateClause } from "./template-db";

/**
 * Phase 08 acceptance tests on a real, throwaway PostgreSQL database: nothing is public by default, only listed
 * and active content appears, contact details need approval, another institute's content never leaks, and every
 * change needs permission and is audited.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_pub_${process.pid}_${Date.now()}`;
const testUrl = (() => {
  const url = new URL(adminUrl);
  url.pathname = `/${testDbName}`;
  return url.toString();
})();
const testEnv = {
  ...process.env,
  DATABASE_URL: testUrl,
  APP_ENV: "test",
  NODE_ENV: "test",
} as NodeJS.ProcessEnv;

let handle: DbHandle;
const script = { userId: null, source: "script" as const };

async function sql<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
) {
  const { rows } = await handle.pool.query(text, params);
  return rows as T[];
}
async function makeUser(email: string): Promise<string> {
  const [row] = await sql<{ id: string }>(
    "insert into users (name, email) values ($1, $2) returning id",
    [email.split("@")[0], email],
  );
  return row!.id;
}
async function makeTenant(slug: string): Promise<string> {
  const [row] = await sql<{ id: string }>(
    "insert into tenants (slug, name) values ($1, $2) returning id",
    [slug, `Institute ${slug}`],
  );
  await sql(
    "insert into tenant_settings (tenant_id, contact_phone, contact_email, address_line, city) values ($1, '+91 11111 11111', 'private@example.in', '1 Test Road', 'Testville')",
    [row!.id],
  );
  return row!.id;
}
async function member(
  tenantId: string,
  email: string,
  roleKey: string,
): Promise<string> {
  const userId = await makeUser(email);
  await grantMembershipUnchecked(handle.db, { tenantId, userId }, script);
  await assignRoleUnchecked(handle.db, { tenantId, userId, roleKey }, script);
  return userId;
}
async function contextOf(
  userId: string,
  tenantId: string,
): Promise<AccessContext> {
  const result = await resolveAccess(handle.db, { userId, tenantId });
  if (!result.ok) throw new Error(`expected access, got ${result.reason}`);
  return result.context;
}
const auditRows = (action: string, tenantId: string) =>
  sql<{
    actor_user_id: string | null;
    previous_values: Record<string, unknown> | null;
    new_values: Record<string, unknown> | null;
  }>(
    `select actor_user_id, previous_values, new_values from audit_logs
      where action = $1 and tenant_id = $2 order by created_at, id`,
    [action, tenantId],
  );

const ids = {} as Record<string, string>;
let owner: AccessContext;
let ownerBeta: AccessContext;
let principal: AccessContext;
let teacher: AccessContext;
let limited: AccessContext;
const f = {} as Record<
  "school" | "coaching" | "north" | "south" | "betaProgram" | "betaBranch",
  string
>;

beforeAll(async () => {
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${testDbName}"${templateClause()}`);
  await admin.end();
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], {
    env: testEnv,
    stdio: "ignore",
  });
  handle = createDb(testUrl, { max: 4 });

  ids.alpha = await makeTenant("alpha");
  ids.beta = await makeTenant("beta");
  await ensureRoleTemplates(handle.db, ids.alpha);
  await ensureRoleTemplates(handle.db, ids.beta);
  const ownerAlpha = await makeUser("owner-alpha@example.in");
  const ownerBetaId = await makeUser("owner-beta@example.in");
  await bootstrapOwnerUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: ownerAlpha },
    script,
  );
  await bootstrapOwnerUnchecked(
    handle.db,
    { tenantId: ids.beta, userId: ownerBetaId },
    script,
  );
  const principalId = await member(
    ids.alpha,
    "principal@example.in",
    "principal",
  );
  const teacherId = await member(ids.alpha, "teacher@example.in", "teacher");
  const coordinatorId = await member(
    ids.alpha,
    "coordinator@example.in",
    "branch_coordinator",
  );
  owner = await contextOf(ownerAlpha, ids.alpha);
  ownerBeta = await contextOf(ownerBetaId, ids.beta);
  principal = await contextOf(principalId, ids.alpha);
  teacher = await contextOf(teacherId, ids.alpha);

  f.school = (
    await createProgram(handle.db, owner, {
      code: "school",
      name: "School",
      academicModel: "school",
    })
  ).id;
  f.coaching = (
    await createProgram(handle.db, owner, {
      code: "coaching",
      name: "Coaching",
      academicModel: "coaching",
    })
  ).id;
  f.north = (
    await createBranch(handle.db, owner, {
      code: "north",
      name: "North",
      addressLine: "5 North Road",
      city: "Hansi",
      contactPhone: "+91 22222 22222",
      contactEmail: "north@example.in",
    })
  ).id;
  f.south = (
    await createBranch(handle.db, owner, { code: "south", name: "South" })
  ).id;
  await offerProgramAtBranch(handle.db, owner, {
    branchId: f.north,
    programId: f.school,
  });
  await offerProgramAtBranch(handle.db, owner, {
    branchId: f.south,
    programId: f.coaching,
  });
  f.betaProgram = (
    await createProgram(handle.db, ownerBeta, {
      code: "beta-only",
      name: "Beta Only Program",
      academicModel: "school",
    })
  ).id;
  f.betaBranch = (
    await createBranch(handle.db, ownerBeta, {
      code: "beta-main",
      name: "Beta Main",
    })
  ).id;
  await setProgramPublic(handle.db, ownerBeta, f.betaProgram, {
    listed: true,
    summary: "Secret beta summary",
  });
  await setBranchPublic(handle.db, ownerBeta, f.betaBranch, {
    listed: true,
    contactApproved: false,
  });

  await setBranchScopeUnchecked(
    handle.db,
    {
      tenantId: ids.alpha,
      userId: coordinatorId,
      branchIds: [f.north],
    },
    script,
  );
  limited = await contextOf(coordinatorId, ids.alpha);
}, 120_000);

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

describe("nothing is public by default", () => {
  it("shows no programs, branches, text or contact until someone publishes", async () => {
    const site = await getPublicSite(handle.db, ids.alpha);
    expect(site).toEqual({
      intro: null,
      about: null,
      contact: null,
      programs: [],
      branches: [],
    });
  });
});

describe("listing", () => {
  it("shows only listed, active programs and branches, linked only to each other", async () => {
    await setProgramPublic(handle.db, owner, f.school, {
      listed: true,
      summary: "Classes 1 to 10.",
    });
    await setBranchPublic(handle.db, owner, f.north, {
      listed: true,
      contactApproved: false,
    });
    const site = await getPublicSite(handle.db, ids.alpha);
    expect(site.programs).toEqual([
      {
        code: "school",
        name: "School",
        academicModel: "school",
        summary: "Classes 1 to 10.",
        branches: [{ code: "north", name: "North" }],
      },
    ]);
    expect(site.branches).toHaveLength(1);
    // The unlisted Coaching program and South branch are not even named through the links.
    expect(JSON.stringify(site)).not.toMatch(/Coaching|South|south|coaching/);
  });

  it("the public result carries no database ids and no tenant id", async () => {
    const site = await getPublicSite(handle.db, ids.alpha);
    const text = JSON.stringify(site);
    for (const id of Object.values(ids).concat(Object.values(f)))
      expect(text).not.toContain(id);
  });

  it("branch phone and email stay hidden until that branch's contact is approved", async () => {
    let branch = findPublicBranch(
      await getPublicSite(handle.db, ids.alpha),
      "north",
    )!;
    expect(branch.phone).toBeNull();
    expect(branch.email).toBeNull();
    expect(branch.address.line).toBe("5 North Road");
    await setBranchPublic(handle.db, owner, f.north, {
      listed: true,
      contactApproved: true,
    });
    branch = findPublicBranch(
      await getPublicSite(handle.db, ids.alpha),
      "north",
    )!;
    expect(branch.phone).toBe("+91 22222 22222");
    expect(branch.email).toBe("north@example.in");
  });

  it("unlisting a branch hides it and withdraws its contact approval", async () => {
    await setBranchPublic(handle.db, owner, f.north, {
      listed: false,
      contactApproved: false,
    });
    expect(
      findPublicBranch(await getPublicSite(handle.db, ids.alpha), "north"),
    ).toBeNull();
    await setBranchPublic(handle.db, owner, f.north, {
      listed: true,
      contactApproved: false,
    });
    expect(
      findPublicBranch(await getPublicSite(handle.db, ids.alpha), "north")!
        .phone,
    ).toBeNull();
  });

  it("a withdrawn link, an archived branch and an archived program disappear", async () => {
    await withdrawProgramFromBranch(handle.db, owner, {
      branchId: f.north,
      programId: f.school,
    });
    let site = await getPublicSite(handle.db, ids.alpha);
    expect(site.programs[0]!.branches).toEqual([]);
    expect(site.branches[0]!.programs).toEqual([]);
    await offerProgramAtBranch(handle.db, owner, {
      branchId: f.north,
      programId: f.school,
    });

    await archiveBranch(handle.db, owner, f.north);
    site = await getPublicSite(handle.db, ids.alpha);
    expect(site.branches).toEqual([]);
    expect(findPublicProgram(site, "school")!.branches).toEqual([]);

    await archiveProgram(handle.db, owner, f.school);
    expect((await getPublicSite(handle.db, ids.alpha)).programs).toEqual([]);
  });

  it("the database refuses contact approval on an unlisted branch", async () => {
    await expect(
      sql("update branches set public_contact_approved = true where id = $1", [
        f.south,
      ]),
    ).rejects.toThrow(/branches_contact_approval_needs_listing/);
  });
});

describe("institute text and contact", () => {
  it("shows the intro and about text, and the institute contact only once approved", async () => {
    await updatePublicSite(handle.db, owner, {
      publicIntro: "Welcome.",
      publicAbout: "First.\n\nSecond.",
      contactApproved: false,
    });
    let site = await getPublicSite(handle.db, ids.alpha);
    expect(site.intro).toBe("Welcome.");
    expect(site.about).toBe("First.\n\nSecond.");
    expect(site.contact).toBeNull();
    expect(JSON.stringify(site)).not.toMatch(/private@example|11111|Testville/);

    await updatePublicSite(handle.db, owner, {
      publicIntro: "Welcome.",
      publicAbout: "First.\n\nSecond.",
      contactApproved: true,
    });
    site = await getPublicSite(handle.db, ids.alpha);
    expect(site.contact).toEqual({
      phone: "+91 11111 11111",
      email: "private@example.in",
      address: {
        line: "1 Test Road",
        city: "Testville",
        state: null,
        postalCode: null,
      },
    });
  });

  it("rejects over-long text, in the service and in the database", async () => {
    await expect(
      updatePublicSite(handle.db, owner, {
        publicIntro: "x".repeat(301),
        contactApproved: false,
      }),
    ).rejects.toBeInstanceOf(ZodError);
    await expect(
      sql("update tenant_settings set public_about = repeat('x', 4001)"),
    ).rejects.toThrow(/tenant_settings_public_text_length/);
  });
});

describe("institute contact details", () => {
  it("are saved, shown only while approved, and never put in the audit log", async () => {
    await updateInstituteContact(handle.db, owner, {
      contactPhone: "+91 77777 12345",
      contactEmail: "info@example.in",
      addressLine: "9 New Road",
      city: "Hansi",
      state: "Haryana",
      postalCode: "125033",
    });
    // Approval is still on from the previous test, so the new details are public now.
    let site = await getPublicSite(handle.db, ids.alpha);
    expect(site.contact).toMatchObject({
      phone: "+91 77777 12345",
      email: "info@example.in",
      address: { line: "9 New Road", city: "Hansi", postalCode: "125033" },
    });
    await updatePublicSite(handle.db, owner, {
      publicIntro: "Welcome.",
      publicAbout: "First.\n\nSecond.",
      contactApproved: false,
    });
    site = await getPublicSite(handle.db, ids.alpha);
    expect(site.contact).toBeNull();
    expect(JSON.stringify(site)).not.toMatch(/77777|info@example|New Road/);

    const rows = await auditRows("institute.contact_updated", ids.alpha);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.new_values).toEqual({
      changedFields: [
        "contactPhone",
        "contactEmail",
        "addressLine",
        "city",
        "state",
        "postalCode",
      ],
    });
    expect(JSON.stringify(rows[0])).not.toMatch(/77777|info@example|New Road/);
    // restore approval for the later tests
    await updatePublicSite(handle.db, owner, {
      publicIntro: "Welcome.",
      publicAbout: "First.\n\nSecond.",
      contactApproved: true,
    });
  });

  it("refuse a bad phone or email, and a person who may not publish", async () => {
    await expect(
      updateInstituteContact(handle.db, owner, {
        contactPhone: "call me",
        contactEmail: "not-an-email",
      }),
    ).rejects.toBeInstanceOf(ZodError);
    for (const person of [principal, teacher, limited]) {
      await expect(
        updateInstituteContact(handle.db, person, {
          contactPhone: "+91 1 2 3 4 5 6",
        }),
      ).rejects.toBeInstanceOf(AccessDeniedError);
    }
  });

  it("saving the same details again writes no audit row", async () => {
    const before = (await auditRows("institute.contact_updated", ids.alpha))
      .length;
    const result = await updateInstituteContact(handle.db, owner, {
      contactPhone: "+91 77777 12345",
      contactEmail: "info@example.in",
      addressLine: "9 New Road",
      city: "Hansi",
      state: "Haryana",
      postalCode: "125033",
    });
    expect(result.changed).toBe(false);
    expect(
      (await auditRows("institute.contact_updated", ids.alpha)).length,
    ).toBe(before);
  });
});

describe("another institute", () => {
  it("never sees alpha's content, and alpha never sees beta's", async () => {
    const beta = await getPublicSite(handle.db, ids.beta);
    expect(beta.programs.map((p) => p.code)).toEqual(["beta-only"]);
    expect(beta.branches.map((b) => b.code)).toEqual(["beta-main"]);
    expect(beta.intro).toBeNull();
    expect(JSON.stringify(beta)).not.toMatch(/Welcome|School|North|Coaching/);

    const alpha = await getPublicSite(handle.db, ids.alpha);
    expect(JSON.stringify(alpha)).not.toMatch(/beta|Beta/);
    expect(findPublicProgram(alpha, "beta-only")).toBeNull();
  });

  it("an owner of one institute cannot change another's program or branch", async () => {
    await expect(
      setProgramPublic(handle.db, ownerBeta, f.coaching, {
        listed: true,
        summary: undefined,
      }),
    ).rejects.toThrow(/not found/);
    await expect(
      setBranchPublic(handle.db, ownerBeta, f.south, {
        listed: true,
        contactApproved: false,
      }),
    ).rejects.toThrow(/not found/);
  });
});

describe("who may change the public site", () => {
  it("refuses a principal, a teacher and a branch-limited person, and changes nothing", async () => {
    const before = await getPublicSite(handle.db, ids.alpha);
    for (const person of [principal, teacher, limited]) {
      await expect(
        updatePublicSite(handle.db, person, {
          publicIntro: "Defaced",
          contactApproved: true,
        }),
      ).rejects.toBeInstanceOf(AccessDeniedError);
      await expect(
        setProgramPublic(handle.db, person, f.coaching, {
          listed: true,
          summary: "Defaced",
        }),
      ).rejects.toBeInstanceOf(AccessDeniedError);
      await expect(
        setBranchPublic(handle.db, person, f.south, {
          listed: true,
          contactApproved: false,
        }),
      ).rejects.toBeInstanceOf(AccessDeniedError);
    }
    expect(await getPublicSite(handle.db, ids.alpha)).toEqual(before);
  });

  it("refuses to change an archived program or branch", async () => {
    await expect(
      setProgramPublic(handle.db, owner, f.school, {
        listed: true,
        summary: undefined,
      }),
    ).rejects.toThrow(/archived/);
  });
});

describe("audit", () => {
  it("records each change with the owner as actor, and never the text itself", async () => {
    const rows = await auditRows("public_site.updated", ids.alpha);
    expect(rows.length).toBeGreaterThanOrEqual(2);
    for (const row of rows) {
      expect(row.actor_user_id).not.toBeNull();
      expect(JSON.stringify(row)).not.toContain("First.");
      expect(JSON.stringify(row)).not.toContain("Welcome");
    }
    const first = rows[0]!;
    expect(first.new_values).toMatchObject({
      publicIntroLength: 8,
      publicAboutLength: 15,
    });
    const branchRows = await auditRows("branch.public_updated", ids.alpha);
    expect(branchRows.length).toBeGreaterThanOrEqual(3);
    expect(
      await auditRows("program.public_updated", ids.alpha),
    ).not.toHaveLength(0);
  });

  it("a save that changes nothing writes no audit row", async () => {
    const before = (await auditRows("public_site.updated", ids.alpha)).length;
    const result = await updatePublicSite(handle.db, owner, {
      publicIntro: "Welcome.",
      publicAbout: "First.\n\nSecond.",
      contactApproved: true,
    });
    expect(result.changed).toBe(false);
    expect((await auditRows("public_site.updated", ids.alpha)).length).toBe(
      before,
    );
  });
});
