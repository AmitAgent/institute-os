import type { RoleAudience } from "@/lib/db/schema/assistant";
import { can, type AccessContext } from "@/modules/identity-access/policy";
import type { PermissionKey } from "@/modules/identity-access/permissions";
import { SCREENS } from "../screens";
import { formOnly, type ScreenTool } from "./env";
import { STUDENT_SCREENS } from "./student-screens";
import { LEARNING_TOOLS } from "./tools-learning";
import { OFFICE_TOOLS } from "./tools-office";
import { TEACHING_TOOLS } from "./tools-teaching";

/**
 * Every screen with its read tool (Phase 91, ADR-0100). The staff side is the screens registry itself: the key, the
 * path and the permission come from `screens.ts`, so a tool can never ask for less than its screen does.
 */
export type RoleScreen = {
  key: string;
  path: string;
  en: string;
  hi: string;
  permission: PermissionKey;
  tool: ScreenTool;
};

export const STAFF_TOOLS: Readonly<Record<string, ScreenTool>> = {
  ...TEACHING_TOOLS,
  ...LEARNING_TOOLS,
  ...OFFICE_TOOLS,
};

const STAFF: readonly RoleScreen[] = SCREENS.map((s) => ({
  key: s.key,
  path: s.path,
  en: s.en,
  hi: s.hi,
  permission: s.permission,
  // The unit test fails for a screen without a tool; until then it reads nothing.
  tool: STAFF_TOOLS[s.key] ?? formOnly("use"),
}));

const STUDENT: readonly RoleScreen[] = STUDENT_SCREENS.map((s) => ({
  ...s,
  permission: "portal.student.access",
}));

export const roleScreens = (audience: RoleAudience): readonly RoleScreen[] =>
  audience === "student" ? STUDENT : STAFF;

/** The screens this person may open: the only tools the model hears of. */
export const openScreens = (
  audience: RoleAudience,
  context: AccessContext,
): RoleScreen[] =>
  roleScreens(audience).filter((s) => can(context, s.permission));

const parts = (path: string) => path.split("/").filter(Boolean);

/** The page someone is on and its `[param]` values, or null. A literal segment beats a parameter. */
export function pageOf(
  audience: RoleAudience,
  pathname: string | null | undefined,
): { screen: RoleScreen; params: Record<string, string> } | null {
  if (!pathname || pathname.length > 300) return null;
  let said: string[];
  try {
    said = parts(pathname.split(/[?#]/)[0]!).map(decodeURIComponent);
  } catch {
    return null;
  }
  let best: ReturnType<typeof pageOf> = null;
  for (const screen of roleScreens(audience)) {
    const pattern = parts(screen.path);
    if (pattern.length !== said.length) continue;
    const params: Record<string, string> = {};
    const fits = pattern.every((p, i) => {
      if (!p.startsWith("[")) return p === said[i];
      params[p.slice(1, -1)] = said[i]!;
      return /^[\w:-]{1,100}$/.test(said[i]!);
    });
    if (
      fits &&
      (!best || Object.keys(params).length < Object.keys(best.params).length)
    )
      best = { screen, params };
  }
  return best;
}

/** Parameter names that mean different records on different screens. */
const AMBIGUOUS = ["requestId", "itemId"];

/** The page's ids that a tool may take as "this one". The tool's service still decides whether they may be read. */
export function hereFor(
  key: string,
  page: ReturnType<typeof pageOf>,
): Record<string, string> {
  if (!page) return {};
  if (page.screen.key === key) return page.params;
  return Object.fromEntries(
    Object.entries(page.params).filter(([k]) => !AMBIGUOUS.includes(k)),
  );
}

/** The link for an answer's source, or null when the screen needs a record the page does not name. */
export function sourceHref(
  screen: RoleScreen,
  here: Record<string, string>,
): string | null {
  const path = parts(screen.path).map((p) =>
    p.startsWith("[") ? here[p.slice(1, -1)] : p,
  );
  return path.every((p) => p !== undefined)
    ? `/${path.map((p) => encodeURIComponent(p!)).join("/")}`
    : null;
}
