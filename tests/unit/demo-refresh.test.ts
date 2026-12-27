// @vitest-environment node
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDemoUrl } from "../../scripts/demo/only-demo";

/** Phase 101: `scripts/demo/live.sh start` refreshes the demo's copy. Runs the real script on temporary folders. */
describe("assertDemoUrl", () => {
  const ok = "postgresql://institute:x@127.0.0.1:5432/institute_os_demo";
  it("accepts the demo database on this computer", () => {
    expect(assertDemoUrl(ok)).toBe(ok);
  });
  it.each([
    undefined,
    "",
    "institute_os_demo",
    "postgresql://institute:x@127.0.0.1:5432/institute_os",
    "postgresql://institute:x@127.0.0.1:5432/institute_os_demo_snap",
    "postgresql://institute:x@127.0.0.1:5432/INSTITUTE_OS_DEMO",
    "postgresql://institute:x@127.0.0.1:5432/",
    "postgresql://institute:x@db.example.com:5432/institute_os_demo",
    "postgresql://institute:x@127.0.0.1:5432/institute_os_demo?host=db.example.com",
    "postgresql://institute:x@127.0.0.1:5432/institute_os_demo?dbname=institute_os",
    "mysql://institute:x@127.0.0.1:5432/institute_os_demo",
  ])("refuses %j", (url) => {
    expect(() => assertDemoUrl(url)).toThrow(/Refused/);
  });
});

