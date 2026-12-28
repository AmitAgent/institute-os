import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  archiveStaff,
  assignStaffToBranchProgram,
  createLeaveType,
  createStaff,
  decideLeave,
  getStaff,
  listLeave,
  listStaff,
  markStaffAttendance,
  requestLeave,
  restoreStaff,
  staffAttendanceRegister,
  STAFF_TYPES,
  StaffNotFoundError,
  updateStaff,
} from "@/modules/staff";
import { lazyScope, runScreenTool } from "@/modules/assistant/role/env";
import {
  hereFor,
  pageOf,
  roleScreens,
} from "@/modules/assistant/role/registry";
import { shiftDay } from "@/modules/attendance";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import { educationWorld, type EducationWorld } from "./education-setup";

vi.mock("server-only", () => ({}));

/** ADR-0108: staff types and the emergency contact, on a real database. */
let w: EducationWorld;
let guardId: string;

const contact = {
  emergencyContactName: "Test Contact",
  emergencyContactRelation: "Friend",
  emergencyContactPhone: "00000 00000",
};
const record = () => ({
  fullName: "Test Guard",
  homeBranchId: w.ids.north!,
  employmentStatus: "active" as const,
  staffType: "security_guard" as const,
  ...contact,
});

beforeAll(async () => {
  w = await educationWorld("stafftypes");
  guardId = (await createStaff(w.handle.db, w.ctx.owner, record())).id;
});
afterAll(async () => w?.close());

describe("staff types", () => {
  it("saves every type on a record with no sign-in, and filters by it", async () => {
    const made = new Map<string, string>();
    for (const staffType of STAFF_TYPES) {
      const { id } = await createStaff(w.handle.db, w.ctx.owner, {
        fullName: `Type ${staffType}`,
        homeBranchId: w.ids.south!,
        employmentStatus: "active",
        staffType,
      });
      made.set(staffType, id);
      const saved = await getStaff(w.handle.db, w.ctx.owner, id);
      expect(saved.staffType).toBe(staffType);
      expect(saved.account).toBeNull();
    }
    const cooks = await listStaff(w.handle.db, w.ctx.owner, {
      staffType: "cook",
    });
    expect(cooks.items.map((i) => i.id)).toEqual([made.get("cook")]);
  });

  it("keeps the words only for another type", async () => {
    const { id } = await createStaff(w.handle.db, w.ctx.owner, {
      ...record(),
      staffType: "other",
      staffTypeOther: "Gardener",
    });
    expect((await getStaff(w.handle.db, w.ctx.owner, id)).staffTypeOther).toBe(
      "Gardener",
    );
    await updateStaff(w.handle.db, w.ctx.owner, id, {
      ...record(),
      staffType: "cook",
      staffTypeOther: "Gardener",
    });
    expect(
      (await getStaff(w.handle.db, w.ctx.owner, id)).staffTypeOther,
    ).toBeNull();
  });
});

describe("staff without a sign-in", () => {
  it("are placed, marked present, given leave, archived and restored like anyone", async () => {
    const db = w.handle.db;
    const { owner } = w.ctx;
    const { id } = await createStaff(db, owner, {
      ...record(),
      fullName: "Test Driver",
      staffType: "driver",
    });
    await assignStaffToBranchProgram(db, owner, {
      staffId: id,
      branchProgramId: w.ids.pNorth!,
      startsOn: w.today,
    });
    await markStaffAttendance(db, owner, {
      staffId: id,
      day: w.today,
      status: "present",
    });
    const day = (await staffAttendanceRegister(db, owner, w.today)).find(
      (row) => row.staffId === id,
    );
    expect(day).toMatchObject({ status: "present" });
    expect(JSON.stringify(day)).not.toContain(contact.emergencyContactName);
    const typeId = (
      await createLeaveType(db, owner, {
        name: "Casual",
        yearlyAllowanceDays: "",
      })
    ).id;
    const leave = await requestLeave(db, owner, {
      staffId: id,
      typeId,
      startsOn: shiftDay(w.today, 7),
      reason: "Family",
    });
    await decideLeave(db, w.ctx.principal, {
      leaveId: leave.id,
      decision: "approve",
    });
    const listed = (await listLeave(db, owner, {})).find(
      (l) => l.id === leave.id,
    );
    expect(listed).toMatchObject({ status: "approved" });
    expect(await archiveStaff(db, owner, id)).toEqual({ change: "archived" });
    expect(await restoreStaff(db, owner, id)).toEqual({ change: "restored" });
    expect(await getStaff(db, owner, id)).toMatchObject({
      account: null,
      isOwn: false,
      staffType: "driver",
      ...contact,
    });
  });
});

