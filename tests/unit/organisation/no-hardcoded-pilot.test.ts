import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

// Phase 07 acceptance criterion: "The pilot arrangement exists only as seed data." Application code must not
// know which branch offers which program, nor the placeholder names and codes the pilot is seeded with.
// Another institute must be able to use different branches and programs with no code change.
const FORBIDDEN =
  /branch[-_ ]?[ab]\b|\bDEV_ORGANISATION\b|scripts\/lib\/dev-tenant/i;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory()
      ? files(path)
      : /\.(ts|tsx|css|json)$/.test(name)
        ? [path]
        : [];
  });
}

test("no pilot branch or program arrangement is hardcoded under src/", () => {
  const offenders = files("src").filter((f) =>
    FORBIDDEN.test(readFileSync(f, "utf8")),
  );
  expect(offenders).toEqual([]);
});

test("the seed file is where the pilot arrangement lives", () => {
  const seed = readFileSync("scripts/lib/dev-tenant.ts", "utf8");
  expect(seed).toMatch(/DEV_ORGANISATION/);
  expect(seed).toMatch(/branch-a/);
  expect(seed).toMatch(/branch-b/);
});
