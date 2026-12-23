import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import {
  REPAIR_STATUSES,
  REPAIR_URGENCIES,
  type MovementKind,
  type RepairStatus,
  type RepairUrgency,
} from "@/lib/db/schema/inventory";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import { constraintOf } from "@/modules/finance/errors";
import { parseRupees } from "@/modules/finance/money";
import {
  can,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { assertFeature, isFeatureEnabled } from "./feature-flags";

/**
 * Inventory and repairs (Phase 76, ADR-0081).
 *
 * - Items belong to a branch. Stock changes only through movements (received, issued to a person or room, adjusted
 *   with a reason); the database applies each movement and refuses stock below zero. Movements never change.
 * - Any staff member with `repairs.report` reports a repair; `repairs.manage` assigns, progresses and closes it with a
 *   note and an optional cost. Every status change is kept as an event; a closed request never changes.
 *
 * Everything is limited to the person's branches.
 */
export const INVENTORY_FLAG = "operations.inventory" as const;
const item = schema.inventoryItems;
const mv = schema.inventoryMovements;
const rr = schema.repairRequests;
const rre = schema.repairRequestEvents;
const idSchema = z.uuid();

export class InventoryError extends Error {
  constructor(
    message: string,
    readonly code: "not_found" | "input" | "state" = "input",
  ) {
    super(message);
    this.name = "InventoryError";
  }
}

const audit = (
  db: DbExecutor,
  context: AccessContext,
  action: string,
  resourceType: string,
  resourceId: string,
  values: Record<string, unknown> = {},
) =>
  writeAuditLog(db, {
    tenantId: context.tenantId,
    actorUserId: context.userId,
    source: "app",
    action,
    resourceType,
    resourceId,
    newValues: values,
    requestId: context.requestId ?? null,
  });

async function gate(
  db: Database,
  context: AccessContext,
  permission:
    "inventory.read" | "inventory.manage" | "repairs.report" | "repairs.manage",
) {
  if (!can(context, permission))
    throw new InventoryError("Not found.", "not_found");
  await assertFeature(db, context.tenantId, INVENTORY_FLAG);
}

/** Branches the person may use in a form (not archived). */
export async function branchChoices(
  db: Database,
  context: AccessContext,
): Promise<{ id: string; name: string }[]> {
  const b = schema.branches;
  const rows = await db
    .select({ id: b.id, name: b.name })
    .from(b)
    .where(and(eq(b.tenantId, context.tenantId), isNull(b.archivedAt)))
    .orderBy(asc(b.name));
  return rows.filter((r) => canAccessBranch(context, r.id));
}

// --------------------------------------------------------------------- items

export const itemSchema = z.object({
  branchId: z.uuid("Choose a branch."),
  name: z.string().trim().min(1, "Give a name.").max(120),
  category: z.string().trim().max(60).default(""),
  unit: z.string().trim().min(1, "Give a unit.").max(20).default("pieces"),
  reorderLevel: z.coerce.number().int().min(0).max(1_000_000).default(0),
});

export async function createItem(
  db: Database,
  context: AccessContext,
  input: z.input<typeof itemSchema>,
): Promise<{ id: string }> {
  await gate(db, context, "inventory.manage");
  const d = itemSchema.parse(input);
  if (!canAccessBranch(context, d.branchId))
    throw new InventoryError("Not found.", "not_found");
  try {
    return await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(item)
        .values({
          tenantId: context.tenantId,
          ...d,
          createdByUserId: context.userId,
        })
        .returning({ id: item.id });
      await audit(
        tx,
        context,
        "inventory_item.created",
        "inventory_item",
        row!.id,
        {
          name: d.name,
        },
      );
      return { id: row!.id };
    });
  } catch (error) {
    const c = constraintOf(error);
    if (c === "inventory_items_name_key")
      throw new InventoryError(
        "This branch already has an item with that name.",
      );
    if (c === "inventory_items_branch_fk")
      throw new InventoryError("Not found.", "not_found");
    throw error;
  }
}

async function loadItem(db: Database, context: AccessContext, id: string) {
  if (!idSchema.safeParse(id).success)
    throw new InventoryError("Not found.", "not_found");
  const [row] = await db
    .select()
    .from(item)
    .where(and(eq(item.tenantId, context.tenantId), eq(item.id, id)));
  if (!row || !canAccessBranch(context, row.branchId))
    throw new InventoryError("Not found.", "not_found");
  return row;
}

export async function setReorderLevel(
  db: Database,
  context: AccessContext,
  id: string,
  level: unknown,
): Promise<void> {
  await gate(db, context, "inventory.manage");
  await loadItem(db, context, id);
  const value = z.coerce.number().int().min(0).max(1_000_000).parse(level);
  await db.transaction(async (tx) => {
    await tx
      .update(item)
      .set({ reorderLevel: value })
      .where(and(eq(item.tenantId, context.tenantId), eq(item.id, id)));
    await audit(
      tx,
      context,
      "inventory_item.reorder_level",
      "inventory_item",
      id,
      {
        value,
      },
    );
  });
}

