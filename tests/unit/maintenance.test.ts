import { describe, expect, it } from "vitest";
import {
  addMonths,
  maintenanceStatusOn,
  rechargeEndsOn,
  rechargePricePaise,
} from "@/modules/maintenance";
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
    expect(maintenanceBlocks("blocked", "fees.read")).toBe(true);
    expect(maintenanceBlocks("blocked", "portal.admin.access")).toBe(true);
    expect(maintenanceBlocks("blocked", "maintenance.view")).toBe(false);
    expect(maintenanceBlocks("blocked", "portal.parent.access")).toBe(false);
    expect(maintenanceBlocks("blocked", "portal.student.access")).toBe(false);
    expect(maintenanceBlocks("grace", "fees.read")).toBe(false);
    expect(maintenanceBlocks("not_started", "fees.read")).toBe(false);
    expect(maintenanceBlocks(null, "fees.read")).toBe(false);
  });
});
