import type { Database } from "@/lib/db";
import type { FeatureFlagKey } from "@/lib/db/schema/operations";
import {
  AccessDeniedError,
  assertCan,
  can,
  type AccessContext,
} from "@/modules/identity-access/policy";
import type { PermissionKey } from "@/modules/identity-access/permissions";
import {
  assertFeature,
  FeatureOffError,
} from "@/modules/operations/feature-flags";
import { shiftDay } from "@/modules/attendance/sessions";
import { findGroupsByName, normaliseGroupName } from "../groups";
import { nameScore, nearName } from "../resolve";
import { cleanForModel } from "./clean";
import { loadTeachingScope, type TeachingScope } from "./scope";
import { listStudents } from "@/modules/students/students";
import { listEnrollmentsForStudent } from "@/modules/students/enrollments";

/** What the model may say about a tool besides its name: short text only, never an id (`choice.ts`). */
export type ScreenArgs = {
  record?: string;
  group?: string;
  search?: string;
  from?: string;
  to?: string;
  month?: string;
};

export type ScreenEnv = {
  db: Database;
  context: AccessContext;
  today: string;
  args: ScreenArgs;
  /** The `[param]` values of the page the person is on. Checked by the same services as any other id. */
  here: Readonly<Record<string, string>>;
  /** The groups this person teaches, and their students. Loaded once a question. */
  scope: () => Promise<TeachingScope>;
};

/**
 * One screen as a read tool (Phase 91, ADR-0100). `run` calls the services the page calls, with the asker's own
 * context, and names the fields it passes on. The permission is the screen's own, checked by `runScreenTool`.
 */
export type ScreenTool = {
  /** What `args.record` names, for the model. */
  record?: string;
  uses?: readonly ("group" | "search" | "dates" | "month")[];
  /** The screen shows phone numbers or postal addresses to anyone who may open it. */
  contacts?: boolean;
  feature?: FeatureFlagKey;
  run: (env: ScreenEnv) => Promise<unknown>;
};

/** Ends a tool with one plain line: nothing matched, several matched, or not this person's to see. */
export class ScreenRefusal extends Error {
  constructor(readonly line: string) {
    super("refused");
    this.name = "ScreenRefusal";
  }
}

export const NOT_YOURS =
  "Not available: this person's own screens do not show it.";

/** A blank form shows no records. */
export const formOnly = (what: string): ScreenTool => ({
  run: async () => ({ note: `This screen is a blank form to ${what}.` }),
});

export type Named = { id: string; label: string };

const isHere = (said: string | undefined) =>
  !said || /^(this|current|here|this one|यह|ये|इस|इसका|इसकी)$/i.test(said);

/** A class is the same with or without its year in brackets, the word for class, spaces and dots. */
export const plainGroup = (label: string) =>
  normaliseGroupName(label.replace(/\([^)]*\)/g, ""));

/** The one record meant, among those the person can already list. Never guesses between several. */
export function matchNamed(
  items: readonly Named[],
  said: string | undefined,
  what: string,
): Named {
  if (items.length === 0)
    throw new ScreenRefusal(`There is no ${what} on this person's screens.`);
  let found: readonly Named[] = items;
  if (!isHere(said)) {
    const scored = items.map((i) => ({
      i,
      score:
        plainGroup(i.label) !== "" && plainGroup(i.label) === plainGroup(said!)
          ? 2
          : nameScore(said!, i.label),
    }));
    const best = Math.max(...scored.map((s) => s.score));
    found = best
      ? scored.filter((s) => s.score === best).map((s) => s.i)
      : items.filter((i) => nearName(said!, i.label));
    if (found.length === 0)
      throw new ScreenRefusal(
        `No ${what} of that name is on this person's screens.`,
      );
  }
  if (found.length === 1) return found[0]!;
  const labels = [...new Set(found.map((f) => f.label))].slice(0, 10);
  throw new ScreenRefusal(
    `Several match. Ask which ${what} is meant: ${labels.join("; ")}.`,
  );
}

/** The record of a detail screen: the one on the page, or the one named, from a list the person may open. */
export async function recordId(
  env: ScreenEnv,
  param: string,
  what: string,
  items: () => Promise<readonly Named[]>,
): Promise<string> {
  if (isHere(env.args.record) && env.here[param]) return env.here[param];
  return matchNamed(await items(), env.args.record, what).id;
}

/** Null from a service means missing or not this person's: the same answer for both. */
export function found<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new ScreenRefusal(NOT_YOURS);
  return value;
}

/** Part of a page that needs a further permission: left out without it. */
export async function ifCan<T>(
  env: ScreenEnv,
  permission: PermissionKey,
  load: () => Promise<T>,
): Promise<T | undefined> {
  return can(env.context, permission) ? load() : undefined;
}

// ------------------------------------------------------------------ own classes and students

export async function assertStudentInScope(
  env: ScreenEnv,
  studentId: string,
): Promise<void> {
  const scope = await env.scope();
  if (!scope.wide && !scope.students.some((s) => s.studentId === studentId))
    throw new ScreenRefusal(NOT_YOURS);
}

export async function groupInScope(
  env: ScreenEnv,
  groupKey: string,
): Promise<boolean> {
  const scope = await env.scope();
  return scope.wide || scope.groups.some((g) => g.key === groupKey);
}

export async function assertGroupInScope(
  env: ScreenEnv,
  groupKey: string,
): Promise<void> {
  if (!(await groupInScope(env, groupKey))) throw new ScreenRefusal(NOT_YOURS);
}

