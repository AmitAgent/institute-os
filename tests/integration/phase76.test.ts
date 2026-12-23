import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { FeatureOffError } from "@/modules/operations/feature-flags";
import {
  createItem,
  getItem,
  getRepair,
  InventoryError,
  listItems,
  listRepairs,
  recordMovement,
  reportRepair,
  updateRepair,
} from "@/modules/operations/inventory";
import { educationWorld, type EducationWorld } from "./education-setup";

vi.mock("server-only", () => ({}));

/**
 * Phase 76 (ADR-0081): stock changes only through movements and never goes below zero; movements and repair history
 * never change; branch scope; only managers move a repair on.
 */
let w: EducationWorld;
const db = () => w.handle.db;

beforeAll(async () => {
  w = await educationWorld("p76");
}, 300_000);
afterAll(async () => {
  await w?.close();
});

describe("Phase 76: inventory and repairs", () => {
  it("is off until the owner switches it on", async () => {
    await expect(
      createItem(db(), w.ctx.owner, {
        branchId: w.ids.north!,
        name: "Chalk",
      }),
    ).rejects.toBeInstanceOf(FeatureOffError);
    expect(await listItems(db(), w.ctx.owner)).toBeNull();
    await w.enable("operations.inventory");
  });

  it("stock changes only through movements and never goes below zero", async () => {
    const { id } = await createItem(db(), w.ctx.coordinator, {
      branchId: w.ids.north!,
      name: "Chalk box",
      category: "Stationery",
      unit: "boxes",
      reorderLevel: 5,
    });
    w.ids.chalk = id;
    await expect(
      createItem(db(), w.ctx.coordinator, {
        branchId: w.ids.north!,
        name: "chalk BOX",
      }),
    ).rejects.toThrow(/already has an item/);
    expect(
      await recordMovement(db(), w.ctx.coordinator, id, {
        kind: "received",
        quantity: 12,
      }),
    ).toEqual({ quantity: 12 });
    expect(
      await recordMovement(db(), w.ctx.coordinator, id, {
        kind: "issued",
        quantity: 8,
        issuedTo: "Class 5A",
      }),
    ).toEqual({ quantity: 4 });
    await expect(
      recordMovement(db(), w.ctx.coordinator, id, {
        kind: "issued",
        quantity: 5,
        issuedTo: "Class 5B",
      }),
    ).rejects.toThrow(/not that much in stock/);
    await expect(
      recordMovement(db(), w.ctx.coordinator, id, {
        kind: "issued",
        quantity: 1,
      }),
    ).rejects.toThrow(/who or which room/);
    await expect(
      recordMovement(db(), w.ctx.coordinator, id, {
        kind: "adjusted",
        quantity: -1,
      }),
    ).rejects.toThrow(/reason/);
    await recordMovement(db(), w.ctx.coordinator, id, {
      kind: "adjusted",
      quantity: -1,
      reason: "Counted on Friday: one box broken",
    });
    const item = (await getItem(db(), w.ctx.owner, id))!;
    expect(item.item).toMatchObject({ quantity: 3, low: true });
    expect(item.movements.map((m) => m.change)).toEqual([-1, -8, 12]);
    expect(
      (await listItems(db(), w.ctx.owner, { lowOnly: true }))!.map(
        (i) => i.name,
      ),
    ).toEqual(["Chalk box"]);

    await expect(
      w.sql("update inventory_items set quantity = 100 where id = $1", [id]),
    ).rejects.toThrow(/only through a movement/);
    await expect(
      w.sql("update inventory_movements set change = 100 where item_id = $1", [
        id,
      ]),
    ).rejects.toThrow(/never changed/);
    await expect(
      w.sql("delete from inventory_items where id = $1", [id]),
    ).rejects.toThrow(/archived, not deleted/);
  });

  it("branch scope and permissions", async () => {
    expect(await listItems(db(), w.ctx.coordinatorSouth)).toEqual([]);
    expect(
      await getItem(db(), w.ctx.coordinatorSouth, w.ids.chalk!),
    ).toBeNull();
    expect(await getItem(db(), w.ctx.ownerBeta, w.ids.chalk!)).toBeNull();
    expect(await listItems(db(), w.ctx.teacherA)).toBeNull();
    await expect(
      recordMovement(db(), w.ctx.accountant, w.ids.chalk!, {
        kind: "received",
        quantity: 1,
      }),
    ).rejects.toBeInstanceOf(InventoryError);
    await expect(
      createItem(db(), w.ctx.coordinatorSouth, {
        branchId: w.ids.north!,
        name: "Duster",
      }),
    ).rejects.toBeInstanceOf(InventoryError);
  });

  it("any staff member reports a repair; only managers move it on; history is kept", async () => {
    const { id } = await reportRepair(db(), w.ctx.teacherA, {
      branchId: w.ids.north!,
      location: "Room 5A",
      description: "Ceiling fan makes a loud noise",
      urgency: "urgent",
    });
    expect(
      (await listRepairs(db(), w.ctx.teacherA))!.map((r) => r.location),
    ).toEqual(["Room 5A"]);
    expect(await listRepairs(db(), w.ctx.teacherB)).toEqual([]);
    expect(await getRepair(db(), w.ctx.teacherB, id)).toBeNull();
    await expect(
      updateRepair(db(), w.ctx.teacherA, id, { status: "done", note: "x" }),
    ).rejects.toBeInstanceOf(InventoryError);
    await updateRepair(db(), w.ctx.coordinator, id, {
      status: "in_progress",
      assignedTo: "Ramesh (electrician)",
    });
    await expect(
      updateRepair(db(), w.ctx.coordinator, id, { status: "done" }),
    ).rejects.toThrow(/what was done/);
    await updateRepair(db(), w.ctx.coordinator, id, {
      status: "done",
      note: "Replaced the capacitor",
      cost: "350",
    });
    const done = (await getRepair(db(), w.ctx.teacherA, id))!;
    expect(done.request).toMatchObject({
      status: "done",
      costPaise: 35000,
      assignedTo: "Ramesh (electrician)",
    });
    expect(done.events.map((e) => e.status)).toEqual([
      "open",
      "in_progress",
      "done",
    ]);
    await expect(
      updateRepair(db(), w.ctx.coordinator, id, { status: "open" }),
    ).rejects.toThrow(/closed/);
    await expect(
      w.sql("update repair_requests set location = 'x' where id = $1", [id]),
    ).rejects.toThrow(/does not change/);
    await expect(
      w.sql("delete from repair_request_events where request_id = $1", [id]),
    ).rejects.toThrow(/never changed/);
    expect(
      (await listRepairs(db(), w.ctx.owner, { open: false }))!.length,
    ).toBe(1);
  });
});
