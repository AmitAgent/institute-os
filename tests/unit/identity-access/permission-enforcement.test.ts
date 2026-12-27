import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Enumeration guard (Phase 06 test plan): every route handler and server action must ask for access through
 * the helpers, so a new endpoint that forgets fails here instead of shipping open.
 */
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}
const posix = (p: string) => p.split("\\").join("/");

/** Handlers that are deliberately outside this rule, and why. */
const ROUTE_ALLOW_LIST: Record<string, string> = {
  "src/app/api/auth/[...all]/route.ts":
    "Better Auth endpoints: sign-in, sign-out and password reset. They are public by design and rate limited.",
  "src/app/api/super/auth/[...all]/route.ts":
    "The provider's own sign-in (Phase 80, ADR-0092). Public by design and rate limited, but 404 on every host except SUPER_ADMIN_HOST.",
  "src/app/branding/logo/[file]/route.ts":
    "The institute's logo (Phase 81, ADR-0093). Public like the website it is on; only the logo of the institute whose host was asked, found by its hash.",
  "src/app/branding/photos/[file]/route.ts":
    "A website photo (Phase 82, ADR-0094). Public like the website it is on; only the photos of the institute whose host was asked, found by their hash.",
  "src/app/super/institutes/[slug]/photos/[file]/route.ts":
    "The provider's preview of a website photo (Phase 82). Starts with requireProvider: right host, provider session, two-step sign-in.",
  "src/app/branding/sign-in/[file]/route.ts":
    "The sign-in page's photo (Phase 93, ADR-0102). Public like the sign-in page; only the photo of the institute whose host was asked, found by its hash.",
  "src/app/branding/app-icon/[key]/[file]/route.ts":
    "The app icons (Phase 102, ADR-0103). Public like the logo they are drawn from; only the institute whose host was asked, and only under the current key.",
  "src/app/app.webmanifest/route.ts":
    "The web app manifest (Phase 102, ADR-0103). Public: name, colour and icons that the website already shows; 404 off an institute's host.",
  "src/app/sw.js/route.ts":
    "The service worker (Phase 102, ADR-0103). Public program text, the same for every institute; 404 off an institute's host.",
  "src/app/super/institutes/[slug]/sign-in-photo/route.ts":
    "The provider's preview of the sign-in photo (Phase 93). Starts with requireProvider, like the logo preview.",
  "src/app/super/institutes/[slug]/logo/route.ts":
    "The provider's logo preview (Phase 81). Starts with requireProvider: right host, provider session, two-step sign-in.",
  "src/app/api/cron/jobs/route.ts":
    "The host's cron runs background jobs (ADR-0032). No session: it proves itself with CRON_SECRET (constant-time bearer check) and answers only counts; 404 when no secret is set.",
  "src/app/api/webhooks/whatsapp/route.ts":
    "WhatsApp provider status updates (ADR-0032). No session: every POST must carry a valid X-Hub-Signature-256 HMAC of the raw body (constant time, checked before parsing); GET echoes the challenge only for the verify token. 404 when not configured.",
  "src/app/api/webhooks/payments/route.ts":
    "Payment gateway webhooks (Phase 49, ADR-0057). No session: every POST must carry a valid HMAC of the raw body (X-Razorpay-Signature, constant time, checked before parsing); each event applies once. 404 when no gateway is configured.",
  "src/app/api/webhooks/maintenance-payments/route.ts":
    "The provider's gateway webhook for online recharge payments (ADR-0084). No session: every POST must carry a valid HMAC of the raw body (X-Razorpay-Signature, constant time, checked before parsing); a paid order makes its recharge once. 404 when not configured.",
  "src/app/api/health/route.ts":
    "Uptime check (Phase 58, ADR-0063). Anonymous callers get only {status: ok} and nothing is read; the detailed check (database, heartbeats, queue counts) needs the CRON_SECRET bearer, checked in constant time.",
  "src/app/api/tls/allowed/route.ts":
    "Caddy asks whether a domain may have a certificate (ADR-0099). No session: only a direct call on the server is answered (anything through the proxy gets 404), and the answer is a bare status.",
  "src/app/api/cron/carryon/route.ts":
    "The host's cron runs CarryON background work (ADR-0039, ADR-0042). Same rule as the jobs cron: CRON_SECRET bearer check in constant time, counts only, 404 without a secret.",
  "src/app/api/worker/claim/route.ts":
    "The Shorts render worker takes a job (ADR-0044). No session: WORKER_TOKEN bearer check in constant time; the job, its lease and two short-lived storage links are chosen by the app; 404 without a token.",
  "src/app/api/worker/jobs/[jobId]/complete/route.ts":
    "The render worker reports a finished clip (ADR-0044). WORKER_TOKEN bearer and the per-claim lease (hashed, constant-time) must both match; the app re-checks the stored file before accepting it.",
  "src/app/api/worker/jobs/[jobId]/fail/route.ts":
    "The render worker reports a failure (ADR-0044). WORKER_TOKEN bearer and the per-claim lease must both match.",
  "src/app/api/storage/mock-upload/route.ts":
    "Development storage's signed upload link (ADR-0044). Like a presigned bucket URL, the HMAC-signed, expiring link is the credential, issued only after a permission check; 404 unless storage is the in-memory mock.",
  "src/app/api/storage/mock/route.ts":
    "Development storage mock (ADR-0030). Like a real presigned bucket URL, access is proven by the HMAC-signed, five-minute link that only permission-checked services issue. Answers 404 when real storage is configured.",
};