describe("emergency contact", () => {
  it("is read by staff.read in the branch and by the person, not by another teacher", async () => {
    expect(await getStaff(w.handle.db, w.ctx.principal, guardId)).toMatchObject(
      contact,
    );
    await expect(
      getStaff(w.handle.db, w.ctx.teacherA, guardId),
    ).rejects.toThrow(StaffNotFoundError);

    await updateStaff(w.handle.db, w.ctx.owner, w.ids.staffA!, {
      fullName: "Teacher A",
      homeBranchId: w.ids.north!,
      employmentStatus: "active",
      ...contact,
    });
    expect(
      await getStaff(w.handle.db, w.ctx.teacherA, w.ids.staffA!),
    ).toMatchObject(contact);
    await expect(
      getStaff(w.handle.db, w.ctx.teacherB, w.ids.staffA!),
    ).rejects.toThrow(StaffNotFoundError);
  });

  it("is changed only with staff.manage, in the branch", async () => {
    for (const who of [w.ctx.teacherA, w.ctx.principal, w.ctx.accountant])
      await expect(
        updateStaff(w.handle.db, who, w.ids.staffA!, record()),
      ).rejects.toThrow(AccessDeniedError);
    const southManager = {
      ...w.ctx.owner,
      branchScope: { kind: "limited", branchIds: new Set([w.ids.south!]) },
    } as typeof w.ctx.owner;
    await expect(
      updateStaff(w.handle.db, southManager, guardId, record()),
    ).rejects.toThrow(StaffNotFoundError);
  });

  it("is never given to the assistant, on any screen", async () => {
    const context = w.ctx.owner;
    const found: string[] = [];
    for (const s of roleScreens("teacher"))
      for (const [args, path] of [
        [{}, undefined],
        [{ search: "Test Guard" }, undefined],
        [{ record: "Test Guard" }, undefined],
        [{}, `/admin/staff/${guardId}`],
      ] as const) {
        const result = await runScreenTool(
          {
            db: w.handle.db,
            context,
            today: w.today,
            args,
            here: hereFor(s.key, pageOf("teacher", path)),
            scope: lazyScope(w.handle.db, context),
          },
          s.key,
          s.permission,
          s.tool,
        );
        const text = JSON.stringify(result.data ?? null);
        expect(text, s.key).not.toMatch(/Test Contact|00000 00000/);
        if (text.includes("Test Guard")) found.push(s.key);
      }
    // The control: these screens did read the record.
    expect(found).toEqual(
      expect.arrayContaining(["staff-list", "staff-member"]),
    );
  });

  it("is never part of a list", async () => {
    const { items } = await listStaff(w.handle.db, w.ctx.owner);
    expect(JSON.stringify(items)).not.toContain(contact.emergencyContactPhone);
  });

  it("respects branch scope", async () => {
    const south = {
      ...w.ctx.principal,
      branchScope: { kind: "limited", branchIds: new Set([w.ids.south!]) },
    } as typeof w.ctx.principal;
    await expect(getStaff(w.handle.db, south, guardId)).rejects.toThrow(
      StaffNotFoundError,
    );
    const listed = await listStaff(w.handle.db, south, {
      staffType: "security_guard",
    });
    expect(listed.items.map((i) => i.id)).not.toContain(guardId);
  });

  it("logs the field names, never the values", async () => {
    await updateStaff(w.handle.db, w.ctx.owner, guardId, {
      ...record(),
      emergencyContactPhone: "11111 11111",
    });
    const logs = await w.sql(
      "select new_values, previous_values from audit_logs where resource_id = $1",
      [guardId],
    );
    const text = JSON.stringify(logs);
    expect(text).toContain("emergencyContactPhone");
    expect(text).not.toContain("11111");
    expect(text).not.toContain("Test Contact");

    // Taking it away is logged the same way.
    await updateStaff(w.handle.db, w.ctx.owner, guardId, {
      fullName: "Test Guard",
      homeBranchId: w.ids.north!,
      employmentStatus: "active",
      staffType: "security_guard",
    });
    const cleared = await w.sql(
      "select 1 from audit_logs where resource_id = $1 and new_values->'fields' ? 'emergencyContactName'",
      [guardId],
    );
    expect(cleared).toHaveLength(1);
    expect(
      (await getStaff(w.handle.db, w.ctx.owner, guardId)).emergencyContactPhone,
    ).toBeNull();
  });
});
