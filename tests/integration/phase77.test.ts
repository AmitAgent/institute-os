import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { shiftDay } from "@/modules/attendance";
import { resolveAccess } from "@/modules/identity-access/access";
import {
  assignRoleUnchecked,
  grantMembershipUnchecked,
} from "@/modules/identity-access/membership-store";
import type { AccessContext } from "@/modules/identity-access/policy";
import { FeatureOffError } from "@/modules/operations/feature-flags";
import {
  addPickupPerson,
  eraseExpiredVisitors,
  GateError,
  gateView,
  listVisitors,
  markVisitorLeft,
  recordRefusedPickup,
  recordVisitor,
  releaseStudent,
  revokePickupPerson,
  saveVisitorRetention,
  searchGateStudents,
  visitorCounts,
} from "@/modules/operations/gate";
import {
  addMyPickupPerson,
  myChildPickups,
  revokeMyPickupPerson,
} from "@/modules/parent-portal";
import { createGuardian } from "@/modules/students/guardians";
import { linkGuardian, verifyLink } from "@/modules/students/links";
import { educationWorld, type EducationWorld } from "./education-setup";

vi.mock("server-only", () => ({}));

/**
 * Phase 77 (ADR-0082): visitors and pickup. Release only to an active authorised person or a verified guardian;
 * refused attempts recorded; revoked people stay in history; visitor details erased after retention; branch, tenant
 * and family isolation.
 */
let w: EducationWorld;
let parent: AccessContext;
let otherParent: AccessContext;
let guardianId: string;
const db = () => w.handle.db;
const script = { userId: null, source: "script" as const };

const login = async (email: string, roleKey: string) => {
  const [user] = await w.sql<{ id: string }>(
    "insert into users (name, email) values ($1, $1) returning id",
    [email],
  );
  await grantMembershipUnchecked(
    db(),
    { tenantId: w.ids.alpha!, userId: user!.id },
    script,
  );
  await assignRoleUnchecked(
    db(),
    { tenantId: w.ids.alpha!, userId: user!.id, roleKey },
    script,
  );
  const result = await resolveAccess(db(), {
    userId: user!.id,
    tenantId: w.ids.alpha!,
  });
  if (!result.ok) throw new Error("no access");
  return result.context;
};

async function guardianOf(studentId: string | null, email: string) {
  const { id: guardianId } = await createGuardian(db(), w.ctx.owner, {
    fullName: `Parent ${email}`,
    phone: email.startsWith("a") ? "98765 43210" : "98765 43219",
  });
  if (studentId) {
    const { id: linkId } = await linkGuardian(db(), w.ctx.owner, {
      studentId,
      guardianId,
      details: {
        relationshipType: "mother",
        isPrimaryContact: true,
        mayReceiveMessages: false,
        permittedAccess: ["homework"],
      },
    });
    await verifyLink(db(), w.ctx.owner, linkId, "in_person");
  }
  const context = await login(email, "parent");
  await w.sql("update guardians set membership_id = $1 where id = $2", [
    context.membershipId,
    guardianId,
  ]);
  return context;
}

beforeAll(async () => {
  w = await educationWorld("p77");
  const [row] = await w.sql<{ student_id: string }>(
    "select student_id from student_enrollments where id = $1",
    [w.ids.enrollmentA],
  );
  w.ids.studentA = row!.student_id;
  parent = await guardianOf(w.ids.studentA, "a.parent@example.in");
  guardianId = (
    await w.sql<{ id: string }>(
      "select id from guardians where membership_id = $1",
      [parent.membershipId],
    )
  )[0]!.id;
  otherParent = await guardianOf(null, "z.parent@example.in");
}, 300_000);
afterAll(async () => {
  await w?.close();
});

