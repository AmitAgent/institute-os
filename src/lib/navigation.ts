import { messages } from "@/lib/messages";

export type Role = "public" | "admin" | "parent" | "student";

export type NavItem = { slug: string; label: string; href: string };

export const ROLES: Role[] = ["public", "admin", "parent", "student"];

export const ROLE_BASE: Record<Role, string> = {
  public: "/",
  admin: "/admin",
  parent: "/parent",
  student: "/student",
};

type Section = { slug: string; label: string };

const n = messages.nav;

// Sections per experience, taken from README sections 14 and 6-10.
// Each one has its own page (tests/unit/navigation.test.ts checks that it is there, and in git).
const SECTIONS: Record<Role, Section[]> = {
  public: [
    { slug: "about", label: messages.public.nav.about },
    { slug: "programs", label: messages.public.nav.programs },
    { slug: "branches", label: messages.public.nav.branches },
    { slug: "contact", label: messages.public.nav.contact },
    { slug: "announcements", label: messages.familyDesk.publicTitle },
    { slug: "admissions", label: n.admissions },
  ],
  admin: [
    { slug: "command-centre", label: n.commandCentre },
    { slug: "reports", label: n.reports },
    { slug: "assistant", label: n.assistant },
    { slug: "admissions", label: n.admissions },
    { slug: "branches", label: n.branches },
    { slug: "programs", label: n.programs },
    { slug: "academics", label: n.academics },
    { slug: "public-site", label: n.publicSite },
    { slug: "students", label: n.students },
    { slug: "guardians", label: n.guardians },
    { slug: "staff", label: n.staff },
    { slug: "leave", label: n.leave },
    { slug: "attendance", label: n.attendance },
    { slug: "exams", label: n.exams },
    { slug: "notices", label: n.notices },
    { slug: "homework", label: n.homework },
    { slug: "timetable", label: n.timetable },
    { slug: "lessons", label: n.lessons },
    { slug: "concepts", label: n.concepts },
    { slug: "activities", label: n.activities },
    { slug: "practice", label: n.practice },
    { slug: "insights", label: n.insights },
    { slug: "interventions", label: n.interventions },
    { slug: "impact", label: n.impact },
    { slug: "growth", label: n.growth },
    { slug: "support-paths", label: n.supportPaths },
    { slug: "parent-updates", label: n.parentUpdates },
    { slug: "early-warning", label: n.earlyWarning },
    { slug: "inventory", label: n.inventory },
    { slug: "repairs", label: n.repairs },
    { slug: "visitors", label: n.visitors },
    { slug: "pickups", label: n.pickups },
    { slug: "security-alerts", label: n.securityAlerts },
    { slug: "onboarding", label: n.onboarding },
    { slug: "costs", label: n.costs },
    { slug: "support", label: n.support },
    { slug: "fees", label: n.fees },
    { slug: "salary", label: n.salary },
    { slug: "tasks", label: n.tasks },
    { slug: "messages", label: n.messages },
    { slug: "requests", label: n.requests },
    { slug: "meetings", label: n.meetings },
    { slug: "approvals", label: n.approvals },
    { slug: "carryon", label: n.carryon },
    { slug: "maintenance", label: n.maintenance },
    { slug: "features", label: n.features },
  ],
  parent: [
    { slug: "attendance", label: n.attendance },
    { slug: "notices", label: n.notices },
    { slug: "fees", label: n.fees },
    { slug: "homework", label: n.homework },
    { slug: "results", label: n.results },
    { slug: "requests", label: n.requests },
    { slug: "meetings", label: n.meetings },
    { slug: "updates", label: n.parentUpdates },
  ],
  student: [
    { slug: "timetable", label: n.timetable },
    { slug: "homework", label: n.homework },
    { slug: "practice", label: n.practice },
    { slug: "results", label: n.results },
  ],
};

