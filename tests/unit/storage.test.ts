import { describe, expect, it } from "vitest";
import { keyBelongsToTenant, storageKey } from "@/integrations/storage/keys";
import { MockStorage } from "@/integrations/storage/mock";
import { S3Storage } from "@/integrations/storage/s3";
import { presignUrl } from "@/integrations/storage/sigv4";
import {
  checkUpload,
  detectType,
  MAX_UPLOAD_BYTES,
  safeFileName,
} from "@/integrations/storage/validate";

const tenant = "8b6f5d2c-1a3e-4f6a-9b7c-0d1e2f3a4b5c";
const other = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const bytes = (...values: number[]) => new Uint8Array(values);
const pdf = new TextEncoder().encode("%PDF-1.7\n...");
const zip = bytes(0x50, 0x4b, 0x03, 0x04, 0, 0);

describe("SigV4 presigned URLs", () => {
  it("matches the worked example in the AWS S3 documentation", () => {
    const url = presignUrl({
      method: "GET",
      url: new URL("https://examplebucket.s3.amazonaws.com/test.txt"),
      credentials: {
        accessKeyId: "AKIAIOSFODNN7EXAMPLE",
        secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
        region: "us-east-1",
      },
      expiresIn: 86400,
      at: new Date("2013-05-24T00:00:00Z"),
    });
    expect(url).toContain("X-Amz-Expires=86400");
    expect(url).toMatch(
      /X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404$/,
    );
  });

  it("refuses silly expiry times", () => {
    const base = {
      method: "GET" as const,
      url: new URL("https://x.example/b/k"),
      credentials: { accessKeyId: "a", secretAccessKey: "b", region: "auto" },
      at: new Date(),
    };
    expect(() => presignUrl({ ...base, expiresIn: 0 })).toThrow();
    expect(() => presignUrl({ ...base, expiresIn: 604801 })).toThrow();
  });
});

describe("upload validation", () => {
  it("decides the type from the bytes, not the name", () => {
    expect(detectType(pdf, "notes.exe")?.extension).toBe("pdf");
    expect(
      detectType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), "a")
        ?.extension,
    ).toBe("png");
    expect(detectType(bytes(0xff, 0xd8, 0xff, 0xe0), "a.png")?.extension).toBe(
      "jpg",
    );
    expect(
      detectType(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "), "x")
        ?.extension,
    ).toBe("webp");
    // A renamed script or HTML file is refused whatever it is called.
    expect(detectType(new TextEncoder().encode("<html>"), "a.pdf")).toBeNull();
    expect(detectType(new TextEncoder().encode("MZ\x90"), "a.jpg")).toBeNull();
    // ZIP containers pass only with an Office extension.
    expect(detectType(zip, "sheet.xlsx")?.extension).toBe("xlsx");
    expect(detectType(zip, "archive.zip")).toBeNull();
  });

  it("rejects empty and oversized files", () => {
    expect(checkUpload(new Uint8Array(), "a.pdf")).toEqual({
      ok: false,
      reason: "empty",
    });
    const big = new Uint8Array(MAX_UPLOAD_BYTES + 1);
    big.set(pdf);
    expect(checkUpload(big, "a.pdf")).toEqual({
      ok: false,
      reason: "too_large",
    });
    expect(checkUpload(pdf, "Chapter 1.pdf")).toMatchObject({
      ok: true,
      safeName: "Chapter 1.pdf",
    });
  });

  it("makes names safe", () => {
    expect(safeFileName("../../etc/passwd", "pdf")).toBe("passwd.pdf");
    expect(safeFileName("C:\\Users\\x\\Notes.PDF", "pdf")).toBe("Notes.pdf");
    expect(safeFileName('a"b<script>.pdf', "pdf")).toBe("a_b_script.pdf");
    expect(safeFileName("....", "png")).toBe("file.png");
    expect(safeFileName("x".repeat(300), "pdf").length).toBeLessThanOrEqual(
      100,
    );
  });
});

describe("storage keys", () => {
  it("always start with the tenant prefix and never carry the file name", () => {
    const key = storageKey(tenant, "homework", "pdf", new Date("2026-12-12"));
    expect(key).toMatch(
      new RegExp(`^tenants/${tenant}/homework/2026/12/[0-9a-f-]{36}\\.pdf$`),
    );
    expect(keyBelongsToTenant(key, tenant)).toBe(true);
    expect(keyBelongsToTenant(key, other)).toBe(false);
    expect(keyBelongsToTenant(`tenants/${tenant}/../${other}/x`, tenant)).toBe(
      false,
    );
    expect(() => storageKey("not-a-uuid", "homework", "pdf")).toThrow();
    expect(() => storageKey(tenant, "homework", "p/df")).toThrow();
  });
});

describe("mock storage", () => {
  it("serves a signed link until it expires, and never a forged one", async () => {
    let now = new Date("2026-12-12T10:00:00Z");
    const storage = new MockStorage("secret-for-tests", () => now);
    await storage.put("tenants/t/homework/x.pdf", pdf, "application/pdf");
    const link = await storage.signedDownloadUrl("tenants/t/homework/x.pdf", {
      expiresIn: 300,
      downloadName: "x.pdf",
      contentType: "application/pdf",
    });
    const params = new URL(link, "http://localhost").searchParams;
    expect([...(storage.open(params)?.bytes ?? [])]).toEqual([...pdf]);
    const forged = new URLSearchParams(params);
    forged.set("key", "tenants/other/homework/x.pdf");
    expect(storage.open(forged)).toBeNull();
    now = new Date("2026-12-12T10:05:01Z");
    expect(storage.open(params)).toBeNull();
  });
});

describe("S3 adapter", () => {
  it("uploads with a presigned PUT and signs short download links", async () => {
    const calls: { url: string; method: string }[] = [];
    const storage = new S3Storage(
      {
        endpoint: "https://acc.r2.cloudflarestorage.com",
        bucket: "files",
        region: "auto",
        accessKeyId: "AK",
        secretAccessKey: "SK",
      },
      (async (url: string, init: RequestInit) => {
        calls.push({ url, method: init.method ?? "GET" });
        return new Response(null, { status: 200 });
      }) as unknown as typeof fetch,
      () => new Date("2026-12-12T10:00:00Z"),
    );
    await storage.put(
      `tenants/${tenant}/homework/a.pdf`,
      pdf,
      "application/pdf",
    );
    expect(calls[0]!.method).toBe("PUT");
    expect(calls[0]!.url).toContain(
      `https://acc.r2.cloudflarestorage.com/files/tenants/${tenant}/homework/a.pdf?`,
    );
    const link = await storage.signedDownloadUrl(
      `tenants/${tenant}/homework/a.pdf`,
      {
        expiresIn: 300,
        downloadName: "Notes.pdf",
        contentType: "application/pdf",
      },
    );
    expect(link).toContain("X-Amz-Expires=300");
    expect(link).toContain("response-content-disposition=attachment");
    expect(link).not.toContain("SK");
  });

  it("reports a failed upload without echoing anything secret", async () => {
    const storage = new S3Storage(
      {
        endpoint: "https://acc.example",
        bucket: "files",
        region: "auto",
        accessKeyId: "AK",
        secretAccessKey: "SK-secret",
      },
      (async () =>
        new Response(null, { status: 403 })) as unknown as typeof fetch,
    );
    await expect(storage.put("k", pdf, "application/pdf")).rejects.toThrow(
      /^storage upload failed with status 403$/,
    );
  });
});
