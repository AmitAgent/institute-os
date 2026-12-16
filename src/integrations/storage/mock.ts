import { createHmac, timingSafeEqual } from "node:crypto";
import type { StorageAdapter } from "./types";

/**
 * In-memory storage for development and tests (Phase 23A.1). Its signed links point at this app
 * (`/api/storage/mock`) and carry an HMAC of the key and expiry, so they expire and cannot be forged exactly like the
 * real thing. Contents live in this process only and vanish on restart.
 */
export class MockStorage implements StorageAdapter {
  readonly kind = "mock" as const;
  private readonly files = new Map<
    string,
    { bytes: Uint8Array; contentType: string }
  >();

  constructor(
    private readonly secret: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async put(key: string, bytes: Uint8Array, contentType: string) {
    this.files.set(key, { bytes: new Uint8Array(bytes), contentType });
  }

  async get(key: string) {
    const file = this.files.get(key);
    return file ? new Uint8Array(file.bytes) : null;
  }

  async delete(key: string) {
    this.files.delete(key);
  }

  private sign(key: string, expires: number, name: string, type: string) {
    return createHmac("sha256", this.secret)
      .update(`${key}\n${expires}\n${name}\n${type}`)
      .digest("hex");
  }

  async signedDownloadUrl(
    key: string,
    options: { expiresIn: number; downloadName: string; contentType: string },
  ) {
    const expires = Math.floor(this.now().getTime() / 1000) + options.expiresIn;
    const query = new URLSearchParams({
      key,
      expires: String(expires),
      name: options.downloadName,
      type: options.contentType,
      sig: this.sign(key, expires, options.downloadName, options.contentType),
    });
    return `/api/storage/mock?${query.toString()}`;
  }

  /** The file behind a signed mock link, or null when the link is forged, expired or the file is gone. */
  open(params: URLSearchParams) {
    const key = params.get("key") ?? "";
    const expires = Number(params.get("expires"));
    const name = params.get("name") ?? "";
    const type = params.get("type") ?? "";
    const sig = params.get("sig") ?? "";
    if (!Number.isInteger(expires)) return null;
    if (expires < Math.floor(this.now().getTime() / 1000)) return null;
    const expected = Buffer.from(this.sign(key, expires, name, type), "hex");
    const given = Buffer.from(sig, "hex");
    if (given.length !== expected.length || !timingSafeEqual(given, expected))
      return null;
    const file = this.files.get(key);
    if (!file) return null;
    return { bytes: file.bytes, contentType: type, name };
  }

  has(key: string) {
    return this.files.has(key);
  }

  async size(key: string) {
    return this.files.get(key)?.bytes.length ?? null;
  }

  async signedUploadUrl(
    key: string,
    options: { expiresIn: number; contentType: string },
  ) {
    const expires = Math.floor(this.now().getTime() / 1000) + options.expiresIn;
    const query = new URLSearchParams({
      key,
      expires: String(expires),
      type: options.contentType,
      sig: this.sign(`put:${key}`, expires, "", options.contentType),
    });
    return `/api/storage/mock-upload?${query.toString()}`;
  }

  /** Stores a PUT to a signed mock upload link; false when the link is forged or expired. */
  receive(params: URLSearchParams, bytes: Uint8Array): boolean {
    const key = params.get("key") ?? "";
    const expires = Number(params.get("expires"));
    const type = params.get("type") ?? "";
    const sig = params.get("sig") ?? "";
    if (
      !Number.isInteger(expires) ||
      expires < Math.floor(this.now().getTime() / 1000)
    )
      return false;
    const expected = Buffer.from(
      this.sign(`put:${key}`, expires, "", type),
      "hex",
    );
    const given = Buffer.from(sig, "hex");
    if (given.length !== expected.length || !timingSafeEqual(given, expected))
      return false;
    this.files.set(key, { bytes: new Uint8Array(bytes), contentType: type });
    return true;
  }
}
