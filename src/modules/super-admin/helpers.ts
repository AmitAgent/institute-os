import { and, asc, desc, eq, gte, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { getControlDb, schema, type Database } from "@/lib/db";
import type { DbTransaction } from "@/modules/audit";
import { addMonths } from "@/modules/maintenance";
import { auditedAction, type ProviderActor } from "./audit";
import { helperDues, type HelperDue } from "./helper-dues";
import {
  optionalPastDay,
  parseInput,
  pastDay,
  phoneField,
  providerToday,
  requiredText,
  rupeesField,
  SuperInputError,
  wholeNumber,
} from "./input";
import {
  listPaidRecharges,
  withInstitute,
  type PaidRechargeRow,
} from "./institutes";

/**
 * Helpers (Phase 84, ADR-0095): people who support institutes for the provider. They have no account here. Everything is
 * in the control database.
 */
const ph = schema.providerHelpers;
const pl = schema.providerHelperLinks;
const pp = schema.providerHelperPayments;
const ps = schema.providerSupportRequests;

export type Helper = typeof ph.$inferSelect;
export type HelperPayment = typeof pp.$inferSelect;

const helperSchema = z.object({
  name: requiredText(120),
  phone: phoneField,
  language: requiredText(40),
  joiningPercent: wholeNumber(100),
  monthly: z
    .string()
    .regex(/^\s*0+\s*$/)
    .transform(() => 0)
    .or(rupeesField.refine((v) => v <= 200_000, "At most 2,000 rupees.")),
  leftOn: optionalPastDay,
  reviewed: z.boolean(),
});
export type HelperInput = z.input<typeof helperSchema>;

export class HelperNotFoundError extends Error {
  constructor() {
    super("This helper was not found.");
    this.name = "HelperNotFoundError";
  }
}

/** Changes to links and payments happen one at a time, so nothing is linked or paid twice. */
const lock = (tx: DbTransaction) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtext('provider:helpers'))`);

const values = (data: z.output<typeof helperSchema>) => ({
  name: data.name,
  phone: data.phone,
  language: data.language,
  joiningPercent: data.joiningPercent,
  monthlyPaise: data.monthly,
});

export async function addHelper(
  actor: ProviderActor,
  input: Omit<HelperInput, "leftOn" | "reviewed">,
): Promise<number> {
  const data = parseInput(helperSchema, {
    ...input,
    leftOn: "",
    reviewed: true,
  });
  return auditedAction(
    getControlDb(),
    actor,
    { action: "helper.add", instituteSlug: null },
    async () => {
      const [row] = await getControlDb()
        .insert(ph)
        .values({ ...values(data), ratesReviewedOn: providerToday() })
        .returning({ number: ph.number });
      return row!.number;
    },
    (number) => ({ helper: number }),
  );
}

export async function saveHelper(
  actor: ProviderActor,
  number: number,
  input: HelperInput,
): Promise<void> {
  const data = parseInput(helperSchema, input);
  const today = providerToday();
  await auditedAction(
    getControlDb(),
    actor,
    {
      action: "helper.save",
      instituteSlug: null,
      details: {
        helper: number,
        joiningPercent: data.joiningPercent,
        monthlyPaise: data.monthly,
        leftOn: data.leftOn,
        reviewed: data.reviewed,
      },
    },
    () =>
      getControlDb().transaction(async (tx) => {
        await lock(tx);
        const [row] = await tx
          .update(ph)
          .set({
            ...values(data),
            leftOn: data.leftOn,
            ...(data.reviewed ? { ratesReviewedOn: today } : {}),
          })
          .where(eq(ph.number, number))
          .returning({ id: ph.id });
        if (!row) throw new HelperNotFoundError();
        if (data.leftOn)
          await tx
            .update(pl)
            // Their last day still counts; a link that began later never counted.
            .set({
              untilOn: sql`greatest(${pl.fromOn}, ${data.leftOn}::date + 1)`,
            })
            .where(and(eq(pl.helperId, row.id), isNull(pl.untilOn)));
      }),
  );
}

/** Gives an institute another helper from a day on, or none. The old link stays as history. */
export async function changeHelper(
  actor: ProviderActor,
  slug: string,
  input: { helper: string; from: string },
): Promise<void> {
  const from = parseInput(z.object({ from: pastDay }), input).from;
  const number = input.helper === "" ? null : Number(input.helper);
  await withInstitute(slug, async () => {});
  await auditedAction(
    getControlDb(),
    actor,
    {
      action: "helper.change",
      instituteSlug: slug,
      details: { helper: number, from },
    },
    () =>
      getControlDb().transaction((tx) => linkHelper(tx, slug, number, from)),
  );
}

export async function linkHelper(
  tx: DbTransaction,
  slug: string,
  number: number | null,
  from: string,
): Promise<void> {
  await lock(tx);
  const helper =
    number === null
      ? null
      : (await tx.select().from(ph).where(eq(ph.number, number)))[0];
  if (helper === undefined) throw new HelperNotFoundError();
  if (helper?.leftOn)
    throw new SuperInputError("This helper has left.", {
      helper: "This helper has left.",
    });
  const [last] = await tx
    .select()
    .from(pl)
    .where(eq(pl.instituteSlug, slug))
    .orderBy(desc(pl.fromOn), desc(pl.createdAt))
    .limit(1);
  const open = last?.untilOn === null ? last : undefined;
  if ((open?.helperId ?? null) === (helper?.id ?? null))
    throw new SuperInputError("Nothing changed: choose another helper.", {
      helper: "This is the present choice.",
    });
  if (last && from < last.fromOn)
    throw new SuperInputError("This day is inside an earlier helper's time.", {
      from: "Choose a later day: an earlier helper covers this one.",
    });
  if (last && (last.untilOn === null || last.untilOn > from))
    await tx.update(pl).set({ untilOn: from }).where(eq(pl.id, last.id));
  if (helper)
    await tx
      .insert(pl)
      .values({ instituteSlug: slug, helperId: helper.id, fromOn: from });
}

export type LinkRow = {
  instituteSlug: string;
  fromOn: string;
  untilOn: string | null;
  helper: Pick<Helper, "id" | "number" | "name" | "phone">;
};

/** Links, newest first; those corrected on the same day are left out. */
export const listLinks = (slug?: string): Promise<LinkRow[]> =>
  getControlDb()
    .select({
      instituteSlug: pl.instituteSlug,
      fromOn: pl.fromOn,
      untilOn: pl.untilOn,
      helper: {
        id: ph.id,
        number: ph.number,
        name: ph.name,
        phone: ph.phone,
      },
    })
    .from(pl)
    .innerJoin(ph, eq(ph.id, pl.helperId))
    .where(
      and(
        slug === undefined ? undefined : eq(pl.instituteSlug, slug),
        sql`(${pl.untilOn} IS NULL OR ${pl.untilOn} > ${pl.fromOn})`,
      ),
    )
    .orderBy(desc(pl.fromOn), desc(pl.createdAt));

export const listHelpers = (): Promise<Helper[]> =>
  getControlDb()
    .select()
    .from(ph)
    .orderBy(sql`${ph.leftOn} IS NOT NULL`, asc(ph.number));

/** Everything owed to helpers today. */
export async function allDues(today = providerToday()) {
  const paid = await listPaidRecharges();
  return {
    dues: await duesFrom(getControlDb(), today, paid.recharges),
    unreachable: paid.unreachable,
  };
}

/**
 * Reads only through `db`. Inside a transaction that holds the lock, asking the pool for another connection could wait
 * for ever: the others may all be held by people waiting for the same lock.
 */
async function duesFrom(
  db: Database | DbTransaction,
  today: string,
  recharges: PaidRechargeRow[],
): Promise<HelperDue[]> {
  const details = await db.select().from(schema.providerInstitutes);
  const links = await db.select().from(pl);
  const helpers = await db.select().from(ph);
  const payments = await db.select().from(pp).where(isNull(pp.cancelNote));
  const rates = new Map(helpers.map((h) => [h.id, h]));
  return [...new Set(links.map((l) => l.instituteSlug))].flatMap((slug) => {
    const d = details.find((x) => x.slug === slug);
    return helperDues({
      today,
      institute: {
        slug,
        kind: d?.kind ?? "customer",
        setupFeePaise: d?.setupFeePaise ?? null,
        setupPaidOn: d?.setupPaidOn ?? null,
        trainingDoneOn: d?.trainingDoneOn ?? null,
      },
      links: links.filter((l) => l.instituteSlug === slug),
      rates,
      recharges: recharges.filter((r) => r.slug === slug),
      paid: payments.filter((p) => p.instituteSlug === slug),
    });
  });
}

export async function getHelperPage(number: number, today = providerToday()) {
  const control = getControlDb();
  const [helper] = await control.select().from(ph).where(eq(ph.number, number));
  if (!helper) throw new HelperNotFoundError();
  const since = addMonths(today, -3);
  const [links, { dues, unreachable }, payments, [work]] = await Promise.all([
    listLinks(),
    allDues(today),
    control
      .select()
      .from(pp)
      .where(eq(pp.helperId, helper.id))
      .orderBy(desc(pp.paidOn), desc(pp.createdAt)),
    control
      .select({
        minutes: sql<number>`coalesce(sum(${ps.minutesSpent}), 0)::int`,
        km: sql<number>`coalesce(sum(${ps.travelKm}), 0)::int`,
      })
      .from(ps)
      .where(and(eq(ps.helperId, helper.id), gte(ps.openedOn, since))),
  ]);
  return {
    helper,
    links: links.filter((l) => l.helper.id === helper.id),
    dues: dues.filter((d) => d.helperId === helper.id),
    unreachable,
    payments,
    work: {
      ...work!,
      paidPaise: payments
        .filter((p) => !p.cancelNote && p.paidOn >= since)
        .reduce((sum, p) => sum + p.amountPaise, 0),
    },
    reviewDue: !helper.leftOn && addMonths(helper.ratesReviewedOn, 3) <= today,
  };
}

const paySchema = z.object({
  paidOn: pastDay,
  reference: requiredText(100),
});
const CHANGED =
  "This changed since the page was opened. Nothing was recorded. Check the list and try again.";

/** Records one due amount as paid. The amount comes from the rules, never from the form. */
export async function payHelper(
  actor: ProviderActor,
  input: {
    helper: number;
    slug: string;
    kind: string;
    periodStart: string;
    /** What the page showed. */
    amountPaise: number;
    paidOn: string;
    reference: string;
  },
): Promise<void> {
  const data = parseInput(paySchema, input);
  const periodStart = input.periodStart || null;
  await auditedAction(
    getControlDb(),
    actor,
    {
      action: "helper.pay",
      instituteSlug: input.slug,
      details: {
        helper: input.helper,
        kind: input.kind,
        periodStart,
        amountPaise: input.amountPaise,
        ...data,
      },
    },
    async () => {
      // Read before the lock: it may take seconds. The unique indexes stop a second payment for the same thing.
      const { recharges } = await listPaidRecharges();
      await getControlDb().transaction(async (tx) => {
        await lock(tx);
        const [helper] = await tx
          .select()
          .from(ph)
          .where(eq(ph.number, input.helper));
        const dues = await duesFrom(tx, providerToday(), recharges);
        const due = dues.find(
          (d) =>
            d.helperId === helper?.id &&
            d.instituteSlug === input.slug &&
            d.kind === input.kind &&
            d.periodStart === periodStart,
        );
        if (!due || due.amountPaise !== input.amountPaise)
          throw new SuperInputError(CHANGED);
        await tx.insert(pp).values({
          helperId: due.helperId,
          instituteSlug: due.instituteSlug,
          kind: due.kind,
          periodStart: due.periodStart,
          amountPaise: due.amountPaise,
          ...data,
        });
      });
    },
  );
}

export async function cancelHelperPayment(
  actor: ProviderActor,
  input: { helper: number; paymentId: string; note: string },
): Promise<void> {
  const { note } = parseInput(z.object({ note: requiredText(300) }), input);
  if (!z.uuid().safeParse(input.paymentId).success)
    throw new SuperInputError(CHANGED);
  await auditedAction(
    getControlDb(),
    actor,
    {
      action: "helper.payment_cancel",
      instituteSlug: null,
      details: { helper: input.helper, paymentId: input.paymentId, note },
    },
    async () => {
      const rows = await getControlDb()
        .update(pp)
        .set({ cancelNote: note })
        .where(
          and(
            eq(pp.id, input.paymentId),
            isNull(pp.cancelNote),
            sql`${pp.helperId} = (select id from provider_helpers where number = ${input.helper})`,
          ),
        )
        .returning({ id: pp.id });
      if (!rows.length) throw new SuperInputError(CHANGED);
    },
  );
}

/** Money paid to helpers, for the monthly report. */
export const listHelperPayments = (control: Database) =>
  control.select().from(pp).where(isNull(pp.cancelNote));
