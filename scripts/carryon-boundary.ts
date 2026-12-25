import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * The AI CarryON boundary (Phase 29, ADR-0036, README §21.2, §32.8). CarryON code may use the shared platform
 * (database client, its own tables, tenants and users, environment, audit, access checks) and its own integrations.
 * It may never import an ERP module or the combined `schema` object, which would hand it every ERP table.
 *
 * Run: npm run check:boundary  (CI runs it; tests/unit/carryon-boundary.test.ts runs it too).
 */
export const CARRYON_ROOTS = [
  "src/modules/ai-carryon",
  "src/integrations/ai-providers",
  "src/integrations/youtube",
] as const;

/**
 * Specifiers each root may import: exact, unless the entry ends in "/" (then anything below it). Relative imports must
 * stay inside the root.
 */
const SHARED = ["server-only", "zod", "node:crypto", "@/lib/env"];
export const ALLOWED: Record<(typeof CARRYON_ROOTS)[number], string[]> = {
  "src/modules/ai-carryon": [
    ...SHARED,
    "drizzle-orm",
    "drizzle-orm/",
    "@/lib/db",
    "@/lib/db/schema/carryon",
    "@/lib/db/schema/carryon-content",
    "@/lib/db/schema/carryon-publishing",
    "@/lib/db/schema/carryon-chat",
    "@/lib/db/schema/carryon-learning",
    "@/lib/db/schema/carryon-shorts",
    "@/lib/db/schema/carryon-autopilot",
    "@/modules/identity-access/access",
    "@/lib/db/schema/youtube",
    "@/lib/db/schema/tenancy",
    "@/lib/db/schema/identity",
    "@/modules/audit",
    // The institute's own AI key (ADR-0091): a platform module that reads only its own table.
    "@/modules/service-accounts/providers",
    "@/modules/identity-access/policy",
    "@/modules/identity-access/permissions",
    "@/integrations/ai-providers",
    "@/integrations/ai-providers/",
    "@/integrations/youtube",
    "@/integrations/youtube/",
    "@/integrations/storage",
  ],
  "src/integrations/ai-providers": [...SHARED],
  "src/integrations/youtube": [...SHARED],
};

export type Violation = { file: string; specifier: string; why: string };

const IMPORT_RE =
  /(?:^|[\s;])(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\sfrom\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)|require\(\s*["']([^"']+)["']\s*\)/g;

/** Every module specifier a source file names (static, re-export, dynamic import, require). */
export function importsOf(
  source: string,
): { specifier: string; clause: string }[] {
  const found: { specifier: string; clause: string }[] = [];
  for (const match of source.matchAll(IMPORT_RE)) {
    const specifier = match[1] ?? match[2] ?? match[3];
    if (specifier) found.push({ specifier, clause: match[0] });
  }
  return found;
}

function allowedSpecifier(allowed: string[], specifier: string): boolean {
  return allowed.some((a) =>
    a.endsWith("/") ? specifier.startsWith(a) : specifier === a,
  );
}

/** The boundary problems in these files. `path` is relative to the repository root, with forward slashes. */
export function findBoundaryViolations(
  files: { path: string; source: string }[],
): Violation[] {
  const violations: Violation[] = [];
  for (const { path, source } of files) {
    const root = CARRYON_ROOTS.find((r) => path.startsWith(`${r}/`));
    if (!root) continue;
    for (const { specifier, clause } of importsOf(source)) {
      if (specifier.startsWith(".")) {
        const target = join(path, "..", specifier).replace(/\\/g, "/");
        if (!target.startsWith(`${root}/`) && target !== root)
          violations.push({
            file: path,
            specifier,
            why: "relative import leaves the CarryON code",
          });
        continue;
      }
      // The ERP-wide schema object, from wherever it is re-exported.
      if (
        (specifier === "@/lib/db" || specifier === "@/lib/db/schema") &&
        /\bschema\b/.test(clause.replace(/["'][^"']*["']/g, ""))
      ) {
        violations.push({
          file: path,
          specifier,
          why: "imports the combined schema (every ERP table)",
        });
        continue;
      }
      if (!allowedSpecifier(ALLOWED[root], specifier))
        violations.push({
          file: path,
          specifier,
          why: "not on the CarryON allow list",
        });
    }
    if (/\bschema\.\w+/.test(source))
      violations.push({
        file: path,
        specifier: "schema.*",
        why: "reads a table through the combined schema",
      });
  }
  return violations;
}

function walk(dir: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  return entries.flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

/** Reads every .ts/.tsx file under the CarryON roots of the repository at `repoRoot`. */
export function carryonFiles(repoRoot = process.cwd()) {
  return CARRYON_ROOTS.flatMap((root) => walk(join(repoRoot, root)))
    .filter((f) => /\.(ts|tsx|mts|js|mjs)$/.test(f))
    .map((f) => ({
      path: relative(repoRoot, f).replace(/\\/g, "/"),
      source: readFileSync(f, "utf8"),
    }));
}

if (process.argv[1] && /carryon-boundary\.ts$/.test(process.argv[1])) {
  const violations = findBoundaryViolations(carryonFiles());
  if (violations.length > 0) {
    for (const v of violations)
      console.error(`${v.file}: "${v.specifier}" ${v.why}`);
    console.error(
      `\nCarryON boundary: ${violations.length} problem(s). See docs/decisions/0036-ai-carryon-boundary.md`,
    );
    process.exit(1);
  }
  console.log("CarryON boundary: fine.");
}
