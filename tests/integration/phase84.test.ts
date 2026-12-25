import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const live = vi.hoisted(() => ({ env: {} as Record<string, unknown> }));
vi.mock("@/lib/env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/env")>()),
  getEnv: () => live.env,
}));

import { parseEnv } from "@/lib/env";
import { addMonths } from "@/modules/maintenance";
import {
  getInstituteDetails,
  saveInstituteDetails,
  type DetailsInput,
} from "@/modules/super-admin/details";
import { providerToday, SuperInputError } from "@/modules/super-admin/input";
import { InstituteNotFoundError } from "@/modules/super-admin/institutes";
import {
  addSupportRequest,
  countOpenSupport,
  listSupport,
  saveSupportRequest,
} from "@/modules/super-admin/support";
import { addInstitutes, freshDatabase } from "./fresh-db";

/** Phase 84 (ADR-0095): institute details and support requests. Helpers were retired in Phase 85. */
let w: Awaited<ReturnType<typeof freshDatabase>>;
const actor = {
  id: "00000000-0000-4000-8000-000000000001",
  email: "me@provider.example",
  ip: null,
};
const today = providerToday();
const details = (over: Partial<DetailsInput> = {}): DetailsInput => ({
  kind: "customer",
  contactName: "Mr Contact",
  contactPhone: "98765 43210",
  address: "Main road",
  joinedOn: "2026-10-01",
  setupFee: "4,000",
  trainingDoneOn: "",
  notes: "",
  ...over,
});
const fails = (field?: string) =>
  field
    ? {
        name: "SuperInputError",
        fieldErrors: { [field]: expect.any(String) },
      }
    : { name: "SuperInputError" };

beforeAll(async () => {
  w = await freshDatabase("p84");
  live.env = parseEnv({ DATABASE_URL: w.url, APP_ENV: "test" });
  await addInstitutes(w.sql, ["sunrise", "other"]);
}, 120_000);
afterAll(() => w?.drop());

describe("institute details (84)", () => {
  it("saves and changes the provider's record of an institute that exists", async () => {
    await saveInstituteDetails(actor, "sunrise", details());
    expect(await getInstituteDetails("sunrise")).toMatchObject({
      kind: "customer",
      contactPhone: "919876543210",
      setupFeePaise: 400_000,
      setupPaidOn: null,
      notes: null,
    });
    await expect(
      saveInstituteDetails(actor, "nobody", details()),
    ).rejects.toBeInstanceOf(InstituteNotFoundError);
    expect(await getInstituteDetails("other")).toMatchObject({
      kind: "customer",
      setupFeePaise: null,
    });
  });

  it("keeps the rules of the one-time fee, in the form and in the database", async () => {
    for (const [bad, field] of [
      [{ setupFee: "2999" }, "setupFee"],
      [{ setupFee: "5000.01" }, "setupFee"],
      [{ kind: "demo" }, "setupFee"],
      [{ kind: "friend" as never }, "kind"],
      [{ contactPhone: "12" }, "contactPhone"],
      [{ joinedOn: "2026-02-30" }, "joinedOn"],
    ] as [Partial<DetailsInput>, string][])
      await expect(
        saveInstituteDetails(actor, "sunrise", details(bad)),
      ).rejects.toMatchObject(fails(field));
    for (const set of [
      "setup_fee_paise = 299999",
      "kind = 'own'",
      "setup_paid_on = '2026-10-01'",
    ])
      await expect(
        w.sql(`update provider_institutes set ${set} where slug = 'sunrise'`),
      ).rejects.toThrow(/provider_institutes_fee_valid/);
    await saveInstituteDetails(
      actor,
      "other",
      details({ kind: "demo", setupFee: "" }),
    );
  });
});

describe("support (84)", () => {
  it("support requests: what was asked and how long it took", async () => {
    const request = {
      technical: false,
      status: "open" as const,
      minutes: "30",
      km: "12",
    };
    await addSupportRequest(actor, "sunrise", {
      ...request,
      openedOn: today,
      problem: "Printer does not print receipts",
    });
    await addSupportRequest(actor, "sunrise", {
      ...request,
      openedOn: addMonths(today, -5),
      problem: "Old",
      status: "done",
    });
    expect(await countOpenSupport("sunrise")).toBe(1);
    const [open] = await listSupport();
    await saveSupportRequest(actor, open!.id, {
      ...request,
      status: "done",
      minutes: "90",
    });
    expect(await countOpenSupport("sunrise")).toBe(0);
    await expect(
      saveSupportRequest(actor, open!.id, { ...request, minutes: "1.5" }),
    ).rejects.toMatchObject(fails("minutes"));
    await expect(
      saveSupportRequest(actor, "x", request),
    ).rejects.toBeInstanceOf(SuperInputError);
    await expect(
      addSupportRequest(actor, "nobody", {
        ...request,
        openedOn: today,
        problem: "x",
      }),
    ).rejects.toBeInstanceOf(InstituteNotFoundError);
  });

  it("every change is in the provider's log, without phone numbers, notes or problems", async () => {
    const log = await w.sql<{ action: string; details: unknown }>(
      "select action, details from provider_audit_logs",
    );
    expect(new Set(log.map((l) => l.action))).toEqual(
      new Set(["details.save", "support.add", "support.save"]),
    );
    const text = JSON.stringify(log);
    for (const secret of ["9876543", "Mr Contact", "Printer"])
      expect(text).not.toContain(secret);
  });
});
