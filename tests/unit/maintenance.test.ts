import { describe, expect, it } from "vitest";
import {
  addDays,
  addMonths,
  maintenanceStatusOn,
  rechargeEndsOn,
  rechargePricePaise,
} from "@/modules/maintenance";
import { PERMISSION_KEYS } from "@/modules/identity-access/permissions";
import { maintenanceBlocks } from "@/modules/maintenance/gate";

describe("Phase 57.1: maintenance recharge rules", () => {
  it("prices any 1–12 months at ₹2,000 a month", () => {
    expect(rechargePricePaise(1)).toBe(200_000);
    expect(rechargePricePaise(12)).toBe(2_400_000);
  });

  it("ends the day before the same date n months later, clamped like PostgreSQL", () => {
    expect(rechargeEndsOn("2026-12-19", 1)).toBe("2027-01-18");
    expect(rechargeEndsOn("2026-12-19", 12)).toBe("2027-12-18");
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(rechargeEndsOn("2027-01-01", 1)).toBe("2027-01-31");
  });

  // Worked out by hand: the last day covered by a recharge of 1, 3, 6 and 12 months.
  it.each([
    // Across the year end
    ["2026-12-26", "2027-01-25", "2027-03-25", "2027-06-25", "2027-12-25"],
    ["2026-12-28", "2027-01-27", "2027-03-27", "2027-06-27", "2027-12-27"],
    ["2026-12-29", "2027-01-28", "2027-03-28", "2027-06-28", "2027-12-28"],
    ["2026-12-30", "2027-01-29", "2027-03-29", "2027-06-29", "2027-12-29"],
    ["2026-12-31", "2027-01-30", "2027-03-30", "2027-06-29", "2027-12-30"],
    // Into a 28-day February
    ["2027-01-26", "2027-02-25", "2027-04-25", "2027-07-25", "2028-01-25"],
    ["2027-01-28", "2027-02-27", "2027-04-27", "2027-07-27", "2028-01-27"],
    ["2027-01-29", "2027-02-27", "2027-04-28", "2027-07-28", "2028-01-28"],
    ["2027-01-30", "2027-02-27", "2027-04-29", "2027-07-29", "2028-01-29"],
    ["2027-01-31", "2027-02-27", "2027-04-29", "2027-07-30", "2028-01-30"],
    // Into, in and out of a leap February
    ["2028-01-29", "2028-02-28", "2028-04-28", "2028-07-28", "2029-01-28"],
    ["2028-01-31", "2028-02-28", "2028-04-29", "2028-07-30", "2029-01-30"],
    ["2028-02-01", "2028-02-29", "2028-04-30", "2028-07-31", "2029-01-31"],
    ["2028-02-29", "2028-03-28", "2028-05-28", "2028-08-28", "2029-02-27"],
    // The end of 30-day and 31-day months
    ["2027-04-30", "2027-05-29", "2027-07-29", "2027-10-29", "2028-04-29"],
    ["2027-08-31", "2027-09-29", "2027-11-29", "2028-02-28", "2028-08-30"],
  ])("a recharge from %s ends on the right day", (startsOn, ...ends) => {
    expect([1, 3, 6, 12].map((n) => rechargeEndsOn(startsOn, n))).toEqual(ends);
  });

  it("one-month recharges recorded one after another never leave a gap", () => {
    let startsOn = "2027-01-31";
    for (let i = 0; i < 24; i++) {
      const next = addDays(rechargeEndsOn(startsOn, 1), 1);
      expect(next).toBe(addMonths(startsOn, 1));
      startsOn = next;
    }
  });

  it("goes active → ending soon (7 days) → grace (7 days) → blocked", () => {
    const until = "2027-01-18";
    expect(maintenanceStatusOn(null, "2027-01-01").state).toBe("not_started");
    expect(maintenanceStatusOn(until, "2027-01-01")).toMatchObject({
      state: "active",
      daysLeft: 18,
    });
    expect(maintenanceStatusOn(until, "2027-01-12")).toMatchObject({
      state: "ending_soon",
      daysLeft: 7,
    });
    expect(maintenanceStatusOn(until, "2027-01-18").daysLeft).toBe(1);
    expect(maintenanceStatusOn(until, "2027-01-19")).toMatchObject({
      state: "grace",
      graceUntil: "2027-01-25",
    });
    expect(maintenanceStatusOn(until, "2027-01-25").state).toBe("grace");
    expect(maintenanceStatusOn(until, "2027-01-26").state).toBe("blocked");
  });

  it("when blocked, refuses the admin site but keeps families and the maintenance page open", () => {
    const owner = new Set(PERMISSION_KEYS);
    expect(maintenanceBlocks("blocked", "fees.read", owner)).toBe(true);
    expect(maintenanceBlocks("blocked", "portal.admin.access", owner)).toBe(
      true,
    );
    expect(maintenanceBlocks("blocked", "maintenance.view", owner)).toBe(false);
    expect(maintenanceBlocks("blocked", "portal.parent.access", owner)).toBe(
      false,
    );
    expect(maintenanceBlocks("blocked", "portal.student.access", owner)).toBe(
      false,
    );
    expect(maintenanceBlocks("grace", "fees.read", owner)).toBe(false);
    expect(maintenanceBlocks("not_started", "fees.read", owner)).toBe(false);
    expect(maintenanceBlocks(null, "fees.read", owner)).toBe(false);
  });
});