export async function archiveItem(
  db: Database,
  context: AccessContext,
  id: string,
): Promise<void> {
  await gate(db, context, "inventory.manage");
  const row = await loadItem(db, context, id);
  if (row.archivedAt) return;
  await db.transaction(async (tx) => {
    await tx
      .update(item)
      .set({ archivedAt: new Date() })
      .where(and(eq(item.tenantId, context.tenantId), eq(item.id, id)));
    await audit(tx, context, "inventory_item.archived", "inventory_item", id);
  });
}

export const movementSchema = z
  .object({
    kind: z.enum(["received", "issued", "adjusted"], "Choose what happened."),
    quantity: z.coerce
      .number()
      .int("Whole numbers only.")
      .min(-1_000_000)
      .max(1_000_000)
      .refine((n) => n !== 0, "Enter a quantity."),
    issuedTo: z.string().trim().max(120).default(""),
    reason: z.string().trim().max(300).default(""),
  })
  .refine((d) => d.kind === "adjusted" || d.quantity > 0, {
    message: "Enter how many.",
    path: ["quantity"],
  })
  .refine((d) => d.kind !== "issued" || d.issuedTo.length > 0, {
    message: "Say who or which room it was issued to.",
    path: ["issuedTo"],
  })
  .refine((d) => d.kind !== "adjusted" || d.reason.length > 0, {
    message: "Give the reason for the adjustment.",
    path: ["reason"],
  });

export async function recordMovement(
  db: Database,
  context: AccessContext,
  itemId: string,
  input: z.input<typeof movementSchema>,
): Promise<{ quantity: number }> {
  await gate(db, context, "inventory.manage");
  await loadItem(db, context, itemId);
  const d = movementSchema.parse(input);
  const change =
    d.kind === "received"
      ? d.quantity
      : d.kind === "issued"
        ? -d.quantity
        : d.quantity;
  try {
    return await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(mv)
        .values({
          tenantId: context.tenantId,
          itemId,
          kind: d.kind as MovementKind,
          change,
          issuedTo: d.kind === "issued" ? d.issuedTo : null,
          reason: d.reason,
          recordedByUserId: context.userId,
        })
        .returning({ id: mv.id });
      const [after] = await tx
        .select({ quantity: item.quantity })
        .from(item)
        .where(and(eq(item.tenantId, context.tenantId), eq(item.id, itemId)));
      await audit(tx, context, "inventory.movement", "inventory_item", itemId, {
        movement: row!.id,
        kind: d.kind,
        change,
      });
      return { quantity: after!.quantity };
    });
  } catch (error) {
    const c = constraintOf(error);
    if (c === "inventory_items_valid")
      throw new InventoryError("There is not that much in stock.");
    if (c === "inventory_movements_item_open")
      throw new InventoryError("This item is archived.", "state");
    throw error;
  }
}

export type ItemView = {
  id: string;
  branchId: string;
  branchName: string;
  name: string;
  category: string;
  unit: string;
  quantity: number;
  reorderLevel: number;
  low: boolean;
  archived: boolean;
};

export async function listItems(
  db: Database,
  context: AccessContext,
  filter: { lowOnly?: boolean } = {},
): Promise<ItemView[] | null> {
  if (!can(context, "inventory.read")) return null;
  if (!(await isFeatureEnabled(db, context.tenantId, INVENTORY_FLAG)))
    return null;
  const b = schema.branches;
  const rows = await db
    .select({
      id: item.id,
      branchId: item.branchId,
      branchName: b.name,
      name: item.name,
      category: item.category,
      unit: item.unit,
      quantity: item.quantity,
      reorderLevel: item.reorderLevel,
      archivedAt: item.archivedAt,
    })
    .from(item)
    .innerJoin(b, and(eq(b.tenantId, item.tenantId), eq(b.id, item.branchId)))
    .where(and(eq(item.tenantId, context.tenantId), isNull(item.archivedAt)))
    .orderBy(asc(b.name), asc(item.category), asc(item.name));
  return rows
    .filter((r) => canAccessBranch(context, r.branchId))
    .map(({ archivedAt, ...r }) => ({
      ...r,
      low: r.quantity <= r.reorderLevel,
      archived: archivedAt !== null,
    }))
    .filter((r) => !filter.lowOnly || r.low);
}

