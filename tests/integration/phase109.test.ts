import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import { importStudents, previewImport } from "@/modules/student-import";
import { listLinksForStudent, revokeLink } from "@/modules/students/links";
import { createStudent } from "@/modules/students/students";
import { createGuardian } from "@/modules/students/guardians";
import {
  canVerifyGuardians,
  countUnverifiedGuardians,
  listUnverifiedGuardians,
  NO_GROUP,
  verifyLinks,
  type VerifyQuery,
} from "@/modules/students/verify-queue";
import { educationWorld, type EducationWorld } from "./education-setup";

/** Phase 109 (ADR-0105): verifying many guardians at once, on a real database. */
let w: EducationWorld;
const list = (query: VerifyQuery = {}, context = w.ctx.owner) =>
  listUnverifiedGuardians(w.handle.db, context, query);
const names = async (query: VerifyQuery) =>
  (await list(query)).rows.map((r) => r.studentName);
const linkOf = async (student: string) =>
  (await list({ search: student })).rows[0]!.linkId;
const total = async (table: string) =>
  (await w.sql<{ n: number }>(`select count(*)::int as n from ${table}`))[0]!.n;

beforeAll(async () => {
  w = await educationWorld("p109");
  const { owner } = w.ctx;
  // Whatever the shared world brings is not part of these tests.
  await w.sql(
    "update student_guardians set verification_status = 'verified', verification_method = 'other', verified_at = now(), verified_by_user_id = $1 where verification_status = 'unverified'",
    [owner.userId],
  );
  const rows = [
    ["Aarav Import", "Class 5 A", "Rekha Import", "9811100001"],
    ["Bina Import", "Class 5 A", "Rekha Import", "9811100001"],
    ["Chirag Import", "Class 5 B", "Mohan Lal", "9811100002"],
    ["Divya Import", "Class 5 B", "Sushila Lal", "9811100003"],
    ["Esha Import", "Class 5 B", "Kiran Lal", "9811100004"],
  ].map(
    ([name, group, guardian, phone], i) =>
      `${name},0${i + 1}/06/2014,Female,${group},,${guardian},Mother,${phone},`,
  );
  const bytes = Buffer.from(
    [
      "Student name,Date of birth,Gender,Class,Admission number,Guardian name,Relation,Phone,Email",
      ...rows,
    ].join("\n"),
  );
  const ready = await previewImport(w.handle.db, owner, bytes);
  if (ready.status !== "ready") throw new Error(JSON.stringify(ready));
  await importStudents(w.handle.db, owner, bytes, ready.fingerprint);
  // One added by hand on an earlier day, in no class.
  const { id } = await createStudent(w.handle.db, owner, {
    fullName: "Farhan Earlier",
  });
  await createGuardian(
    w.handle.db,
    owner,
    { fullName: "Salim Earlier", phone: "98222 00005" },
    {
      studentId: id,
      details: {
        relationshipType: "father",
        isPrimaryContact: true,
        mayReceiveMessages: false,
        permittedAccess: [],
      },
    },
  );
  // 19:30 UTC is already the next day in India.
  await w.sql(
    "update student_guardians set created_at = '2026-03-10T19:30:00Z' where student_id = $1",
    [id],
  );
}, 120_000);
afterAll(() => w?.close());

describe("who may verify many at once", () => {
  it("is who may verify on a student's page: owner and principal, not teachers or the office", async () => {
    expect(canVerifyGuardians(w.ctx.owner)).toBe(true);
    expect(canVerifyGuardians(w.ctx.principal)).toBe(true);
    const id = await linkOf("Aarav");
    for (const context of [
      w.ctx.teacherA,
      w.ctx.coordinator,
      w.ctx.accountant,
    ]) {
      expect(canVerifyGuardians(context)).toBe(false);
      expect(await countUnverifiedGuardians(w.handle.db, context)).toBe(0);
      await expect(list({}, context)).rejects.toBeInstanceOf(AccessDeniedError);
      await expect(
        verifyLinks(w.handle.db, context, [id], "in_person"),
      ).rejects.toBeInstanceOf(AccessDeniedError);
    }
  });

  it("needs all branches", async () => {
    const north = {
      ...w.ctx.principal,
      branchScope: {
        kind: "limited" as const,
        branchIds: new Set([w.ids.north!]),
      },
    };
    expect(canVerifyGuardians(north)).toBe(false);
    await expect(list({}, north)).rejects.toBeInstanceOf(AccessDeniedError);
  });

  it("keeps institutes apart", async () => {
    const id = await linkOf("Aarav");
    expect((await list({}, w.ctx.ownerBeta)).waiting).toBe(0);
    expect(
      await verifyLinks(w.handle.db, w.ctx.ownerBeta, [id], "in_person"),
    ).toEqual({ verified: 0 });
    expect(await linkOf("Aarav")).toBe(id);
  });
});

