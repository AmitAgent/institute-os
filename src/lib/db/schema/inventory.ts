import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  archivedAtColumn,
  createdAtColumn,
  idColumn,
  updatedAtColumn,
} from "../conventions";
import { users } from "./identity";
import { branches } from "./organisation";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });
const list = (values: readonly string[]) =>
  sql.raw(values.map((v) => `'${v}'`).join(", "));

/**
 * Inventory and repairs, Phase 76 (ADR-0081). Stock changes only through insert-only movements (the database keeps the
 * quantity and refuses to let it go below zero). Repair requests keep every status change as an event.
 */
export const MOVEMENT_KINDS = ["received", "issued", "adjusted"] as const;
export type MovementKind = (typeof MOVEMENT_KINDS)[number];
export const REPAIR_URGENCIES = ["low", "normal", "urgent"] as const;
export type RepairUrgency = (typeof REPAIR_URGENCIES)[number];
export const REPAIR_STATUSES = [
  "open",
  "in_progress",
  "done",
  "cancelled",
] as const;
export type RepairStatus = (typeof REPAIR_STATUSES)[number];

export const inventoryItems = pgTable(
  "inventory_items",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    branchId: uuid("branch_id").notNull(),
    name: text("name").notNull(),
    category: text("category").notNull().default(""),
    unit: text("unit").notNull().default("pieces"),
    /** Kept by the movements trigger only. */
    quantity: integer("quantity").notNull().default(0),
    reorderLevel: integer("reorder_level").notNull().default(0),
    archivedAt: archivedAtColumn(),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("inventory_items_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("inventory_items_name_key")
      .on(t.tenantId, t.branchId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} IS NULL`),
    foreignKey({
      name: "inventory_items_branch_fk",
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    check(
      "inventory_items_valid",
      sql`btrim(${t.name}) <> '' AND char_length(${t.name}) <= 120
        AND char_length(${t.category}) <= 60
        AND btrim(${t.unit}) <> '' AND char_length(${t.unit}) <= 20
        AND ${t.quantity} >= 0 AND ${t.reorderLevel} >= 0 AND ${t.reorderLevel} <= 1000000`,
    ),
  ],
);

export const inventoryMovements = pgTable(
  "inventory_movements",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    itemId: uuid("item_id").notNull(),
    kind: text("kind").$type<MovementKind>().notNull(),
    /** Signed change: received > 0, issued < 0, adjusted either way. */
    change: integer("change").notNull(),
    /** The person or room something was issued to. */
    issuedTo: text("issued_to"),
    reason: text("reason").notNull().default(""),
    recordedByUserId: uuid("recorded_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("inventory_movements_tenant_id_id_key").on(t.tenantId, t.id),
    index("inventory_movements_item_idx").on(t.tenantId, t.itemId, t.createdAt),
    foreignKey({
      name: "inventory_movements_item_fk",
      columns: [t.tenantId, t.itemId],
      foreignColumns: [inventoryItems.tenantId, inventoryItems.id],
    }),
    check(
      "inventory_movements_valid",
      sql`${t.kind} IN (${list(MOVEMENT_KINDS)})
        AND ${t.change} <> 0 AND abs(${t.change}) <= 1000000
        AND (${t.kind} <> 'received' OR ${t.change} > 0)
        AND (${t.kind} <> 'issued' OR (${t.change} < 0 AND ${t.issuedTo} IS NOT NULL AND btrim(${t.issuedTo}) <> ''))
        AND (${t.issuedTo} IS NULL OR char_length(${t.issuedTo}) <= 120)
        AND char_length(${t.reason}) <= 300
        AND (${t.kind} <> 'adjusted' OR btrim(${t.reason}) <> '')`,
    ),
  ],
);

export const repairRequests = pgTable(
  "repair_requests",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    branchId: uuid("branch_id").notNull(),
    location: text("location").notNull(),
    itemId: uuid("item_id"),
    description: text("description").notNull(),
    urgency: text("urgency").$type<RepairUrgency>().notNull().default("normal"),
    status: text("status").$type<RepairStatus>().notNull().default("open"),
    assignedTo: text("assigned_to"),
    resolutionNote: text("resolution_note"),
    costPaise: bigint("cost_paise", { mode: "number" }),
    reportedByUserId: uuid("reported_by_user_id")
      .notNull()
      .references(() => users.id),
    closedAt: timestamptz("closed_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("repair_requests_tenant_id_id_key").on(t.tenantId, t.id),
    index("repair_requests_branch_idx").on(t.tenantId, t.branchId, t.status),
    foreignKey({
      name: "repair_requests_branch_fk",
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    foreignKey({
      name: "repair_requests_item_fk",
      columns: [t.tenantId, t.itemId],
      foreignColumns: [inventoryItems.tenantId, inventoryItems.id],
    }),
    check(
      "repair_requests_valid",
      sql`btrim(${t.location}) <> '' AND char_length(${t.location}) <= 120
        AND btrim(${t.description}) <> '' AND char_length(${t.description}) <= 600
        AND ${t.urgency} IN (${list(REPAIR_URGENCIES)})
        AND ${t.status} IN (${list(REPAIR_STATUSES)})
        AND (${t.assignedTo} IS NULL OR char_length(${t.assignedTo}) <= 120)
        AND (${t.resolutionNote} IS NULL OR char_length(${t.resolutionNote}) <= 500)
        AND (${t.costPaise} IS NULL OR ${t.costPaise} >= 0)
        AND ((${t.status} IN ('done', 'cancelled')) = (${t.closedAt} IS NOT NULL))
        AND (${t.status} <> 'done' OR (${t.resolutionNote} IS NOT NULL AND btrim(${t.resolutionNote}) <> ''))`,
    ),
  ],
);

/** Every status change of a repair request, never changed or deleted. */
export const repairRequestEvents = pgTable(
  "repair_request_events",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    requestId: uuid("request_id").notNull(),
    status: text("status").$type<RepairStatus>().notNull(),
    note: text("note").notNull().default(""),
    byUserId: uuid("by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
  },
  (t) => [
    index("repair_request_events_request_idx").on(t.tenantId, t.requestId),
    foreignKey({
      name: "repair_request_events_request_fk",
      columns: [t.tenantId, t.requestId],
      foreignColumns: [repairRequests.tenantId, repairRequests.id],
    }),
    check(
      "repair_request_events_valid",
      sql`${t.status} IN (${list(REPAIR_STATUSES)}) AND char_length(${t.note}) <= 500`,
    ),
  ],
);
