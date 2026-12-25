import { and, desc, eq, gte, lt } from "drizzle-orm";
import { z } from "zod";
import { getControlDb, schema } from "@/lib/db";
import { addMonths } from "@/modules/maintenance";
import { auditedAction, type ProviderActor } from "./audit";
import { listInstituteDetails } from "./details";
import { listHelperPayments } from "./helpers";
import {
  parseInput,
  pastDay,
  requiredText,
  rupeesField,
  SuperInputError,
} from "./input";
import { listPaidRecharges, withInstitute } from "./institutes";

/**
 * Income and cost per institute and month (Phase 83, ADR-0096), by the day the money moved. WhatsApp, AI and payment
 * gateway charges are paid by each institute itself (ADR-0091), so they are not the provider's cost.
 */
const pc = schema.providerCosts;

export type Entry = {
  slug: string | null;
  day: string;
  amountPaise: number;
  kind: "recharge" | "setup" | "helper" | "other";
};
export type ReportRow = {
  slug: string | null;
  recharge: number;
  setup: number;
  helper: number;
  other: number;
  result: number;
};

/** Pure: totals per institute for one month (YYYY-MM). Shared costs have no slug and come last. */
export function monthReport(entries: Entry[], month: string): ReportRow[] {
  const rows = new Map<string | null, ReportRow>();
  for (const e of entries) {
    if (e.day.slice(0, 7) !== month) continue;
    const row = rows.get(e.slug) ?? {
      slug: e.slug,
      recharge: 0,
      setup: 0,
      helper: 0,
      other: 0,
      result: 0,
    };
    row[e.kind] += e.amountPaise;
    row.result = row.recharge + row.setup - row.helper - row.other;
    rows.set(e.slug, row);
  }
  return [...rows.values()].sort((a, b) =>
    a.slug === null ? 1 : b.slug === null ? -1 : a.slug.localeCompare(b.slug),
  );
}

export const sumRows = (rows: ReportRow[]): Omit<ReportRow, "slug"> =>
  rows.reduce(
    (sum, r) => ({
      recharge: sum.recharge + r.recharge,
      setup: sum.setup + r.setup,
      helper: sum.helper + r.helper,
      other: sum.other + r.other,
      result: sum.result + r.result,
    }),
    { recharge: 0, setup: 0, helper: 0, other: 0, result: 0 },
  );

/** The 12 months up to `month`, newest first. */
export const lastMonths = (month: string) =>
  Array.from({ length: 12 }, (_, i) =>
    addMonths(`${month}-01`, -i).slice(0, 7),
  );

export async function getReport(month: string) {
  const control = getControlDb();
  const [paid, details, helpers, costs, listed] = await Promise.all([
    listPaidRecharges(),
    listInstituteDetails(),
    listHelperPayments(control),
    control.select().from(pc),
    control
      .select()
      .from(pc)
      .where(
        and(
          gte(pc.paidOn, `${month}-01`),
          lt(pc.paidOn, addMonths(`${month}-01`, 1)),
        ),
      )
      .orderBy(desc(pc.paidOn), desc(pc.createdAt)),
  ]);
  const entries: Entry[] = [
    ...paid.recharges.map((r) => ({
      slug: r.slug,
      day: r.paidOn,
      amountPaise: r.amountPaise,
      kind: "recharge" as const,
    })),
    ...details
      .filter((d) => d.setupPaidOn && d.setupFeePaise)
      .map((d) => ({
        slug: d.slug,
        day: d.setupPaidOn!,
        amountPaise: d.setupFeePaise!,
        kind: "setup" as const,
      })),
    ...helpers.map((p) => ({
      slug: p.instituteSlug,
      day: p.paidOn,
      amountPaise: p.amountPaise,
      kind: "helper" as const,
    })),
    ...costs.map((c) => ({
      slug: c.instituteSlug,
      day: c.paidOn,
      amountPaise: c.amountPaise,
      kind: "other" as const,
    })),
  ];
  const rows = monthReport(entries, month);
  return {
    rows,
    total: sumRows(rows),
    year: lastMonths(month).map((m) => ({
      month: m,
      ...sumRows(monthReport(entries, m)),
    })),
    costs: listed,
    unreachable: paid.unreachable,
  };
}

const costSchema = z.object({
  paidOn: pastDay,
  slug: z
    .string()
    .trim()
    .transform((v) => v || null),
  label: requiredText(120),
  amount: rupeesField,
});

export async function addCost(
  actor: ProviderActor,
  input: z.input<typeof costSchema>,
): Promise<void> {
  const { slug, amount, ...data } = parseInput(costSchema, input);
  if (slug) await withInstitute(slug, async () => {});
  await auditedAction(
    getControlDb(),
    actor,
    {
      action: "cost.add",
      instituteSlug: slug,
      details: { ...data, amountPaise: amount },
    },
    async () => {
      await getControlDb()
        .insert(pc)
        .values({ ...data, instituteSlug: slug, amountPaise: amount });
    },
  );
}

/** A cost typed by mistake. The log keeps what it was. */
export async function removeCost(
  actor: ProviderActor,
  id: string,
): Promise<void> {
  const [cost] = z.uuid().safeParse(id).success
    ? await getControlDb().select().from(pc).where(eq(pc.id, id))
    : [];
  if (!cost) throw new SuperInputError("This cost is no longer there.");
  await auditedAction(
    getControlDb(),
    actor,
    {
      action: "cost.remove",
      instituteSlug: cost.instituteSlug,
      details: {
        paidOn: cost.paidOn,
        label: cost.label,
        amountPaise: cost.amountPaise,
      },
    },
    async () => {
      await getControlDb().delete(pc).where(eq(pc.id, id));
    },
  );
}