/** Student-level lists that carry no student id cannot be narrowed: only for people who review whole branches. */
export async function assertWide(env: ScreenEnv): Promise<void> {
  if (!(await env.scope()).wide)
    throw new ScreenRefusal(
      "Not available here: this list covers more than the person's own classes.",
    );
}

/** Rows of the person's own students only (everyone's for a reviewer; the service has limited the branch). */
export async function ownStudents<T extends { studentId: string }>(
  env: ScreenEnv,
  rows: readonly T[],
): Promise<T[]> {
  const scope = await env.scope();
  if (scope.wide) return [...rows];
  const mine = new Set(scope.students.map((s) => s.studentId));
  return rows.filter((r) => mine.has(r.studentId));
}

export async function studentId(env: ScreenEnv): Promise<string> {
  assertCan(env.context, "students.read");
  const id = await recordId(env, "studentId", "student", async () => {
    const scope = await env.scope();
    if (!scope.wide)
      return [
        ...new Map(
          scope.students.map((s) => [
            s.studentId,
            { id: s.studentId, label: s.fullName },
          ]),
        ).values(),
      ];
    if (!env.args.record) return [];
    const { items } = await listStudents(env.db, env.context, {
      search: env.args.record,
    });
    return items.map((s) => ({ id: s.id, label: s.fullName }));
  });
  await assertStudentInScope(env, id);
  return id;
}

export async function enrollmentId(env: ScreenEnv): Promise<string> {
  if (isHere(env.args.record) && env.here.enrollmentId) {
    const id = env.here.enrollmentId;
    const scope = await env.scope();
    if (!scope.wide && !scope.students.some((s) => s.enrollmentId === id))
      throw new ScreenRefusal(NOT_YOURS);
    return id;
  }
  const enrollments = await listEnrollmentsForStudent(
    env.db,
    env.context,
    await studentId(env),
  );
  const current = enrollments.find((e) => e.status === "active");
  return found(current ?? enrollments[0]).id;
}

/** A class or batch: the one named, the page's own, or the person's only one. */
export async function group(env: ScreenEnv): Promise<Named> {
  const scope = await env.scope();
  const mine = scope.groups.map((g) => ({ id: g.key, label: g.label }));
  const said = env.args.group ?? env.args.record;
  if (isHere(said)) {
    const here =
      env.here.groupKey ??
      (env.here.sectionId ? `section:${env.here.sectionId}` : undefined);
    if (here) {
      await assertGroupInScope(env, here);
      return mine.find((g) => g.id === here) ?? { id: here, label: "" };
    }
    return matchNamed(mine, undefined, "class or batch");
  }
  if (!scope.wide) return matchNamed(mine, said, "class or batch");
  const named = await findGroupsByName(env.db, env.context, said!, env.today);
  return matchNamed(
    named.map((g) => ({
      id:
        "sectionId" in g.group
          ? `section:${g.group.sectionId}`
          : `batch:${g.group.batchId}`,
      label: g.label,
    })),
    said,
    "class or batch",
  );
}

export const groupIds = (key: string) => {
  const [kind, id] = key.split(":") as ["section" | "batch", string];
  return kind === "section" ? { sectionId: id } : { batchId: id };
};

// ------------------------------------------------------------------ periods

const MAX_DAYS = 366;

/** The dates asked for, never past today; this month when none were given. */
export function dayRange(
  env: ScreenEnv,
  fallbackDays?: number,
): { from: string; to: string } {
  const { today, args } = env;
  let to = args.to && args.to < today ? args.to : today;
  let from =
    args.from ??
    (args.month
      ? `${args.month}-01`
      : fallbackDays
        ? shiftDay(today, -fallbackDays)
        : `${today.slice(0, 7)}-01`);
  if (args.month && !args.to) {
    const next = shiftDay(`${args.month}-28`, 4).slice(0, 7);
    const end = shiftDay(`${next}-01`, -1);
    to = end < today ? end : today;
  }
  if (from > to) from = to;
  if (from < shiftDay(to, -MAX_DAYS)) from = shiftDay(to, -MAX_DAYS);
  return { from, to };
}

export const monthOf = (env: ScreenEnv) =>
  env.args.month ?? (env.args.from ?? env.today).slice(0, 7);

// ------------------------------------------------------------------ running

export type ScreenResult = {
  key: string;
  ok: boolean;
  /** Cleaned, for the model. */
  data: unknown;
};

const isRefusal = (error: unknown) =>
  error instanceof AccessDeniedError ||
  (error instanceof Error && /(NotFound|Unavailable)Error$/.test(error.name));

/** Runs one screen's tool as the asker: the screen's permission first, then the tool's own checks. */
export async function runScreenTool(
  env: ScreenEnv,
  key: string,
  permission: PermissionKey,
  tool: ScreenTool,
): Promise<ScreenResult> {
  const refused = (line: string) => ({ key, ok: false, data: { note: line } });
  if (!can(env.context, permission)) return refused(NOT_YOURS);
  try {
    if (tool.feature)
      await assertFeature(env.db, env.context.tenantId, tool.feature);
    const data = found(await tool.run(env));
    return { key, ok: true, data: cleanForModel(data, tool.contacts) };
  } catch (error) {
    if (error instanceof ScreenRefusal)
      return refused(String(cleanForModel(error.line)));
    if (error instanceof FeatureOffError)
      return refused("This feature is switched off for the institute.");
    if (isRefusal(error)) return refused(NOT_YOURS);
    throw error;
  }
}

/** Teaching scope, loaded at most once. */
export function lazyScope(
  db: Database,
  context: AccessContext,
): () => Promise<TeachingScope> {
  let loaded: Promise<TeachingScope> | null = null;
  return () => (loaded ??= loadTeachingScope(db, context));
}