describe("the list", () => {
  it("shows every unverified guardian with student and class, and counts for the filters", async () => {
    const queue = await list();
    expect(queue).toMatchObject({ total: 6, waiting: 6, page: 1, pages: 1 });
    expect(await countUnverifiedGuardians(w.handle.db, w.ctx.owner)).toBe(6);
    expect(queue.rows[0]).toMatchObject({
      studentName: "Aarav Import",
      groups: ["Class 5 A"],
      guardianName: "Rekha Import",
      phone: "9811100001",
      relation: "Mother",
    });
    expect(queue.groups.map((g) => [g.label, g.count])).toEqual([
      ["Class 5 A", 2],
      ["Class 5 B", 3],
      ["No class or batch", 1],
    ]);
    // Days are the institute's, the newest first.
    expect(queue.days.map((d) => d.count)).toEqual([5, 1]);
    expect(queue.days[1]!.value).toBe("2026-03-11");
  });

  it("filters by class, day, name and phone, together", async () => {
    const { groups } = await list();
    const fiveB = groups.find((g) => g.label === "Class 5 B")!.value;
    expect(await names({ group: fiveB })).toEqual([
      "Chirag Import",
      "Divya Import",
      "Esha Import",
    ]);
    expect(await names({ group: NO_GROUP })).toEqual(["Farhan Earlier"]);
    expect(await names({ added: "2026-03-11" })).toEqual(["Farhan Earlier"]);
    expect(await names({ search: "rekha" })).toEqual([
      "Aarav Import",
      "Bina Import",
    ]);
    expect(await names({ search: "+91 98222-00005" })).toEqual([
      "Farhan Earlier",
    ]);
    expect(await names({ group: fiveB, search: "9811100003" })).toEqual([
      "Divya Import",
    ]);
    expect(await names({ group: fiveB, search: "rekha" })).toEqual([]);
    expect(await names({ group: "nonsense", added: "nonsense" })).toEqual([]);
    expect((await list({ page: 99 })).page).toBe(1);
  });
});

describe("marking verified", () => {
  it("verifies the ticked ones only, with one log entry each, and sends or creates nothing", async () => {
    const tables = ["notification_deliveries", "tenant_memberships", "users"];
    const before = await Promise.all(tables.map(total));
    const { rows } = await list({ search: "Rekha" });
    const ids = rows.map((r) => r.linkId);
    expect(
      await verifyLinks(
        w.handle.db,
        w.ctx.principal,
        [...ids, ids[0]!],
        "document_checked",
      ),
    ).toEqual({ verified: 2 });
    expect(await Promise.all(tables.map(total))).toEqual(before);
    expect((await list()).waiting).toBe(4);

    const [link] = await listLinksForStudent(
      w.handle.db,
      w.ctx.owner,
      rows[0]!.studentId,
    );
    expect(link).toMatchObject({
      grantsAccess: true,
      verificationMethod: "document_checked",
      mayReceiveMessages: false,
      permittedAccess: [],
    });
    const log = await w.sql<{
      resource_id: string;
      actor_user_id: string;
      new_values: Record<string, unknown>;
    }>(
      "select resource_id, actor_user_id, new_values from audit_logs where action = 'student_guardian.verified' and resource_id = any($1)",
      [ids],
    );
    expect(log.map((x) => x.resource_id).sort()).toEqual([...ids].sort());
    for (const entry of log) {
      expect(entry.actor_user_id).toBe(w.ctx.principal.userId);
      expect(entry.new_values).toMatchObject({
        method: "document_checked",
        together: 2,
      });
      expect(JSON.stringify(entry.new_values)).not.toMatch(/Rekha|98111/);
    }
  });

  it("never gives a revoked link its access back, and leaves one verified meanwhile alone", async () => {
    const [revoked, done, open] = [
      await linkOf("Chirag"),
      await linkOf("Divya"),
      await linkOf("Esha"),
    ];
    await revokeLink(w.handle.db, w.ctx.owner, revoked, "Not the parent");
    // Two people press the button at the same moment: each link is counted and logged once.
    const [a, b] = await Promise.all([
      verifyLinks(w.handle.db, w.ctx.owner, [revoked, done, open], "in_person"),
      verifyLinks(w.handle.db, w.ctx.principal, [open, done], "in_person"),
    ]);
    expect(a.verified + b.verified).toBe(2);
    const [row] = await w.sql<{ verification_status: string; n: number }>(
      "select verification_status, (select count(*)::int from audit_logs where action = 'student_guardian.verified' and resource_id = any($2)) as n from student_guardians where id = $1",
      [revoked, [revoked, done, open]],
    );
    expect(row).toEqual({ verification_status: "unverified", n: 2 });
    expect(await names({})).toEqual(["Farhan Earlier"]);
  });

  it("refuses no method, nothing ticked, and more than a page", async () => {
    const id = await linkOf("Farhan");
    const verify = (ids: string[], method: string) =>
      verifyLinks(w.handle.db, w.ctx.owner, ids, method);
    await expect(verify([id], "")).rejects.toThrow();
    await expect(verify([], "in_person")).rejects.toThrow();
    await expect(verify(["x"], "in_person")).rejects.toThrow();
    await expect(
      verify(
        Array.from({ length: 51 }, () => id),
        "in_person",
      ),
    ).rejects.toThrow();
    expect((await list()).waiting).toBe(1);
  });
});
