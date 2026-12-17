// @vitest-environment node
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  receiptDocument,
  renderReceiptPdf,
  scriptRuns,
} from "@/modules/finance/receipt-pdf";
import type { ReceiptView } from "@/modules/finance";

const view: ReceiptView = {
  id: "r1",
  receiptNumber: "RCPT-000042",
  paymentId: "p1",
  status: "issued",
  issuedAt: new Date("2026-12-11T06:00:00Z"),
  amountPaise: 1250050,
  balanceAfterPaise: null,
  method: "upi",
  reference: null,
  receivedOn: "2026-12-10",
  collectedByName: "Sunita Devi",
  studentName: "आरव शर्मा",
  admissionNumber: "ADM-14",
  branchName: "Hansi",
  programName: "School",
  lines: [
    {
      allocationId: "a1",
      invoiceNumber: "INV-1",
      period: "2026-12",
      programName: "School",
      amountPaise: 750050,
      reversed: false,
    },
    {
      allocationId: "a2",
      invoiceNumber: "INV-2",
      period: "2026-11",
      programName: "कोचिंग",
      amountPaise: 300000,
      reversed: true,
    },
  ],
};
const institute = {
  name: "Test Institute",
  details: ["1 Test Road"],
  timeZone: "Asia/Kolkata",
};
const at = new Date("2026-12-11T08:00:00Z");

describe("scriptRuns (Phase 18A.2)", () => {
  it("splits Devanagari and the rupee sign from Latin text, keeping spaces in their run", () => {
    expect(scriptRuns("आरव शर्मा (ADM-14)")).toEqual([
      { text: "आरव शर्मा ", devanagari: true },
      { text: "(ADM-14)", devanagari: false },
    ]);
    expect(scriptRuns("₹1,250.50")).toEqual([
      { text: "₹", devanagari: true },
      { text: "1,250.50", devanagari: false },
    ]);
    expect(scriptRuns("क्षत्रिय")).toEqual([
      { text: "क्षत्रिय", devanagari: true },
    ]);
    expect(scriptRuns("")).toEqual([]);
  });
});

describe("receiptDocument (Phase 18A.2)", () => {
  it("prints the stored values; reversed lines are marked and left out of the applied total", () => {
    const document = receiptDocument(view, institute, at);
    expect(document.voidNotice).toBeNull();
    expect(document.fields).toEqual([
      ["Receipt number", "RCPT-000042"],
      ["Issued on", "11 Dec 2026"],
      ["Student", "आरव शर्मा (ADM-14)"],
      ["Branch and program", "Hansi · School"],
      ["Received on", "10 Dec 2026"],
      ["Method", "UPI"],
      ["Reference", "None"],
      ["Collected by", "Sunita Devi"],
    ]);
    expect(document.table.rows).toEqual([
      ["INV-1", "December 2026", "School", "₹7,500.50"],
      ["INV-2", "November 2026", "कोचिंग", "₹3,000.00 (reversed)"],
    ]);
    expect(document.totals).toEqual([
      ["Amount received", "₹12,500.50"],
      ["Applied to invoices", "₹7,500.50"],
      ["Not yet applied", "₹5,000.00"],
    ]);
    expect(document.footer).toContain("11 Dec 2026");
  });
  it("prints the balance stored at payment time (Phase 42); older receipts print without it", () => {
    const owed = receiptDocument(
      { ...view, balanceAfterPaise: 250000 },
      institute,
      at,
    );
    expect(owed.totals.at(-1)).toEqual([
      "Balance after this payment",
      "₹2,500.00",
    ]);
    const advance = receiptDocument(
      { ...view, balanceAfterPaise: -50000 },
      institute,
      at,
    );
    expect(advance.totals.at(-1)).toEqual([
      "Advance after this payment",
      "₹500.00",
    ]);
    expect(receiptDocument(view, institute, at).totals).toHaveLength(3);
  });
  it("marks a void receipt and says when nothing is applied", () => {
    const document = receiptDocument(
      { ...view, status: "void", lines: [] },
      institute,
      at,
    );
    expect(document.voidNotice).toMatch(/VOID/);
    expect(document.table.empty).toMatch(/Not yet applied/);
  });
});

describe("renderReceiptPdf (Phase 18A.2)", () => {
  it("makes the same small PDF each time, quickly, including Hindi and very long text", async () => {
    const document = receiptDocument(view, institute, at);
    const started = performance.now();
    const one = await renderReceiptPdf(document, at);
    const two = await renderReceiptPdf(document, at);
    expect(performance.now() - started).toBeLessThan(5000);
    expect(one.subarray(0, 5).toString()).toBe("%PDF-");
    expect(one.subarray(-6).toString()).toMatch(/%%EOF/);
    expect(one.equals(two)).toBe(true);
    expect(one.length).toBeLessThan(200_000);
    const long = receiptDocument(
      {
        ...view,
        studentName: "बहुत लम्बा नाम ".repeat(12) + "Very Long Name ".repeat(8),
      },
      { ...institute, details: ["A long address line, ".repeat(10)] },
      at,
    );
    await expect(renderReceiptPdf(long, at)).resolves.toBeInstanceOf(Buffer);
  });
});

describe("receipt PDF boundaries (Phase 18A.2)", () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name);
      return statSync(full).isDirectory() ? files(full) : [full];
    });
  it("is server-only: never re-exported by the finance index or imported by client code", () => {
    expect(readFileSync("src/modules/finance/index.ts", "utf8")).not.toMatch(
      /receipt-pdf/,
    );
    const clientImporters = files("src")
      .filter((f) => /\.(ts|tsx)$/.test(f))
      .filter((f) => {
        const text = readFileSync(f, "utf8");
        return text.includes('"use client"') && text.includes("receipt-pdf");
      });
    expect(clientImporters).toEqual([]);
  });
  it("the download route needs fees.read, returns private no-store PDFs, and the fonts ship with their licence", () => {
    const route = readFileSync(
      "src/app/(admin)/admin/fees/payments/[paymentId]/receipt/route.ts",
      "utf8",
    );
    expect(route).toMatch(/requireApiPermission\("fees\.read"\)/);
    expect(route).toMatch(/private, no-store/);
    expect(route).toMatch(/attachment; filename=/);
    expect(route).not.toMatch(/writeFile|console\./);
    const pdf = readFileSync("src/modules/finance/receipt-pdf.ts", "utf8");
    expect(pdf).not.toMatch(/writeFile|createWriteStream|console\./);
    expect(readFileSync("assets/fonts/OFL.txt", "utf8")).toMatch(
      /SIL Open Font License/,
    );
  });
});