export async function getItem(
  db: Database,
  context: AccessContext,
  id: string,
): Promise<{
  item: ItemView;
  movements: {
    kind: MovementKind;
    change: number;
    issuedTo: string | null;
    reason: string;
    by: string;
    at: Date;
  }[];
} | null> {
  if (!can(context, "inventory.read")) return null;
  if (!(await isFeatureEnabled(db, context.tenantId, INVENTORY_FLAG)))
    return null;
  let row;
  try {
    row = await loadItem(db, context, id);
  } catch (error) {
    if (error instanceof InventoryError) return null;
    throw error;
  }
  const u = schema.users;
  const [branch] = await db
    .select({ name: schema.branches.name })
    .from(schema.branches)
    .where(
      and(
        eq(schema.branches.tenantId, context.tenantId),
        eq(schema.branches.id, row.branchId),
      ),
    );
  const movements = await db
    .select({
      kind: mv.kind,
      change: mv.change,
      issuedTo: mv.issuedTo,
      reason: mv.reason,
      by: u.name,
      at: mv.createdAt,
    })
    .from(mv)
    .innerJoin(u, eq(u.id, mv.recordedByUserId))
    .where(and(eq(mv.tenantId, context.tenantId), eq(mv.itemId, id)))
    .orderBy(desc(mv.createdAt))
    .limit(200);
  return {
    item: {
      id: row.id,
      branchId: row.branchId,
      branchName: branch?.name ?? "",
      name: row.name,
      category: row.category,
      unit: row.unit,
      quantity: row.quantity,
      reorderLevel: row.reorderLevel,
      low: row.quantity <= row.reorderLevel,
      archived: row.archivedAt !== null,
    },
    movements,
  };
}

// ------------------------------------------------------------------- repairs

export const repairSchema = z.object({
  branchId: z.uuid("Choose a branch."),
  location: z.string().trim().min(1, "Say where.").max(120),
  itemId: z
    .string()
    .trim()
    .transform((v) => v || null)
    .pipe(z.uuid().nullable())
    .default(null),
  description: z
    .string()
    .trim()
    .min(1, "Describe the problem.")
    .max(600, "At most 600 characters."),
  urgency: z.enum(REPAIR_URGENCIES, "Choose how urgent.").default("normal"),
});

export async function reportRepair(
  db: Database,
  context: AccessContext,
  input: z.input<typeof repairSchema>,
): Promise<{ id: string }> {
  await gate(db, context, "repairs.report");
  const d = repairSchema.parse(input);
  if (!canAccessBranch(context, d.branchId))
    throw new InventoryError("Not found.", "not_found");
  if (d.itemId) {
    const found = await loadItem(db, context, d.itemId);
    if (found.branchId !== d.branchId)
      throw new InventoryError("That item is in another branch.");
  }
  try {
    return await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(rr)
        .values({
          tenantId: context.tenantId,
          branchId: d.branchId,
          location: d.location,
          itemId: d.itemId,
          description: d.description,
          urgency: d.urgency as RepairUrgency,
          reportedByUserId: context.userId,
        })
        .returning({ id: rr.id });
      await tx.insert(rre).values({
        tenantId: context.tenantId,
        requestId: row!.id,
        status: "open",
        note: "",
        byUserId: context.userId,
      });
      await audit(tx, context, "repair.reported", "repair_request", row!.id, {
        urgency: d.urgency,
      });
      return { id: row!.id };
    });
  } catch (error) {
    if (constraintOf(error) === "repair_requests_branch_fk")
      throw new InventoryError("Not found.", "not_found");
    throw error;
  }
}

export const repairUpdateSchema = z
  .object({
    status: z.enum(REPAIR_STATUSES, "Choose a status."),
    assignedTo: z.string().trim().max(120).default(""),
    note: z.string().trim().max(500).default(""),
    cost: z.string().trim().default(""),
  })
  .refine((d) => d.status !== "done" || d.note.length > 0, {
    message: "Say what was done.",
    path: ["note"],
  });

/** `repairs.manage`: move a request on (assign, start, finish with a note and an optional cost, or cancel). */
export async function updateRepair(
  db: Database,
  context: AccessContext,
  id: string,
  input: z.input<typeof repairUpdateSchema>,
): Promise<void> {
  await gate(db, context, "repairs.manage");
  const d = repairUpdateSchema.parse(input);
  if (!idSchema.safeParse(id).success)
    throw new InventoryError("Not found.", "not_found");
  const [row] = await db
    .select()
    .from(rr)
    .where(and(eq(rr.tenantId, context.tenantId), eq(rr.id, id)));
  if (!row || !canAccessBranch(context, row.branchId))
    throw new InventoryError("Not found.", "not_found");
  if (row.status === "done" || row.status === "cancelled")
    throw new InventoryError("This request is closed.", "state");
  const costPaise = d.cost ? parseRupees(d.cost) : null;
  const closing = d.status === "done" || d.status === "cancelled";
  await db.transaction(async (tx) => {
    await tx
      .update(rr)
      .set({
        status: d.status as RepairStatus,
        assignedTo: d.assignedTo || row.assignedTo,
        resolutionNote: closing ? d.note || null : row.resolutionNote,
        costPaise: costPaise ?? row.costPaise,
        closedAt: closing ? new Date() : null,
      })
      .where(and(eq(rr.tenantId, context.tenantId), eq(rr.id, id)));
    await tx.insert(rre).values({
      tenantId: context.tenantId,
      requestId: id,
      status: d.status as RepairStatus,
      note: d.note,
      byUserId: context.userId,
    });
    await audit(tx, context, "repair.updated", "repair_request", id, {
      status: d.status,
      cost: costPaise,
    });
  });
}

