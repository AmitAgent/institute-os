import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PERMISSION_KEYS,
  type PermissionKey,
} from "@/modules/identity-access/permissions";
import type { AccessContext } from "@/modules/identity-access/policy";
import { ROLE_TEMPLATES } from "@/modules/identity-access/role-templates";
import type { MaintenanceState } from "@/modules/maintenance";

/**
 * Phase 113 (ADR-0062, amendment 3): a maintenance block never stops teaching. Through the real `requirePermission` and
 * `requireApiPermission`, which every page, action and route calls; only the database reads around them are replaced.
 */
const now = vi.hoisted(() => ({
  held: new Set<string>(),
  grants: undefined as unknown,
  state: "blocked" as string,
}));
vi.mock("server-only", () => ({}));
// One request per call: nothing may be remembered between the cases.
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  cache: (run: unknown) => run,
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  notFound: () => {
    throw new Error("not found");
  },
}));
vi.mock("@/lib/db", async (original) => ({
  ...(await original<typeof import("@/lib/db")>()),
  getDb: () => ({}),
}));
vi.mock("@/modules/identity-access/session", () => ({
  getCurrentSession: async () => ({
    user: { id: "u", name: "Person", email: "person@example.test" },
  }),
}));
vi.mock("@/modules/tenancy/current", () => ({
  getCurrentTenantResult: async () => ({ ok: true, config: { id: "t" } }),
}));
vi.mock("@/modules/identity-access/two-factor", () => ({
  SECURITY_PATH: "/security",
  twoFactorMissing: async () => false,
}));
vi.mock("@/modules/identity-access/access", () => ({
  resolveAccess: async () => ({
    ok: true,
    context: {
      userId: "u",
      tenantId: "t",
      membershipId: "m",
      permissions: now.held,
      branchScope: { kind: "all" },
      ...(now.grants ? { resourceGrants: now.grants } : {}),
    },
  }),
}));
vi.mock("@/modules/maintenance", async (original) => ({
  ...(await original<typeof import("@/modules/maintenance")>()),
  getMaintenanceStatus: async () => ({
    state: now.state,
    validUntil: "2027-01-18",
    graceUntil: "2027-01-25",
    daysLeft: null,
  }),
}));

import { MaintenanceBanner } from "@/components/maintenance/maintenance-banner";
import {
  refuseWhileBlocked,
  requireApiPermission,
  requireMember,
  requirePermission,
} from "@/modules/identity-access/context";
import { visibleNav } from "@/modules/identity-access/navigation-access";
import {
  COVER_PERMISSIONS,
  coversWhileBlocked,
  OPEN_WHEN_BLOCKED,
  teachesWhileBlocked,
  TEACHING_PERMISSIONS,
} from "@/modules/maintenance/gate";

afterEach(cleanup);
const role = (...keys: string[]) =>
  new Set(
    keys.flatMap(
      (key) => ROLE_TEMPLATES.find((r) => r.key === key)!.permissions,
    ),
  );
/** What the current person may open right now, one real check per permission. */
async function open(): Promise<PermissionKey[]> {
  const list: PermissionKey[] = [];
  for (const key of PERMISSION_KEYS)
    if (
      await requirePermission(key).then(
        () => true,
        () => false,
      )
    )
      list.push(key);
  return list.sort();
}
const sorted = (keys: Iterable<PermissionKey>) => [...keys].sort();
beforeEach(() => {
  now.state = "blocked";
  now.grants = undefined;
});

/** What the owner asked to stay closed, whoever asks. */
const CLOSED = PERMISSION_KEYS.filter((key) =>
  /^(fees|expenses|reports|features|staff|roles|admissions|enrollments|messages|public_site|assistant|carryon|branches|programs|guardians|approvals|audit|security|maintenance)\./.test(
    key,
  ),
).concat([
  "students.manage",
  "academics.manage",
  "tasks.manage",
  // The owner's decision: these wait for the recharge, also for a principal or coordinator.
  "exams.approve",
  "exams.publish",
  "timetable.manage",
]);
const COVER: PermissionKey[] = [
  "leave.decide",
  "leave.request",
  "staff_attendance.mark",
];

