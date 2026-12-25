import type { HelperPaymentKind, ProviderInstituteKind } from "@/lib/db/schema";
import { addDays, addMonths } from "@/modules/maintenance";

/**
 * What a helper is owed (Phase 84, ADR-0095). Pure. A payment is due only after the institute's own money arrived:
 *
 * - joining, first half: once the one-time fee is paid; second half: once staff training is also done. Both go to the
 *   helper linked on the day the fee was paid, or else the first one linked after it;
 * - monthly: for each month of a PAID recharge, once that month is over, to the helper linked on its last day. Free
 *   months (the first one, demo and own institutes) earn nothing.
 *
 * A rate change applies to everything not paid yet.
 */
export type HelperLink = {
  helperId: string;
  fromOn: string;
  untilOn: string | null;
};
export type HelperRates = { joiningPercent: number; monthlyPaise: number };
export type PaidRecharge = { startsOn: string; months: number };
export type HelperDue = {
  helperId: string;
  instituteSlug: string;
  kind: HelperPaymentKind;
  periodStart: string | null;
  /** Last day of the month it is for. */
  periodEnd: string | null;
  dueOn: string;
  amountPaise: number;
};
export type DuesInput = {
  today: string;
  institute: {
    slug: string;
    kind: ProviderInstituteKind;
    setupFeePaise: number | null;
    setupPaidOn: string | null;
    trainingDoneOn: string | null;
  };
  links: HelperLink[];
  rates: ReadonlyMap<string, HelperRates>;
  recharges: PaidRecharge[];
  /** Payments that were not cancelled. */
  paid: { kind: HelperPaymentKind; periodStart: string | null }[];
};

const later = (a: string, b: string) => (a > b ? a : b);

export function helperDues(input: DuesInput): HelperDue[] {
  const { institute, today, rates, paid } = input;
  // A link that ended on the day it began was a correction and covers nothing.
  const links = input.links
    .filter((l) => l.untilOn === null || l.untilOn > l.fromOn)
    .sort((a, b) => a.fromOn.localeCompare(b.fromOn));
  const linkedOn = (day: string) =>
    links.find(
      (l) => l.fromOn <= day && (l.untilOn === null || day < l.untilOn),
    );
  const dues: HelperDue[] = [];
  const add = (
    helperId: string,
    due: Omit<HelperDue, "helperId" | "instituteSlug">,
  ) => {
    if (due.dueOn <= today && due.amountPaise > 0)
      dues.push({ helperId, instituteSlug: institute.slug, ...due });
  };

  const { setupFeePaise, setupPaidOn, trainingDoneOn } = institute;
  if (institute.kind === "customer" && setupFeePaise && setupPaidOn) {
    const link =
      linkedOn(setupPaidOn) ?? links.find((l) => l.fromOn > setupPaidOn);
    const rate = link && rates.get(link.helperId);
    if (link && rate) {
      const total = Math.round((setupFeePaise * rate.joiningPercent) / 100);
      const half = Math.floor(total / 2);
      const from = later(setupPaidOn, link.fromOn);
      const joining = { periodStart: null, periodEnd: null };
      if (!paid.some((p) => p.kind === "joining_fee"))
        add(link.helperId, {
          ...joining,
          kind: "joining_fee",
          dueOn: from,
          amountPaise: half,
        });
      if (trainingDoneOn && !paid.some((p) => p.kind === "joining_training"))
        add(link.helperId, {
          ...joining,
          kind: "joining_training",
          dueOn: later(from, trainingDoneOn),
          amountPaise: total - half,
        });
    }
  }

  for (const recharge of input.recharges)
    for (let i = 0; i < recharge.months; i++) {
      const periodStart = addMonths(recharge.startsOn, i);
      const next = addMonths(recharge.startsOn, i + 1);
      const periodEnd = addDays(next, -1);
      const link = linkedOn(periodEnd);
      const rate = link && rates.get(link.helperId);
      if (!link || !rate) continue;
      // Overlap, not equality: a recharge cancelled and recorded again may start on another day.
      const done = paid.some(
        (p) =>
          p.periodStart !== null &&
          p.periodStart < next &&
          addMonths(p.periodStart, 1) > periodStart,
      );
      if (!done)
        add(link.helperId, {
          kind: "monthly",
          periodStart,
          periodEnd,
          dueOn: next,
          amountPaise: rate.monthlyPaise,
        });
    }
  return dues.sort((a, b) => a.dueOn.localeCompare(b.dueOn));
}