describe("Phase 77: visitors and pickup", () => {
  it("is off until the owner switches it on", async () => {
    await expect(
      recordVisitor(db(), w.ctx.owner, {
        branchId: w.ids.north!,
        visitorName: "Suresh",
        purpose: "delivery",
      }),
    ).rejects.toBeInstanceOf(FeatureOffError);
    expect(await listVisitors(db(), w.ctx.owner)).toBeNull();
    await w.enable("operations.gate");
  });

  it("visitor log: branch scope, left once, details erased after retention while counts stay", async () => {
    const { id } = await recordVisitor(db(), w.ctx.coordinator, {
      branchId: w.ids.north!,
      visitorName: "Suresh Patil",
      phone: "+91 98765 11111",
      purpose: "meeting",
      meetingWith: "Principal",
      passNumber: "V-12",
    });
    await expect(
      recordVisitor(db(), w.ctx.coordinator, {
        branchId: w.ids.south!,
        visitorName: "X",
        purpose: "other",
      }),
    ).rejects.toBeInstanceOf(GateError);
    await expect(
      recordVisitor(db(), w.ctx.coordinator, {
        branchId: w.ids.north!,
        visitorName: "X",
        phone: "12345",
        purpose: "other",
      }),
    ).rejects.toThrow(/10-digit/);
    expect(await listVisitors(db(), w.ctx.coordinatorSouth)).toEqual([]);
    expect(await listVisitors(db(), w.ctx.teacherA)).toBeNull();
    const [entry] = (await listVisitors(db(), w.ctx.owner))!;
    expect(entry).toMatchObject({
      visitorName: "Suresh Patil",
      phone: "9876511111",
      leftAt: null,
    });
    await markVisitorLeft(db(), w.ctx.coordinator, id);
    await expect(markVisitorLeft(db(), w.ctx.coordinator, id)).rejects.toThrow(
      /Already/,
    );
    await expect(
      w.sql("update visitor_entries set visitor_name = 'Y' where id = $1", [
        id,
      ]),
    ).rejects.toThrow(/does not change/);
    await expect(
      w.sql("delete from visitor_entries where id = $1", [id]),
    ).rejects.toThrow(/erased, not deleted/);

    await expect(
      saveVisitorRetention(db(), w.ctx.coordinator, 30),
    ).rejects.toBeInstanceOf(GateError);
    await saveVisitorRetention(db(), w.ctx.principal, 30);
    const later = new Date(Date.now() + 31 * 86_400_000);
    expect(await eraseExpiredVisitors(db(), new Date())).toBe(0);
    expect(await eraseExpiredVisitors(db(), later)).toBe(1);
    const [erased] = (await listVisitors(db(), w.ctx.owner))!;
    expect(erased).toMatchObject({
      erased: true,
      visitorName: null,
      phone: null,
      meetingWith: null,
      passNumber: null,
      purpose: "meeting",
    });
    expect(
      (await visitorCounts(db(), w.ctx.owner, "2000-01-01"))!.meeting,
    ).toBe(1);
    const [audit] = await w.sql<{ n: number }>(
      "select count(*)::int as n from audit_logs where resource_id = $1 and new_values::text ilike '%Suresh%'",
      [id],
    );
    expect(audit!.n).toBe(0);
  });

  it("release only to an authorised person or verified guardian; refused attempts are recorded", async () => {
    expect(
      (await searchGateStudents(db(), w.ctx.teacherA, "kumarsw"))!.map(
        (s) => s.studentId,
      ),
    ).toEqual([w.ids.studentA]);
    expect(
      await searchGateStudents(db(), w.ctx.coordinatorSouth, "kumarsw"),
    ).toEqual([]);
    expect(
      await gateView(db(), w.ctx.coordinatorSouth, w.ids.studentA!),
    ).toBeNull();
    expect(await gateView(db(), w.ctx.ownerBeta, w.ids.studentA!)).toBeNull();

    const uncle = await addPickupPerson(
      db(),
      w.ctx.coordinator,
      w.ids.studentA!,
      {
        fullName: "Ravi Kumar",
        relationship: "Uncle",
        phone: "98765 22222",
      },
    );
    await expect(
      addPickupPerson(db(), w.ctx.teacherA, w.ids.studentA!, {
        fullName: "Someone",
        relationship: "Friend",
        phone: "98765 33333",
      }),
    ).rejects.toBeInstanceOf(GateError);
    const view = (await gateView(db(), w.ctx.teacherA, w.ids.studentA!))!;
    expect(view.guardians.map((g) => g.guardianId)).toEqual([guardianId]);
    expect(JSON.stringify(view.guardians)).not.toMatch(/98765/);

    expect(
      await releaseStudent(db(), w.ctx.teacherA, w.ids.studentA!, {
        personId: uncle.id,
      }),
    ).toEqual({ outcome: "released" });
    expect(
      await releaseStudent(db(), w.ctx.teacherA, w.ids.studentA!, {
        guardianId,
      }),
    ).toEqual({ outcome: "released" });
    await revokePickupPerson(
      db(),
      w.ctx.coordinator,
      w.ids.studentA!,
      uncle.id,
    );
    expect(
      await releaseStudent(db(), w.ctx.teacherA, w.ids.studentA!, {
        personId: uncle.id,
      }),
    ).toEqual({ outcome: "refused" });
    await expect(
      releaseStudent(db(), w.ctx.teacherA, w.ids.studentA!, {
        personId: crypto.randomUUID(),
      }),
    ).rejects.toBeInstanceOf(GateError);
    await recordRefusedPickup(db(), w.ctx.teacherA, w.ids.studentA!, {
      collectorName: "Unknown man",
      reason: "Not on the list; called the mother, who said no",
    });

    // The database refuses a release to a revoked person even if the service were bypassed.
    await expect(
      w.sql(
        `insert into pickup_records (tenant_id, student_id, branch_id, outcome, authorised_pickup_id, collector_name, recorded_by_user_id)
         values ($1, $2, $3, 'released', $4, 'Ravi Kumar', $5)`,
        [
          w.ids.alpha,
          w.ids.studentA,
          w.ids.north,
          uncle.id,
          w.ctx.owner.userId,
        ],
      ),
    ).rejects.toThrow(/not authorised/);
    await expect(
      w.sql("delete from pickup_records where student_id = $1", [
        w.ids.studentA,
      ]),
    ).rejects.toThrow(/never changed/);
    await expect(
      w.sql("delete from authorised_pickups where id = $1", [uncle.id]),
    ).rejects.toThrow(/revoked, not deleted/);

    const after = (await gateView(db(), w.ctx.owner, w.ids.studentA!))!;
    expect(after.history.map((h) => [h.outcome, h.collectorName])).toEqual([
      ["refused", "Unknown man"],
      ["refused", "Ravi Kumar"],
      ["released", `Parent a.parent@example.in`],
      ["released", "Ravi Kumar"],
    ]);
    expect(after.people[0]).toMatchObject({
      fullName: "Ravi Kumar",
      revoked: true,
    });
  });

  it("an expired person is refused", async () => {
    const aunt = await addPickupPerson(db(), w.ctx.owner, w.ids.studentA!, {
      fullName: "Meena",
      relationship: "Aunt",
      phone: "98765 44444",
      validUntil: w.today,
    });
    await w.asOwner(
      "alter table authorised_pickups disable trigger authorised_pickups_guard",
    );
    await w.asOwner(
      "update authorised_pickups set valid_until = $1 where id = $2",
      [shiftDay(w.today, -1), aunt.id],
    );
    await w.asOwner(
      "alter table authorised_pickups enable trigger authorised_pickups_guard",
    );
    expect(
      await releaseStudent(db(), w.ctx.owner, w.ids.studentA!, {
        personId: aunt.id,
      }),
    ).toEqual({ outcome: "refused" });
    await revokePickupPerson(db(), w.ctx.owner, w.ids.studentA!, aunt.id);
  });

  it("a family manages its own child's list and sees its history; another family sees nothing", async () => {
    const { id } = await addMyPickupPerson(db(), parent, w.ids.studentA!, {
      fullName: "Driver Mohan",
      relationship: "Driver",
      phone: "98765 55555",
    });
    const mine = (await myChildPickups(db(), parent, w.ids.studentA!))!;
    expect(mine.people.find((p) => p.id === id)).toMatchObject({
      addedByFamily: true,
      revoked: false,
    });
    expect(mine.history).toHaveLength(5);
    expect(await myChildPickups(db(), otherParent, w.ids.studentA!)).toBeNull();
    await expect(
      addMyPickupPerson(db(), otherParent, w.ids.studentA!, {
        fullName: "Stranger",
        relationship: "Friend",
        phone: "98765 66666",
      }),
    ).rejects.toBeInstanceOf(GateError);
    await expect(
      revokeMyPickupPerson(db(), otherParent, w.ids.studentA!, id),
    ).rejects.toBeInstanceOf(GateError);
    await revokeMyPickupPerson(db(), parent, w.ids.studentA!, id);
    expect(
      await releaseStudent(db(), w.ctx.owner, w.ids.studentA!, {
        personId: id,
      }),
    ).toEqual({ outcome: "refused" });
  });
});
