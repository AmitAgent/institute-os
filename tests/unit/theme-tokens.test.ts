import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { THEMES } from "@/lib/db/schema";
import { contrastRatio } from "@/modules/tenancy";
import {
  accentIsReadable,
  BRAND_BACKGROUNDS,
  brandCssVars,
  primaryIsReadable,
} from "@/modules/tenancy/theme";

/** Phase 93 (ADR-0102): both themes are readable, and migrated screens use tokens only. */
const css = readFileSync("src/app/globals.css", "utf8");
function tokens(theme: string): Record<string, string> {
  const block = (selector: string) => {
    const at = css.indexOf(`${selector} {`);
    if (at < 0) throw new Error(`no ${selector}`);
    return Object.fromEntries(
      [
        ...css
          .slice(at, css.indexOf("\n}", at))
          .matchAll(/--t-([a-z-]+):\s*(#[0-9a-f]{6})/g),
      ].map((m) => [m[1]!, m[2]!]),
    );
  };
  return {
    ...block('[data-theme="modern"]'),
    ...(theme === "modern" ? {} : block(`[data-theme="${theme}"]`)),
  };
}

describe.each([...THEMES])("the %s theme", (theme) => {
  const t = tokens(theme);
  test("text passes WCAG AA on every background it is used on", () => {
    for (const text of ["ink", "ink-muted"])
      for (const back of ["canvas", "surface", "sunken"])
        expect(
          contrastRatio(t[text]!, t[back]!),
          `${text} on ${back}`,
        ).toBeGreaterThanOrEqual(4.5);
    for (const tone of ["success", "warning", "danger", "info"])
      for (const back of [`${tone}-soft`, "surface", "canvas"])
        expect(
          contrastRatio(t[tone]!, t[back]!),
          `${tone} on ${back}`,
        ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrastRatio(t["on-danger"]!, t["danger-strong"]!),
    ).toBeGreaterThanOrEqual(4.5);
  });
  test("the edge of a form field can be seen (3:1)", () => {
    for (const back of ["surface", "canvas"])
      expect(contrastRatio(t["line-strong"]!, t[back]!)).toBeGreaterThanOrEqual(
        3,
      );
  });
  test("institute colours are checked against this theme's own background", () => {
    expect(BRAND_BACKGROUNDS).toContain(t.canvas);
    expect(BRAND_BACKGROUNDS).toContain(t.surface);
  });
});

describe("institute colours", () => {
  test("a light main colour is refused; a gold second colour is fine", () => {
    expect(primaryIsReadable("#0f2347")).toBe(true);
    expect(primaryIsReadable("#e8a917")).toBe(false);
    expect(primaryIsReadable("#ffffff")).toBe(false);
    expect(accentIsReadable("#e8a917")).toBe(true);
    // In the middle, where neither white nor dark letters reach 4.5:1.
    expect(accentIsReadable("#7f7f7f")).toBe(false);
  });
  test("one saved before the check is darkened on screen until it passes", () => {
    for (const primaryColor of ["#e8a917", "#ffffff", "#22c55e", "#7f7f7f"]) {
      const vars = brandCssVars({ primaryColor, accentColor: "#e8a917" });
      expect(primaryIsReadable(vars["--brand-primary"]!)).toBe(true);
      expect(vars["--brand-on-primary"]).toBe("#ffffff");
    }
    expect(
      brandCssVars({ primaryColor: "#0f2347", accentColor: "#e8a917" })[
        "--brand-primary"
      ],
    ).toBe("#0f2347");
  });
});

/** Files and folders already moved to tokens. Batches 2 and 3 add theirs, until this is all of `src`. */
const A = "src/app/(admin)/admin";
const MIGRATED = [
  "src/components/ui",
  "src/components/attendance",
  "src/components/reporting",
  "src/components/finance/payment-forms.tsx",
  "src/components/finance/payment-parts.tsx",
  "src/components/finance/invoice-forms.tsx",
  "src/components/finance/invoice-parts.tsx",
  "src/components/finance/concession-forms.tsx",
  "src/components/finance/money-forms.tsx",
  "src/components/finance/money-parts.tsx",
  "src/components/finance/money-tile.tsx",
  "src/components/finance/receipt-deliveries.tsx",
  "src/components/students/link-fields.tsx",
  "src/components/students/link-forms.tsx",
  "src/components/students/link-status.tsx",
  "src/components/students/portal-access-forms.tsx",
  "src/components/students/student-form.tsx",
  "src/components/admissions/step-form.tsx",
  "src/components/academics/forms.tsx",
  "src/components/academics/batch-assignment-forms.tsx",
  "src/components/assistant/assistant-chat.tsx",
  "src/components/assistant/assistant-panel.tsx",
  "src/components/assistant/role-assistant.tsx",
  "src/components/auth/auth-card.tsx",
  "src/components/auth/sign-in-form.tsx",
  "src/components/auth/sign-in-screen.tsx",
  "src/components/maintenance/maintenance-banner.tsx",
  "src/components/organisation/action-form.tsx",
  "src/components/organisation/badges.tsx",
  "src/components/shared/app-shell.tsx",
  "src/components/shared/institute-mark.tsx",
  "src/components/shared/nav-icons.tsx",
  "src/components/shared/nav-links.tsx",
  "src/components/shared/placeholders.tsx",
  "src/components/shared/pop-menu.tsx",
  "src/components/shared/portal-nav.tsx",
  "src/components/shared/portal-shell.tsx",
  "src/components/shared/portal-switcher.tsx",
  "src/components/super/branding-fields.tsx",
  "src/components/super/branding-preview.tsx",
  "src/app/(public)/sign-in/page.tsx",
  `${A}/layout.tsx`,
  `${A}/page.tsx`,
  `${A}/command-centre/page.tsx`,
  `${A}/students/page.tsx`,
  `${A}/students/[studentId]/page.tsx`,
  `${A}/fees/accounts/[accountId]/page.tsx`,
  `${A}/fees/payments/[paymentId]/page.tsx`,
  `${A}/attendance/page.tsx`,
  `${A}/attendance/sessions/[sessionId]/page.tsx`,
  "src/app/(parent)",
  "src/app/(student)",
  "src/components/continuity",
  "src/components/education/activity-view.tsx",
  "src/components/education/experience-parts.tsx",
  "src/components/education/feedback-form.tsx",
  "src/components/education/practice-view.tsx",
  "src/components/education/read-aloud-button.tsx",
  "src/components/family-desk",
  "src/components/growth/family-growth.tsx",
  "src/components/meetings",
  "src/components/parent",
  "src/components/portal",
];
const files = (at: string): string[] =>
  statSync(at).isDirectory()
    ? readdirSync(at).flatMap((name) => files(path.join(at, name)))
    : at.endsWith(".tsx")
      ? [at]
      : [];
const FIXED =
  /\b(?:bg|text|border|divide|fill|stroke|ring|outline|accent|from|to|via|placeholder)-(?:(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d+|white|black)\b|\brounded-(?:sm|md|lg|xl|2xl)\b|\[(?:#|rgb|hsl)/;

test.each(MIGRATED.flatMap(files))("%s has no fixed colours", (file) => {
  const lines = readFileSync(file, "utf8").split("\n");
  expect(lines.filter((line) => FIXED.test(line))).toEqual([]);
});
