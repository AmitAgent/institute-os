/** One class placement that started before the billed month ended, with the dates of its academic year. */
export type BillablePlacement = {
  classId: string;
  /** Still open, or ended after the month began. */
  inForce: boolean;
  /** YYYY-MM-DD. */
  yearStartsOn: string;
  /** YYYY-MM-DD. */
  yearEndsOn: string;
};

/**
 * The placement whose class sets a month's fee (`period` is YYYY-MM; `placements` oldest first).
 *
 * The first placement in force in the month's own academic year wins, so April bills the new class even when the
 * student was promoted after 1 April. When only a later year's placement is in force, the student was promoted
 * early: the rest of the old year still bills the old class. Otherwise it is the first placement in force, as it was
 * before promotion existed.
 */
export function billingPlacement<P extends BillablePlacement>(
  placements: readonly P[],
  period: string,
): P | undefined {
  const inYear = placements.filter(
    (p) =>
      p.yearStartsOn.slice(0, 7) <= period &&
      period <= p.yearEndsOn.slice(0, 7),
  );
  const inForce = placements.filter((p) => p.inForce);
  const current = inYear.find((p) => p.inForce);
  if (current) return current;
  const promotedEarly =
    inForce.length > 0 &&
    inForce.every((p) => p.yearStartsOn.slice(0, 7) > period);
  return (promotedEarly ? inYear.at(-1) : undefined) ?? inForce[0];
}