function hrefFor(role: Role, slug: string): string {
  const base = ROLE_BASE[role];
  if (slug === "") return base;
  return base === "/" ? `/${slug}` : `${base}/${slug}`;
}

export function sectionsForRole(role: Role): Section[] {
  return SECTIONS[role];
}

export function sectionLabel(role: Role, slug: string): string | undefined {
  return SECTIONS[role].find((s) => s.slug === slug)?.label;
}

export function navForRole(role: Role): NavItem[] {
  const home: NavItem = {
    slug: "",
    label: role === "admin" ? n.dashboard : n.home,
    href: hrefFor(role, ""),
  };
  return [
    home,
    ...SECTIONS[role].map((s) => ({
      slug: s.slug,
      label: s.label,
      href: hrefFor(role, s.slug),
    })),
  ];
}

export type NavGroup = { key: string; label: string; items: NavItem[] };

const g = messages.navGroups;

/**
 * The staff menu in groups (Phase 93): 45 entries in one row cannot be scanned. Only the arrangement; the entries, and
 * who sees them, come from the list a page is given.
 */
const ADMIN_GROUPS: [key: string, label: string, slugs: string[]][] = [
  ["overview", g.overview, ["", "command-centre", "reports", "assistant"]],
  [
    "people",
    g.people,
    ["students", "guardians", "admissions", "staff", "leave"],
  ],
  [
    "teaching",
    g.teaching,
    [
      "attendance",
      "timetable",
      "homework",
      "exams",
      "lessons",
      "concepts",
      "activities",
      "practice",
      "academics",
    ],
  ],
  [
    "progress",
    g.progress,
    [
      "insights",
      "early-warning",
      "interventions",
      "support-paths",
      "growth",
      "parent-updates",
      "impact",
    ],
  ],
  ["money", g.money, ["fees", "salary", "costs"]],
  [
    "communication",
    g.communication,
    ["notices", "messages", "requests", "meetings", "tasks", "approvals"],
  ],
  [
    "campus",
    g.campus,
    ["visitors", "pickups", "inventory", "repairs", "security-alerts"],
  ],
  [
    "setup",
    g.setup,
    [
      "branches",
      "programs",
      "public-site",
      "carryon",
      "features",
      "maintenance",
      "onboarding",
      "support",
    ],
  ],
];

/** The given entries in their groups, or null when the list is short enough to show as it is. */
export function groupNav(items: NavItem[]): NavGroup[] | null {
  if (items.length <= 10) return null;
  const left = new Map(items.map((item) => [item.slug, item]));
  const groups = ADMIN_GROUPS.map(([key, label, slugs]) => ({
    key,
    label,
    items: slugs.flatMap((slug) => {
      const item = left.get(slug);
      left.delete(slug);
      return item ? [item] : [];
    }),
  }));
  // An entry added later without a group is still shown.
  groups.push({ key: "more", label: g.more, items: [...left.values()] });
  return groups.filter((group) => group.items.length > 0);
}

/** The kind of work a staff member does, for the four entries at the bottom of a phone's screen. */
export type Work = "office" | "teacher";

const QUICK: Record<Work, string[]> = {
  office: ["", "attendance", "students", "fees", "timetable", "homework"],
  teacher: ["attendance", "homework", "exams", "timetable"],
};

/** Those four entries: the most used ones for this work, and only ones this person has. */
export function quickNav(items: NavItem[], work: Work = "office"): NavItem[] {
  const first = QUICK[work].flatMap((slug) =>
    items.filter((i) => i.slug === slug),
  );
  return [...first, ...items.filter((i) => !first.includes(i))]
    .slice(0, 4)
    .map((item) =>
      // For a teacher, the examinations page is where marks are entered.
      work === "teacher" && item.slug === "exams"
        ? { ...item, label: messages.shell.marks }
        : item,
    );
}

export function isActive(item: NavItem, pathname: string): boolean {
  return (
    pathname === item.href ||
    (item.slug !== "" && pathname.startsWith(`${item.href}/`))
  );
}
