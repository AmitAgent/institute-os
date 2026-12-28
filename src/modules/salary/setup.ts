import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  lte,
  ne,
  type SQL,
} from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import type { SalaryItemKind } from "@/lib/db/schema/salary";
import type { StaffType } from "@/lib/db/schema/staff";
import { messages } from "@/lib/messages";
import { auditBase, branchVisibility } from "@/modules/academics-school/shared";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import { addPaise } from "@/modules/finance/money";
import { amountSchema, idSchema } from "@/modules/finance/validators";
import {
  assertCan,
  can,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { institutionToday } from "@/modules/staff";
import { SalaryError } from "./errors";

/**
 * What each staff member earns (ADR-0109).
 *
 * - Seeing it needs `salary.read`, changing it `salary.manage`, both in the staff member's home branch. A sign-in for the
 *   staff member is not needed.
 * - A change is a new row from a month on. Nothing is overwritten; a later row for the same month corrects it.
 * - Nobody sets their own salary, unless they may change who has access (the owner).
 * - The activity log says what changed and from when, never an amount.
 */
const s = schema.staff;
const b = schema.branches;
const setups = schema.salarySetups;
const items = schema.salarySetupItems;
const m = messages.salary;

export const MAX_ITEMS = 20;
/** How far ahead a change may be entered. */
export const MAX_MONTHS_AHEAD = 12;

export type SalaryItem = {
  kind: SalaryItemKind;
  name: string;
  amountPaise: number;
};
export type SalarySetup = {
  id: string;
  staffId: string;
  /** `YYYY-MM`: the first month it applies to. */
  from: string;
  revision: number;
  monthlyPaise: number;
  payDay: number;
  items: SalaryItem[];
  allowancesPaise: number;
  deductionsPaise: number;
  /** Before leave and advances: monthly amount and allowances, less deductions. */
  netPaise: number;
};

export const monthSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, m.chooseMonth);
const itemSchema = z.object({
  kind: z.enum(schema.SALARY_ITEM_KINDS),
  name: z.string().trim().min(1, m.itemName).max(60, m.itemNameLong),
  amount: amountSchema,
});
const setupSchema = z.object({
  staffId: idSchema,
  from: monthSchema,
  monthly: amountSchema,
  payDay: z.coerce
    .number(m.payDayInvalid)
    .int(m.payDayInvalid)
    .min(1, m.payDayInvalid)
    .max(28, m.payDayInvalid),
  items: z.array(itemSchema).max(MAX_ITEMS, m.tooManyItems),
});
export type SalarySetupInput = z.input<typeof setupSchema>;

export const monthNumber = (month: string): number =>
  Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
