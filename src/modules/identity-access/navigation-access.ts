import {
  navForRole,
  ROLE_BASE,
  type NavItem,
  type Role,
  type Work,
} from "@/lib/navigation";
import {
  ADMIN_SECTION_ALSO,
  ADMIN_SECTION_PERMISSIONS,
  type PermissionKey,
} from "./permissions";
import { can, type AccessContext } from "./policy";

/** Navigation shows only what the person may open. Hiding a link is a courtesy: the page checks again. */
export function visibleNav(role: Role, context: AccessContext): NavItem[] {
  return navForRole(role).filter((item) => {
    if (role !== "admin" || item.slug === "") return true;
    const needed: PermissionKey | undefined =
      ADMIN_SECTION_PERMISSIONS[item.slug];
    if (!needed) return false;
    return (
      can(context, needed) ||
      (ADMIN_SECTION_ALSO[item.slug] ?? []).some((key) => can(context, key))
    );
  });
}

/** Someone who enters marks and has no office work (fees, reviewing attendance) is a teacher. For the layout only. */
export function workOf(context: AccessContext): Work {
  return can(context, "exams.enter") &&
    !can(context, "fees.read") &&
    !can(context, "attendance.review")
    ? "teacher"
    : "office";
}

const PORTAL_PERMISSIONS: Record<
  "admin" | "parent" | "student",
  PermissionKey
> = {
  admin: "portal.admin.access",
  parent: "portal.parent.access",
  student: "portal.student.access",
};

/** The other portals this person may open, for the portal switcher. */
export function otherPortals(
  current: Role,
  context: AccessContext,
): { role: Role; href: string }[] {
  return (
    Object.keys(PORTAL_PERMISSIONS) as (keyof typeof PORTAL_PERMISSIONS)[]
  )
    .filter(
      (role) => role !== current && can(context, PORTAL_PERMISSIONS[role]),
    )
    .map((role) => ({ role, href: ROLE_BASE[role] }));
}
