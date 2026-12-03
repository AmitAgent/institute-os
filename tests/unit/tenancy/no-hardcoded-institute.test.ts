import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

// Phase 04 rule: no institute-specific value in application code (README §2.2 "Configuration over
// hardcoding"). Institute identity lives in the database; seeds and tests may name it.
const FORBIDDEN = /amit|hansi|aashirwad|आशीर्वाद/i;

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

test("no institute name or brand is hardcoded under src/", () => {
  const offenders = files("src").filter((f) =>
    FORBIDDEN.test(readFileSync(f, "utf8")),
  );
  expect(offenders).toEqual([]);
});
