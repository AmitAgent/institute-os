import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  acknowledgeSecurityAlert,
  listSecurityAlerts,
  networkOf,
  openSecurityAlertCount,
  scanSecurityAlerts,
} from "@/modules/identity-access/security-alerts";
import {
  holdsTwoFactorRole,
  twoFactorMissing,
} from "@/modules/identity-access/two-factor";
import { educationWorld, type EducationWorld } from "./education-setup";

vi.mock("server-only", () => ({}));

/**
 * Phase 56 (ADR-0084): the two-factor requirement applies to owners and principals only when switched on; unusual
 * activity becomes one alert per event for the owner of each institute the person belongs to, and nobody else.
 */
let w: EducationWorld;
const db = () => w.handle.db;

beforeAll(async () => {
  w = await educationWorld("p56");
}, 300_000);
afterAll(async () => {
  await w?.close();
});

const at = (iso: string) => new Date(iso);

describe("Phase 56: two-factor requirement", () => {
  it("applies to owner and principal only, and only when the institute switches it on", async () => {
    const check = (ctx: typeof w.ctx.owner, enabled = false) =>
      twoFactorMissing(db(), {
        tenantId: ctx.tenantId,
        membershipId: ctx.membershipId,
        twoFactorEnabled: enabled,
      });
    expect(await check(w.ctx.owner)).toBe(false);
    await w.enable("identity.two_factor_required");
    expect(await check(w.ctx.owner)).toBe(true);
    expect(await check(w.ctx.principal)).toBe(true);
    expect(await check(w.ctx.owner, true)).toBe(false);
    expect(await check(w.ctx.teacherA)).toBe(false);
    expect(await check(w.ctx.accountant)).toBe(false);
    // Another institute has not switched it on.
    expect(await check(w.ctx.ownerBeta)).toBe(false);
    expect(
      await holdsTwoFactorRole(db(), w.ids.alpha!, w.ctx.teacherA.membershipId),
    ).toBe(false);
  });
});

describe("Phase 56: unusual-activity alerts", () => {
  it("raises each alert once, for the institutes the person belongs to, and only the owner sees them", async () => {
    const teacher = w.ctx.teacherA.userId;
    const now = at("2026-12-23T20:00:00Z"); // 01:30 the next night in Asia/Kolkata
    await w.sql(
      "update tenant_settings set timezone = 'Asia/Kolkata' where tenant_id = $1",
      [w.ids.alpha],
    );
    // Ten failed sign-ins on the teacher's account within one hour.
    for (let i = 0; i < 10; i++)
      await w.sql(
        "insert into sign_in_events (user_id, outcome, created_at) values ($1, 'failure', $2)",
        [teacher, at(`2026-12-23T19:0${i}:00Z`)],
      );
    // A device seen 10 days ago signs in at night: no alert. A new device: alert.
    const known = "a".repeat(64);
    const fresh = "b".repeat(64);
    await w.sql(
      "insert into sign_in_events (user_id, outcome, device_key, created_at) values ($1, 'success', $2, $3), ($1, 'success', $2, $4), ($1, 'success', $5, $4)",
      [
        teacher,
        known,
        at("2026-12-13T10:00:00Z"),
        at("2026-12-23T19:30:00Z"),
        fresh,
      ],
    );
    // An afternoon sign-in from a new device (institute time) is not at night.
    await w.sql(
      "insert into sign_in_events (user_id, outcome, device_key, created_at) values ($1, 'success', $2, $3)",
      [w.ctx.principal.userId, "c".repeat(64), at("2026-12-23T08:30:00Z")],
    );
    await w.sql(
      "insert into sign_in_events (user_id, outcome, created_at) values ($1, 'two_factor_off', $2)",
      [w.ctx.principal.userId, at("2026-12-23T19:40:00Z")],
    );
    // A large export and a small one.
    await w.sql(
      `insert into audit_logs (tenant_id, actor_user_id, source, action, resource_type, resource_id, new_values, created_at)
       values ($1::uuid, $2, 'app', 'report.exported', 'tenant', $1::text, '{"report":"expenses","rows":500}', $3),
              ($1, $2, 'app', 'report.exported', 'tenant', $1::text, '{"report":"cashbook","rows":20}', $3)`,
      [w.ids.alpha, w.ctx.accountant.userId, at("2026-12-23T19:50:00Z")],
    );

    expect(await scanSecurityAlerts(db(), now)).toBe(4);
    expect(await scanSecurityAlerts(db(), now)).toBe(0);
    const alerts = (await listSecurityAlerts(db(), w.ctx.owner))!;
    expect(alerts.map((a) => a.kind).sort()).toEqual([
      "bulk_export",
      "failed_sign_ins",
      "new_device_at_night",
      "two_factor_off",
    ]);
    const night = alerts.find((a) => a.kind === "new_device_at_night")!;
    expect(night.details).toMatchObject({ hour: 1 });
    expect(alerts.find((a) => a.kind === "bulk_export")!.details).toEqual({
      what: "expenses",
      rows: 500,
    });

    expect(await listSecurityAlerts(db(), w.ctx.principal)).toBeNull();
    expect(await listSecurityAlerts(db(), w.ctx.ownerBeta)).toEqual([]);
    expect(await openSecurityAlertCount(db(), w.ctx.owner)).toBe(4);
    expect(await openSecurityAlertCount(db(), w.ctx.principal)).toBe(0);

    expect(
      await acknowledgeSecurityAlert(db(), w.ctx.principal, night.id),
    ).toBe(false);
    expect(await acknowledgeSecurityAlert(db(), w.ctx.owner, night.id)).toBe(
      true,
    );
    expect(await acknowledgeSecurityAlert(db(), w.ctx.owner, night.id)).toBe(
      false,
    );
    expect(await openSecurityAlertCount(db(), w.ctx.owner)).toBe(3);
    await expect(
      w.sql("delete from security_alerts where id = $1", [night.id]),
    ).rejects.toThrow(/kept/);
  });

  it("forgets sign-in events after 90 days", async () => {
    await w.sql(
      "insert into sign_in_events (user_id, outcome, created_at) values ($1, 'success', $2)",
      [w.ctx.owner.userId, at("2026-08-01T00:00:00Z")],
    );
    await scanSecurityAlerts(db(), at("2026-12-23T20:00:00Z"));
    const [row] = await w.sql<{ n: number }>(
      "select count(*)::int as n from sign_in_events where created_at < '2026-09-01'",
    );
    expect(row!.n).toBe(0);
  });

  it("keeps only the network part of an address", () => {
    expect(networkOf("203.0.113.77")).toBe("203.0.113.0/24");
    expect(networkOf("2001:db8:abcd:12::1")).toBe("2001:db8:abcd::/48");
    expect(networkOf("garbage")).toBeNull();
  });
});