// Starts real programs (git, rsync), so it needs more than the usual five seconds on a busy computer.
describe("refresh.sh", { timeout: 60_000 }, () => {
  let root: string, src: string, home: string, app: string, bin: string;
  const write = (path: string, text: string) => {
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, text);
  };
  const git = (...args: string[]) =>
    spawnSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@example.test", ...args],
      { cwd: src },
    );
  const commit = () => {
    git("add", "-A");
    git("commit", "-qm", "x");
  };
  /** Runs the script and answers the tools it started, in order. */
  const refresh = (extra: Record<string, string> = {}) => {
    const log = join(root, "log");
    rmSync(log, { force: true });
    const r = spawnSync("sh", [join(src, "scripts/demo/refresh.sh")], {
      env: {
        ...process.env,
        HOME: home,
        PATH: `${bin}:${process.env.PATH}`,
        ...extra,
      },
      encoding: "utf8",
    });
    return {
      status: r.status,
      out: r.stdout + r.stderr,
      ran: existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [],
    };
  };
  const tool = (name: string, body: string) => {
    write(join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  const BUILD = "npx tsx scripts/demo/with-demo-env.ts next build";
  const MIGRATE =
    "npx tsx scripts/demo/with-demo-env.ts tsx scripts/demo/migrate-demo.ts";

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "demo-refresh-")));
    src = join(root, "src");
    home = join(root, "home");
    bin = join(root, "bin");
    app = join(home, "institute-os-demo-app");
    mkdirSync(home, { recursive: true });
    mkdirSync(join(src, "scripts/demo"), { recursive: true });
    cpSync("scripts/demo/refresh.sh", join(src, "scripts/demo/refresh.sh"));
    write(join(src, ".nvmrc"), "22\n");
    write(
      join(src, ".gitignore"),
      "node_modules/\n.next\n.env.*\n!.env.example\n",
    );
    write(join(src, "package-lock.json"), "{}");
    write(join(src, "page.ts"), "one");
    write(join(src, ".env.example"), "KEY=");
    write(join(src, ".env.local"), "KEY=real");
    git("init", "-q");
    commit();
    tool("lsof", "exit 1"); // Nothing listens on the demo's port.
    tool("npm", `echo "npm $*" >> "${root}/log"; mkdir -p node_modules`);
    tool(
      "npx",
      `echo "npx $*" >> "${root}/log"; env > "${root}/env"; case "$*" in *"next build") [ ! -f "${root}/broken" ] || exit 1; mkdir -p .next; echo id > .next/BUILD_ID;; esac`,
    );
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("copies the project without git, secrets or build output, then installs, builds and migrates", () => {
    write(join(src, "node_modules/x/index.js"), "x");
    const r = refresh({ XAI_API_KEY: "real", DATABASE_URL: "postgres://real" });
    expect(r.out).toContain("The demo is up to date");
    expect(r.status).toBe(0);
    expect(r.ran).toEqual(["npm ci --no-audit --no-fund", BUILD, MIGRATE]);
    expect(readdirSync(app).sort()).toEqual([
      ".env.example",
      ".gitignore",
      ".next",
      ".nvmrc",
      "node_modules",
      "package-lock.json",
      "page.ts",
      "scripts",
    ]);
    expect(existsSync(join(app, "node_modules/x"))).toBe(false);
    // Nothing from the terminal reaches the build or the migration.
    expect(readFileSync(join(root, "env"), "utf8")).not.toMatch(
      /XAI_API_KEY|DATABASE_URL/,
    );
  });

  it("does only what changed", () => {
    refresh();
    expect(refresh().ran).toEqual([MIGRATE]);

    // Same length and same time as before: only the words differ.
    const { atime, mtime } = statSync(join(app, "page.ts"));
    write(join(src, "page.ts"), "two");
    utimesSync(join(src, "page.ts"), atime, mtime);
    rmSync(join(src, ".env.example"));
    commit();
    expect(refresh().ran).toEqual([BUILD, MIGRATE]);
    expect(readFileSync(join(app, "page.ts"), "utf8")).toBe("two");
    expect(existsSync(join(app, ".env.example"))).toBe(false);

    // Work that is not committed yet counts too.
    write(join(src, "new.ts"), "a");
    expect(refresh().ran).toEqual([BUILD, MIGRATE]);
    write(join(src, "new.ts"), "b");
    expect(refresh().ran).toEqual([BUILD, MIGRATE]);
    expect(refresh().ran).toEqual([MIGRATE]);

    write(join(src, "package-lock.json"), '{"a":1}');
    commit();
    expect(refresh().ran).toEqual([
      "npm ci --no-audit --no-fund",
      BUILD,
      MIGRATE,
    ]);
  });

  it("a failed build stops before the migration and is tried again", () => {
    write(join(root, "broken"), "");
    const r = refresh();
    expect(r.status).not.toBe(0);
    expect(r.ran).not.toContain(MIGRATE);
    rmSync(join(root, "broken"));
    expect(refresh().ran).toEqual([BUILD, MIGRATE]);
  });

  it("refuses a folder that is not the demo's copy, and removes nothing there", () => {
    write(join(app, "my-work.txt"), "keep");
    expect(refresh()).toMatchObject({ status: 1, ran: [] });
    write(join(app, ".nvmrc"), "22\n");
    write(join(app, ".git/HEAD"), "ref");
    expect(refresh()).toMatchObject({ status: 1, ran: [] });
    expect(readFileSync(join(app, "my-work.txt"), "utf8")).toBe("keep");
  });

  it("refuses when real settings lie in the copy, when the demo runs, and from the copy itself", () => {
    refresh();
    write(join(app, ".env.local"), "KEY=real");
    expect(refresh()).toMatchObject({ status: 1, ran: [] });
    rmSync(join(app, ".env.local"));
    tool("lsof", "echo 123");
    expect(refresh()).toMatchObject({ status: 1, ran: [] });
    tool("lsof", "exit 1");
    const fromCopy = spawnSync("sh", [join(app, "scripts/demo/refresh.sh")], {
      env: { ...process.env, HOME: home },
      encoding: "utf8",
    });
    expect(fromCopy.status).toBe(1);
    expect(fromCopy.stdout).toContain("not from the demo's copy");
  });

  it("live.sh start refreshes before anything is public, and keeps the tunnel settings", () => {
    const live = readFileSync("scripts/demo/live.sh", "utf8");
    expect(live.indexOf("scripts/demo/refresh.sh")).toBeGreaterThan(0);
    expect(live.indexOf("scripts/demo/refresh.sh")).toBeLessThan(
      live.indexOf("nohup node"),
    );
    expect(live).toContain("--protocol http2");
    expect(live).toContain("grep -aoE");
  });
});
