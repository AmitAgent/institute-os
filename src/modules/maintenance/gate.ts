import type { PermissionKey } from "@/modules/identity-access/permissions";
import type { AccessContext } from "@/modules/identity-access/policy";
import type { MaintenanceState } from "./index";

/**
 * Phase 57.1 (ADR-0062, amended): once the maintenance recharge has ended and the 7 days of grace are over, the admin site is
 * blocked until the next recharge. These stay open for whoever has them: the parent and student portals (families are
 * not punished for the institute's bill) and the owner's maintenance page (so they can see how to recharge). Data is
 * never touched.
 */
export const OPEN_WHEN_BLOCKED: ReadonlySet<PermissionKey> =
  new Set<PermissionKey>([
    "portal.parent.access",
    "portal.student.access",
    "maintenance.view",
  ]);

/**
 * Phase 113 (ADR-0062, amendment 3): a block never stops teaching. The daily work of a teacher, which stays open while
 * the institute is blocked, for people who teach (`teachesWhileBlocked`).
 *
 * A new teaching feature belongs in this list. A test fails when the Teacher role gets a permission that is not here, so
 * it stays open unless someone decides otherwise.
 */
export const TEACHING_PERMISSIONS: ReadonlySet<PermissionKey> =
  new Set<PermissionKey>([
    // The staff site itself, with one's own tasks and profile.
    "portal.admin.access",
    // Their classes and their students' pages.
    "academics.read",
    "students.read",
    "students.learning_history",
    // Attendance, with the absence message to the parents.
    "attendance.read",
    "attendance.manage",
    "attendance.notify",
    // Exams and marks.
    "exams.read",
    "exams.enter",
    "exams.manage",
    // Homework, lessons and the timetable.
    "homework.read",
    "homework.manage",
    "timetable.read",
    "syllabus.progress",
    "lessons.record",
    // Concepts, activities and practice.
    "concepts.read",
    "concepts.edit",
    "references.manage",
    "resources.share",
    "activities.manage",
    "practice.enter",
    // How each student is doing, and what the teacher does about it.
    "insights.read",
    "insights.record",
    "interventions.manage",
    "growth.record",
    "early_warning.review",
    "parent_updates.write",
    "ptm.attend",
    "impact.respond",
    // Their own leave, handing a child over at the gate, and asking for a repair or for help.
    "leave.request",
    "pickups.release",
    "repairs.report",
    "support.request",
  ]);

/** Whoever has one of these teaches a class. Reading, checking or approving others' work is not teaching. */
const TEACHES: readonly PermissionKey[] = [
  "attendance.manage",
  "exams.enter",
  "homework.manage",
  "lessons.record",
];

/** Does this person teach? The owner has every permission and sees the recharge page only. */
export const teachesWhileBlocked = (
  held: ReadonlySet<PermissionKey>,
): boolean =>
  !held.has("maintenance.view") && TEACHES.some((key) => held.has(key));

const staysOpen = (key: PermissionKey) =>
  TEACHING_PERMISSIONS.has(key) || OPEN_WHEN_BLOCKED.has(key);

/**
 * What a teacher may do while the institute is blocked: the same person and branches with only the teaching part of
 * their permissions, so that menus, pages and services all agree. Everyone else is unchanged: `maintenanceBlocks`
 * refuses them.
 */
export function contextWhenBlocked(context: AccessContext): AccessContext {
  if (!teachesWhileBlocked(context.permissions)) return context;
  const { resourceGrants, ...rest } = context;
  const grants = (resourceGrants ?? []).filter((g) => staysOpen(g.permission));
  return {
    ...rest,
    permissions: new Set([...context.permissions].filter(staysOpen)),
    ...(grants.length > 0 ? { resourceGrants: grants } : {}),
  };
}

export const MAINTENANCE_PATH = "/admin/maintenance";

/** Pure: does the recharge state refuse a request that needs `permission`, from someone who has `held`? */
export const maintenanceBlocks = (
  state: MaintenanceState | null | undefined,
  permission: PermissionKey,
  held: ReadonlySet<PermissionKey>,
): boolean =>
  state === "blocked" &&
  !OPEN_WHEN_BLOCKED.has(permission) &&
  !(teachesWhileBlocked(held) && TEACHING_PERMISSIONS.has(permission));
