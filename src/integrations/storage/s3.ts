import { presignUrl, uriEncode, type SigningCredentials } from "./sigv4";
import type { StorageAdapter } from "./types";

export type S3Config = SigningCredentials & {
  /** e.g. https://<account>.r2.cloudflarestorage.com — path-style requests: <endpoint>/<bucket>/<key>. */
  endpoint: string;
  bucket: string;
};

/**
 * S3-compatible private storage (Cloudflare R2, AWS S3, MinIO...) over plain `fetch` with presigned requests
 * (Phase 23A.1, ADR-0030). The bucket must be private; this adapter never makes an object public. Never logs keys
 * with names, file contents or credentials.
 */
export class S3Storage implements StorageAdapter {
  readonly kind = "s3" as const;

  constructor(
    private readonly config: S3Config,
    private readonly fetcher: typeof fetch = fetch,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private objectUrl(key: string) {
    const base = this.config.endpoint.replace(/\/+$/, "");
    return new URL(
      `${base}/${uriEncode(this.config.bucket)}/${uriEncode(key, false)}`,
    );
  }

  private sign(
    method: "GET" | "PUT" | "DELETE" | "HEAD",
    key: string,
    expiresIn: number,
    query?: Record<string, string>,
  ) {
    return presignUrl({
      method,
      url: this.objectUrl(key),
      credentials: this.config,
      expiresIn,
      at: this.now(),
      query,
    });
  }

  async put(key: string, bytes: Uint8Array, contentType: string) {
    const response = await this.fetcher(this.sign("PUT", key, 60), {
      method: "PUT",
      body: new Uint8Array(bytes),
      headers: { "content-type": contentType },
    });
    if (!response.ok)
      throw new Error(`storage upload failed with status ${response.status}`);
  }

  async get(key: string) {
    const response = await this.fetcher(this.sign("GET", key, 60), {
      method: "GET",
    });
    if (response.status === 404) return null;
    if (!response.ok)
      throw new Error(`storage read failed with status ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  }

  async delete(key: string) {
    const response = await this.fetcher(this.sign("DELETE", key, 60), {
      method: "DELETE",
    });
    if (!response.ok && response.status !== 404)
      throw new Error(`storage delete failed with status ${response.status}`);
  }

  async signedDownloadUrl(
    key: string,
    options: { expiresIn: number; downloadName: string; contentType: string },
  ) {
    return this.sign("GET", key, options.expiresIn, {
      "response-content-disposition": `attachment; filename="${options.downloadName.replace(/"/g, "")}"`,
      "response-content-type": options.contentType,
    });
  }

  async signedUploadUrl(
    key: string,
    options: { expiresIn: number; contentType: string },
  ) {
    void options.contentType; // S3 presigned PUT: the uploader sends its own content type header.
    return this.sign("PUT", key, options.expiresIn);
  }

  async size(key: string) {
    const response = await this.fetcher(this.sign("HEAD", key, 60), {
      method: "HEAD",
    });
    if (response.status === 404) return null;
    if (!response.ok)
      throw new Error(`storage check failed with status ${response.status}`);
    const length = Number(response.headers.get("content-length"));
    return Number.isFinite(length) ? length : null;
  }
}
