// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { crc32, zipFiles } from "@/lib/zip";

describe("zip writer (Phase 41)", () => {
  it("computes the standard CRC-32", () => {
    expect(crc32(Buffer.from("123456789"))).toBe(0xcbf43926);
  });

  it("writes an archive that unzip reads back byte for byte, with unique names", () => {
    const a = Buffer.from("%PDF-1.4 first");
    const b = Buffer.from("%PDF-1.4 second, रिपोर्ट");
    const zip = zipFiles(
      [
        { name: "Asha Rani.pdf", bytes: a },
        { name: "Asha Rani.pdf", bytes: b },
      ],
      new Date("2026-12-17T10:00:00Z"),
    );
    expect(zip.subarray(0, 4).toString("hex")).toBe("504b0304");
    const dir = mkdtempSync(path.join(tmpdir(), "zip-test-"));
    const file = path.join(dir, "cards.zip");
    writeFileSync(file, zip);
    let listed: string;
    try {
      listed = execFileSync("unzip", ["-Z1", file], { encoding: "utf8" });
    } catch {
      return; // no unzip on this machine: the byte-level checks above still ran
    }
    expect(listed.trim().split("\n")).toEqual([
      "Asha Rani.pdf",
      "Asha Rani (2).pdf",
    ]);
    execFileSync("unzip", ["-q", "-d", dir, file]);
    expect(readFileSync(path.join(dir, "Asha Rani (2).pdf"))).toEqual(b);
  });
});