export const monthOf = (n: number): string =>
  `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;

const sum = (list: SalaryItem[], kind: SalaryItemKind) =>
  addPaise(...list.filter((i) => i.kind === kind).map((i) => i.amountPaise));

/** Setups with their items. The caller has checked the permission and gives the staff it may see. */
export async function loadSetups(
  db: DbExecutor,
  tenantId: string,
  where: SQL | undefined,
): Promise<SalarySetup[]> {
  const rows = await db
    .select()
    .from(setups)
    .where(and(eq(setups.tenantId, tenantId), where))
    .orderBy(desc(setups.effectiveFrom), desc(setups.revision));
  const lines =
    rows.length === 0
      ? []
      : await db
          .select()
          .from(items)
          .where(
            and(
              eq(items.tenantId, tenantId),
              inArray(
                items.setupId,
                rows.map((r) => r.id),
              ),
            ),
          )
          .orderBy(asc(items.position));
  return rows.map((row) => {
    const own = lines
      .filter((l) => l.setupId === row.id)
      .map(({ kind, name, amountPaise }) => ({ kind, name, amountPaise }));
    const allowancesPaise = sum(own, "allowance");
    const deductionsPaise = sum(own, "deduction");
    return {
      id: row.id,
      staffId: row.staffId,
      from: row.effectiveFrom.slice(0, 7),
      revision: row.revision,
      monthlyPaise: row.monthlyPaise,
      payDay: row.payDay,
      items: own,
      allowancesPaise,
      deductionsPaise,
      netPaise: addPaise(row.monthlyPaise, allowancesPaise, -deductionsPaise),
    };
  });
}

/** The setup that counts for a month, per staff member: the latest start, and of that the latest correction. */
export async function setupsForMonth(
  db: DbExecutor,
  tenantId: string,
  month: string,
  staffIds: string[],
): Promise<Map<string, SalarySetup>> {
  if (staffIds.length === 0) return new Map();
  const all = await loadSetups(
    db,
    tenantId,
    and(
      inArray(setups.staffId, staffIds),
      lte(setups.effectiveFrom, `${month}-01`),
    ),
  );
  const found = new Map<string, SalarySetup>();
  for (const setup of all)
    if (!found.has(setup.staffId)) found.set(setup.staffId, setup);
  return found;
}

export type SalaryPerson = {
  staffId: string;
  name: string;
  staffType: StaffType | null;
  staffTypeOther: string | null;
  branchName: string;
};
const personColumns = {
  staffId: s.id,
  name: s.fullName,
  staffType: s.staffType,
  staffTypeOther: s.staffTypeOther,
  branchName: b.name,
};

export type SalaryListRow = SalaryPerson & {
  current: SalarySetup | null;
  /** The month a later change starts, `YYYY-MM`. */
  nextFrom: string | null;
};

/** Everyone who works here, in this person's branches, with what they earn now. Nobody without a salary is left out. */
export async function listSalaries(
  db: Database,
  context: AccessContext,
): Promise<SalaryListRow[]> {
  assertCan(context, "salary.read");
  const { tenantId } = context;
  const month = (await institutionToday(db, tenantId)).slice(0, 7);
  const people = await db
    .select(personColumns)
    .from(s)
    .innerJoin(b, and(eq(b.tenantId, s.tenantId), eq(b.id, s.homeBranchId)))
    .where(
      and(
        eq(s.tenantId, tenantId),
        isNull(s.archivedAt),
        ne(s.employmentStatus, "left"),
        branchVisibility(context, s.homeBranchId),
      ),
    )
    .orderBy(asc(s.fullName), asc(s.id));
  if (people.length === 0) return [];
  const all = await loadSetups(
    db,
    tenantId,
    inArray(
      setups.staffId,
      people.map((p) => p.staffId),
    ),
  );
  return people.map((person) => {
    const own = all.filter((x) => x.staffId === person.staffId);
    return {
      ...person,
      current: own.find((x) => x.from <= month) ?? null,
      nextFrom: own.filter((x) => x.from > month).at(-1)?.from ?? null,
    };
  });
}

export type StaffSalary = SalaryPerson & {
  /** Newest first. The first one that has started is the current one, unless a later one corrects the same month. */
  history: (SalarySetup & {
    state: "current" | "next" | "past" | "corrected";
    createdAt: Date;
    createdByName: string;
  })[];
  archived: boolean;
  /** No longer works here. */
  left: boolean;
  canChange: boolean;
};

/** One staff member's salary with its whole history, or null when it is not theirs to see. */
export async function getStaffSalary(
  db: Database,
  context: AccessContext,
  staffId: string,
): Promise<StaffSalary | null> {
  assertCan(context, "salary.read");
  const person = await visiblePerson(db, context, staffId);
  if (!person) return null;
  const { tenantId } = context;
  const month = (await institutionToday(db, tenantId)).slice(0, 7);
  const [list, made] = await Promise.all([
    loadSetups(db, tenantId, eq(setups.staffId, person.staffId)),
    db
      .select({
        id: setups.id,
        createdAt: setups.createdAt,
        createdByName: schema.users.name,
      })
      .from(setups)
      .innerJoin(schema.users, eq(schema.users.id, setups.createdByUserId))
      .where(
        and(eq(setups.tenantId, tenantId), eq(setups.staffId, person.staffId)),
      ),
  ]);
  const by = new Map(made.map((x) => [x.id, x]));
  const current = list.find((x) => x.from <= month);
  const {
    membershipId,
    archivedAt,
    employmentStatus,
    branchId: _branch,
    ...shown
  } = person;
  return {
    ...shown,
    history: list.map((x, i) => ({
      ...x,
      state: list.slice(0, i).some((later) => later.from === x.from)
        ? "corrected"
        : x.from > month
          ? "next"
          : x === current
            ? "current"
            : "past",
      createdAt: by.get(x.id)!.createdAt,
      createdByName: by.get(x.id)!.createdByName,
    })),
    archived: archivedAt !== null,
    left: archivedAt !== null || employmentStatus === "left",
    canChange: !archivedAt && maySet(context, membershipId),
  };
}

/** Your own salary is set by someone else, unless you decide who has access anyway (the owner). */
export const maySet = (context: AccessContext, membershipId: string | null) =>
  can(context, "salary.manage") &&
  (membershipId !== context.membershipId || can(context, "roles.manage"));

export async function visiblePerson(
  db: DbExecutor,
  context: AccessContext,
  staffId: string,
) {
  const id = idSchema.safeParse(staffId);
  if (!id.success) return null;
  const [row] = await db
    .select({
      ...personColumns,
      branchId: s.homeBranchId,
      membershipId: s.membershipId,
      archivedAt: s.archivedAt,
      employmentStatus: s.employmentStatus,
    })
    .from(s)
    .innerJoin(b, and(eq(b.tenantId, s.tenantId), eq(b.id, s.homeBranchId)))
    .where(
      and(
        eq(s.tenantId, context.tenantId),
        eq(s.id, id.data),
        branchVisibility(context, s.homeBranchId),
      ),
    );
  return row ?? null;
}

/** One change at a time to a person's salary, advances and payments: pressing a button twice cannot do it twice. */
export async function lockPerson(
  tx: DbExecutor,
  tenantId: string,
  staffId: string,
): Promise<void> {
  await tx
    .select({ id: s.id })
    .from(s)
    .where(and(eq(s.tenantId, tenantId), eq(s.id, staffId)))
    .for("update");
}

export type SaveSetupResult = { id: string; status: "saved" | "same" };

/** Sets a salary from a month on (`salary.manage`). Saving the same again writes nothing. Audited without amounts. */
export async function saveSalarySetup(
  db: Database,
  context: AccessContext,
  input: SalarySetupInput,
): Promise<SaveSetupResult> {
  assertCan(context, "salary.manage");
  const data = setupSchema.parse(input);
  const { tenantId } = context;
  const wanted = data.items.map(({ amount, ...item }) => ({
    ...item,
    amountPaise: amount,
  }));
  if (
    sum(wanted, "deduction") > addPaise(data.monthly, sum(wanted, "allowance"))
  )
    throw new SalaryError("deductions_too_high");
  return db.transaction(async (tx) => {
    const person = await visiblePerson(tx, context, data.staffId);
    if (!person) throw new SalaryError("not_found");
    if (person.archivedAt) throw new SalaryError("archived");
    if (!maySet(context, person.membershipId)) throw new SalaryError("own");
    const month = (await institutionToday(tx, tenantId)).slice(0, 7);
    if (monthNumber(data.from) > monthNumber(month) + MAX_MONTHS_AHEAD)
      throw new SalaryError("too_far_ahead");
    await lockPerson(tx, tenantId, person.staffId);
    const before = (
      await setupsForMonth(tx, tenantId, data.from, [person.staffId])
    ).get(person.staffId);
    const fields = [
      ...(before?.monthlyPaise === data.monthly ? [] : ["monthlyAmount"]),
      ...(before?.payDay === data.payDay ? [] : ["payDay"]),
      ...(["allowance", "deduction"] as const).flatMap((kind) =>
        sameItems(before?.items ?? [], wanted, kind) ? [] : [`${kind}s`],
      ),
    ];
    if (before && fields.length === 0)
      return { id: before.id, status: "same" as const };
    const [row] = await tx
      .insert(setups)
      .values({
        tenantId,
        staffId: person.staffId,
        effectiveFrom: `${data.from}-01`,
        revision: before?.from === data.from ? before.revision + 1 : 1,
        monthlyPaise: data.monthly,
        payDay: data.payDay,
        createdByUserId: context.userId,
      })
      .returning({ id: setups.id });
    if (wanted.length > 0)
      await tx.insert(items).values(
        wanted.map((item, position) => ({
          ...item,
          tenantId,
          setupId: row!.id,
          position,
        })),
      );
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "salary.setup_saved",
      resourceType: "staff",
      resourceId: person.staffId,
      newValues: { setupId: row!.id, from: data.from, fields },
    });
    return { id: row!.id, status: "saved" as const };
  });
}

function sameItems(
  a: SalaryItem[],
  c: SalaryItem[],
  kind: SalaryItemKind,
): boolean {
  const text = (list: SalaryItem[]) =>
    JSON.stringify(
      list.filter((i) => i.kind === kind).map((i) => [i.name, i.amountPaise]),
    );
  return text(a) === text(c);
}