describe("while blocked", () => {
  it("a teacher keeps every permission they have", async () => {
    now.held = role("teacher");
    expect(await open()).toEqual(sorted(role("teacher")));
  });

  it("a new teaching feature stays open: whatever the Teacher role gets is in the list", () => {
    for (const key of role("teacher"))
      expect(
        TEACHING_PERMISSIONS.has(key),
        `${key}: add it to TEACHING_PERMISSIONS in src/modules/maintenance/gate.ts, or write down in ADR-0062 why a block closes it`,
      ).toBe(true);
  });

  it("no office work is in the list", () => {
    for (const list of [TEACHING_PERMISSIONS, COVER_PERMISSIONS])
      expect(CLOSED.filter((key) => list.has(key))).toEqual([]);
    expect(sorted(COVER_PERMISSIONS)).toEqual(COVER);
  });

  it.each(["owner", "accountant", "admission_assistant"])(
    "%s: only the recharge page",
    async (key) => {
      now.held = role(key);
      const held = now.held as Set<PermissionKey>;
      expect(teachesWhileBlocked(held)).toBe(false);
      expect(coversWhileBlocked(held)).toBe(false);
      // The owner role has every key, the portals too, and those stay open as before.
      expect(await open()).toEqual(
        key === "owner" ? sorted(OPEN_WHEN_BLOCKED) : [],
      );
      await expect(requirePermission("portal.admin.access")).rejects.toThrow(
        "redirect /admin/maintenance",
      );
      const api = await requireApiPermission("students.read");
      expect((api as Response).status).toBe(403);
      expect(await (api as Response).json()).toEqual({
        error: "recharge_required",
      });
    },
  );

  it("principal: leave, substitutes and staff attendance only", async () => {
    now.held = role("principal");
    expect(await open()).toEqual(COVER);
    for (const key of [
      "portal.admin.access",
      "fees.read",
      "reports.view",
      "exams.approve",
      "exams.publish",
      "timetable.manage",
      "students.read",
    ] as const)
      await expect(requirePermission(key), key).rejects.toThrow(
        "redirect /admin/maintenance",
      );
    const api = await requireApiPermission("fees.read");
    expect((api as Response).status).toBe(403);
    // The services behind those pages see the same: nothing but cover.
    const { permissions } = await requirePermission("leave.decide");
    expect(sorted(permissions)).toEqual(
      sorted([...COVER, "portal.admin.access"]),
    );
    // Setting up leave types and the assistant are behind open permissions, and still wait.
    await expect(refuseWhileBlocked()).rejects.toThrow(
      "redirect /admin/maintenance",
    );
    now.state = "grace";
    await expect(refuseWhileBlocked()).resolves.toBeUndefined();
  });

  it.each([
    ["branch_coordinator"],
    ["principal", "teacher"],
    ["accountant", "teacher"],
    ["admission_assistant", "teacher"],
  ])(
    "%s %s: only the teaching part, and cover if they have it",
    async (...keys) => {
      now.held = role(...keys.filter(Boolean));
      const held = now.held as Set<PermissionKey>;
      const kept = await open();
      expect(kept).toEqual(
        sorted(
          [...held].filter(
            (key) =>
              TEACHING_PERMISSIONS.has(key) ||
              (held.has("leave.decide") && COVER.includes(key)),
          ),
        ),
      );
      expect(kept).toContain("attendance.manage");
      expect(kept.includes("leave.decide")).toBe(held.has("leave.decide"));
      expect(kept.filter((key) => CLOSED.includes(key))).toEqual([]);
      // The recharge page belongs to the owner, blocked or not.
      for (const key of CLOSED.filter((k) => k !== "maintenance.view"))
        await expect(requirePermission(key), key).rejects.toThrow(
          "redirect /admin/maintenance",
        );
      // The services and the menu see the same, not only the door.
      const { permissions } = await requirePermission("attendance.manage");
      expect(sorted(permissions)).toEqual(kept);
      const menu = visibleNav("admin", await requireMember()).map(
        (i) => i.slug,
      );
      expect(menu).toEqual(
        expect.arrayContaining([
          "attendance",
          "exams",
          "timetable",
          "students",
        ]),
      );
      for (const slug of ["fees", "reports", "staff", "admissions", "messages"])
        expect(menu).not.toContain(slug);
    },
  );

  it("an owner who also has the Teacher role still sees the recharge page only", async () => {
    now.held = role("owner", "teacher");
    expect(await open()).toEqual(sorted(OPEN_WHEN_BLOCKED));
  });

  it("a teacher who is also a parent keeps both; a temporary grant of office work does not help", async () => {
    now.held = role("teacher", "parent");
    now.grants = [
      { permission: "fees.propose", resourceType: "x", resourceId: "1" },
      { permission: "exams.enter", resourceType: "x", resourceId: "2" },
    ];
    expect(await open()).toEqual(sorted(role("teacher", "parent")));
    const context: AccessContext = await requireMember();
    expect(context.resourceGrants?.map((g) => g.permission)).toEqual([
      "exams.enter",
    ]);
  });

  it.each(["parent", "student"])("%s: no change", async (key) => {
    now.held = role(key);
    expect(await open()).toEqual(sorted(role(key)));
  });
});

it.each(ROLE_TEMPLATES.map((r) => r.key))(
  "%s: nothing is taken away before the block",
  async (key) => {
    now.held = role(key);
    for (const state of ["not_started", "active", "ending_soon", "grace"]) {
      now.state = state;
      expect(await open(), state).toEqual(sorted(role(key)));
    }
  },
);

it.each([
  [false, "Institute OS recharge is pending. Your classes are not affected."],
  [
    true,
    "Institute OS recharge is pending. You can still decide leave, assign substitutes and mark staff attendance.",
  ],
])(
  "a calm note in both languages, with no amount and no link to pay (cover only: %s)",
  (coverOnly, text) => {
    const status = {
      state: "blocked" as MaintenanceState,
      validUntil: "2027-01-18",
      graceUntil: "2027-01-25",
      daysLeft: null,
    };
    const { container } = render(
      <MaintenanceBanner
        status={status as never}
        isOwner={false}
        coverOnly={coverOnly}
      />,
    );
    expect(screen.getByText(text)).toBeTruthy();
    expect(container.querySelector('[lang="hi"]')?.textContent).toMatch(
      coverOnly ? /substitute लगाना/ : /classes पर कोई असर नहीं/,
    );
    expect(container.textContent).not.toMatch(/₹|\d/);
    expect(screen.queryByRole("link")).toBeNull();
  },
);