/**
 * Server actions that are deliberately open to anyone, and why. Each one must instead prove the rules in the
 * "public server actions" tests below: the institute comes from the request host, nothing private is imported,
 * and the abuse controls live in the service it calls.
 */
const PUBLIC_ACTION_ALLOW_LIST: Record<string, string> = {
  "src/app/(public)/admissions/enquiry/actions.ts":
    "The public admission enquiry form (Phase 09, ADR-0008). Families are not signed in. It is rate limited and bot trapped.",
};

const files = walk("src").map(posix);
const routeFiles = files.filter((f) => /^src\/app\/.*\/route\.tsx?$/.test(f));
const HANDLER =
  /export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/;

describe("route handlers", () => {
  it("finds the route handlers", () => {
    expect(routeFiles.length).toBeGreaterThanOrEqual(2);
  });

  it("keeps the allow-list honest", () => {
    for (const file of Object.keys(ROUTE_ALLOW_LIST)) {
      expect(existsSync(file)).toBe(true);
    }
  });

  it.each(routeFiles.filter((f) => !(f in ROUTE_ALLOW_LIST)))(
    "%s checks access in every exported handler",
    (file) => {
      const source = readFileSync(file, "utf8");
      const parts = source.split(/(?=export\s+(?:async\s+)?function\s)/);
      const handlers = parts.filter((p) => HANDLER.test(p));
      expect(handlers.length).toBeGreaterThan(0);
      for (const handler of handlers) {
        expect(handler).toMatch(/await requireApi(Permission|Member)\(/);
      }
    },
  );
});

describe("server actions", () => {
  const actionFiles = files.filter(
    (f) =>
      /\.tsx?$/.test(f) &&
      /^\s*["']use server["']/m.test(readFileSync(f, "utf8")),
  );

  it("keeps the public action allow-list honest", () => {
    for (const file of Object.keys(PUBLIC_ACTION_ALLOW_LIST)) {
      expect(actionFiles).toContain(file);
    }
  });

  it.each(
    actionFiles.filter((f) => !(f in PUBLIC_ACTION_ALLOW_LIST)).length
      ? actionFiles.filter((f) => !(f in PUBLIC_ACTION_ALLOW_LIST))
      : [null],
  )("%s starts every exported action with requirePermission", (file) => {
    if (!file) return; // none exist yet; the guard is ready for the first one
    const source = readFileSync(file, "utf8");
    const actions = source
      .split(/(?=export\s+async\s+function\s)/)
      .filter((p) => /^export\s+async\s+function\s/.test(p));
    for (const action of actions) {
      // The provider's site has its own check instead; it works for no institute account.
      expect(action).toMatch(
        file.startsWith("src/app/super/")
          ? /^[^{]*(\{[^{]*)?\{\s*const provider = await requireProvider\(\);/
          : /await requirePermission\(/,
      );
    }
  });
});

describe("the provider's site (Phase 80)", () => {
  const open = [
    // The way in: these two check the host and the session themselves.
    "src/app/super/sign-in/page.tsx",
    "src/app/super/security/page.tsx",
  ];
  const pages = files.filter((f) => /^src\/app\/super\/.*page\.tsx$/.test(f));

  it("every page asks for the provider first", () => {
    expect(pages.length).toBeGreaterThan(4);
    for (const page of pages) {
      const source = readFileSync(page, "utf8");
      if (open.includes(page))
        expect(source).toMatch(/await getProviderSession\(\)/);
      else {
        const body = source.slice(source.indexOf("export default"));
        expect(body.indexOf("await requireProvider()")).toBeGreaterThan(0);
        expect(body.indexOf("await ")).toBe(
          body.indexOf("await requireProvider()"),
        );
      }
    }
  });

  it("every finance page and action asks for a partner next (Phase 86)", () => {
    const finance = files.filter((f) => f.startsWith("src/app/super/finance/"));
    expect(finance.length).toBeGreaterThan(5);
    for (const file of finance) {
      const source = readFileSync(file, "utf8");
      const functions = source
        .split(/(?=export\s+(?:default\s+)?async\s+function\s)/)
        .slice(1);
      expect(functions.length, file).toBeGreaterThan(0);
      for (const body of functions)
        expect(body).toMatch(
          /const provider = await requireProvider\(\);\s*const partner = await requirePartner\(provider\);/,
        );
    }
    // Nobody else on the site records or decides anything there.
    const users = files.filter(
      (f) =>
        f.startsWith("src/app/super/") &&
        !f.startsWith("src/app/super/finance/") &&
        /super-admin\/(finance|approvals|ledger|ledger-sync|reports)"/.test(
          readFileSync(f, "utf8"),
        ),
    );
    expect(users).toEqual([]);
  });

  it("its own route handlers ask for the provider first", () => {
    const routes = files.filter((f) =>
      /^src\/app\/super\/.*route\.ts$/.test(f),
    );
    expect(routes.length).toBeGreaterThan(1);
    for (const route of routes)
      expect(readFileSync(route, "utf8")).toMatch(
        /\{\s*await requireProvider\(\);/,
      );
  });

  it("nothing outside it can use it or record a recharge", () => {
    const uses = (pattern: RegExp) =>
      files
        .filter(
          (f) => /\.tsx?$/.test(f) && pattern.test(readFileSync(f, "utf8")),
        )
        .filter(
          (f) =>
            !f.startsWith("src/app/super/") &&
            !f.startsWith("src/app/api/super/") &&
            !f.startsWith("src/modules/super-admin/"),
        );
    // Only "is this the provider's host?", which gives no access.
    for (const f of uses(/@\/modules\/super-admin\//))
      expect(readFileSync(f, "utf8")).not.toMatch(
        /@\/modules\/super-admin\/(?!host")/,
      );
    // Institutes never see the provider's own records (Phase 84).
    expect(
      uses(
        /\bprovider(Institutes|InstituteJobs|Helper\w*|SupportRequests|Costs)\b|\bschema\.(partners|ledger\w+|financeApprovals)\b/,
      ).filter((f) => !f.startsWith("src/lib/db/schema/")),
    ).toEqual([]);
    expect(uses(/\b(recordRecharge|cancelLatestRecharge)\(/)).toEqual([
      "src/modules/maintenance/index.ts",
    ]);
  });
});

describe("public server actions", () => {
  const file = "src/app/(public)/admissions/enquiry/actions.ts";
  const source = readFileSync(file, "utf8");

  it("takes the institute from the request host, never from the form", () => {
    expect(source).toMatch(/await requireTenant\(\)/);
    expect(source).not.toMatch(/form\.get\(\s*["'`]tenant/i);
    expect(source).not.toMatch(/text\(\s*form,\s*["'`]tenant/i);
  });

  it("imports no sign-in, access, audit or staff code", () => {
    for (const forbidden of [
      "@/modules/identity-access",
      "@/modules/audit",
      "@/modules/admissions/staff",
      "@/modules/organisation",
      "better-auth",
    ]) {
      expect(source).not.toContain(`"${forbidden}`);
    }
  });

  it("hands the rate limit and the bot trap to the service, and returns no enquiry data", () => {
    expect(source).toMatch(/submitPublicEnquiry\(/);
    expect(source).toMatch(/HONEYPOT_FIELD/);
    expect(source).toMatch(/clientAddressFromHeaders\(/);
    expect(source).not.toMatch(/return\s*\{[^}]*\bid\b/);
  });

  it("never logs the error object, which carries what the family typed", () => {
    const logCalls = [...source.matchAll(/console\.\w+\([^;]*\);/g)].map(
      (m) => m[0],
    );
    expect(logCalls.length).toBeGreaterThan(0);
    for (const call of logCalls) {
      expect(call).toMatch(/safeErrorSummary\(/);
      expect(call).not.toMatch(/\bform\b|\bvalues\b|phone|message/i);
    }
  });
});

describe("access changes", () => {
  it("are never imported from application code without the permission check", () => {
    const offenders = files.filter(
      (f) =>
        f.startsWith("src/app/") &&
        /\.tsx?$/.test(f) &&
        /membership-store/.test(readFileSync(f, "utf8")),
    );
    expect(offenders).toEqual([]);
  });

  it("only the checked service imports the unchecked store inside src", () => {
    const importers = files.filter(
      (f) =>
        /\.tsx?$/.test(f) &&
        /from\s+["'][^"']*membership-store["']/.test(readFileSync(f, "utf8")),
    );
    expect(importers.sort()).toEqual([
      "src/modules/identity-access/memberships.ts",
    ]);
  });
});