export type RepairView = {
  id: string;
  branchName: string;
  location: string;
  itemName: string | null;
  description: string;
  urgency: RepairUrgency;
  status: RepairStatus;
  assignedTo: string | null;
  resolutionNote: string | null;
  costPaise: number | null;
  reportedBy: string;
  createdAt: Date;
};

const repairColumns = () => ({
  id: rr.id,
  branchId: rr.branchId,
  branchName: schema.branches.name,
  location: rr.location,
  itemName: item.name,
  description: rr.description,
  urgency: rr.urgency,
  status: rr.status,
  assignedTo: rr.assignedTo,
  resolutionNote: rr.resolutionNote,
  costPaise: rr.costPaise,
  reportedBy: schema.users.name,
  reportedById: rr.reportedByUserId,
  createdAt: rr.createdAt,
});

/**
 * Managers see every request in their branches; a reporter without `repairs.manage` sees the ones they reported.
 */
export async function listRepairs(
  db: Database,
  context: AccessContext,
  filter: { open?: boolean } = {},
): Promise<RepairView[] | null> {
  if (!can(context, "repairs.report") && !can(context, "repairs.manage"))
    return null;
  if (!(await isFeatureEnabled(db, context.tenantId, INVENTORY_FLAG)))
    return null;
  const manager = can(context, "repairs.manage");
  const rows = await db
    .select(repairColumns())
    .from(rr)
    .innerJoin(
      schema.branches,
      and(
        eq(schema.branches.tenantId, rr.tenantId),
        eq(schema.branches.id, rr.branchId),
      ),
    )
    .innerJoin(schema.users, eq(schema.users.id, rr.reportedByUserId))
    .leftJoin(item, and(eq(item.tenantId, rr.tenantId), eq(item.id, rr.itemId)))
    .where(
      and(
        eq(rr.tenantId, context.tenantId),
        filter.open === false
          ? inArray(rr.status, ["done", "cancelled"])
          : inArray(rr.status, ["open", "in_progress"]),
        manager ? undefined : eq(rr.reportedByUserId, context.userId),
      ),
    )
    .orderBy(
      sql`case ${rr.urgency} when 'urgent' then 0 when 'normal' then 1 else 2 end`,
      desc(rr.createdAt),
    )
    .limit(300);
  return rows
    .filter((r) => canAccessBranch(context, r.branchId))
    .map(({ branchId: _b, reportedById: _r, ...r }) => {
      void _b;
      void _r;
      return r;
    });
}

export async function getRepair(
  db: Database,
  context: AccessContext,
  id: string,
): Promise<{
  request: RepairView;
  events: { status: RepairStatus; note: string; by: string; at: Date }[];
  canManage: boolean;
} | null> {
  if (!idSchema.safeParse(id).success) return null;
  const list = await db
    .select(repairColumns())
    .from(rr)
    .innerJoin(
      schema.branches,
      and(
        eq(schema.branches.tenantId, rr.tenantId),
        eq(schema.branches.id, rr.branchId),
      ),
    )
    .innerJoin(schema.users, eq(schema.users.id, rr.reportedByUserId))
    .leftJoin(item, and(eq(item.tenantId, rr.tenantId), eq(item.id, rr.itemId)))
    .where(and(eq(rr.tenantId, context.tenantId), eq(rr.id, id)));
  const row = list[0];
  if (!row || !canAccessBranch(context, row.branchId)) return null;
  if (!(await isFeatureEnabled(db, context.tenantId, INVENTORY_FLAG)))
    return null;
  const manager = can(context, "repairs.manage");
  if (!manager && row.reportedById !== context.userId) return null;
  const events = await db
    .select({
      status: rre.status,
      note: rre.note,
      by: schema.users.name,
      at: rre.createdAt,
    })
    .from(rre)
    .innerJoin(schema.users, eq(schema.users.id, rre.byUserId))
    .where(and(eq(rre.tenantId, context.tenantId), eq(rre.requestId, id)))
    .orderBy(asc(rre.createdAt));
  const { branchId: _b, reportedById: _r, ...request } = row;
  void _b;
  void _r;
  return { request, events, canManage: manager };
}
