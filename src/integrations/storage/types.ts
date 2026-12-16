/**
 * Private file storage (Phase 23A.1, ADR-0030). Nothing is ever public: a file is reached only through a short-lived
 * signed link that the app issues AFTER its own permission check. Keys always start with the tenant prefix.
 */
export interface StorageAdapter {
  readonly kind: "mock" | "s3";
  /** Stores bytes under a key. Overwrites nothing: keys are random and unique. */
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  /** A link that works for `expiresIn` seconds and then fails. Offers the file under `downloadName`. */
  signedDownloadUrl(
    key: string,
    options: { expiresIn: number; downloadName: string; contentType: string },
  ): Promise<string>;
  delete(key: string): Promise<void>;
  /** The stored bytes, or null when there is no such file. Server side only (Phase 33: thumbnails sent to YouTube). */
  get(key: string): Promise<Uint8Array | null>;
  /**
   * A link a browser or the render worker may PUT one file to, for `expiresIn` seconds (Phase 37: lecture recordings
   * and rendered Shorts, which never pass through the app). The key is chosen by the app, never by the uploader.
   */
  signedUploadUrl(
    key: string,
    options: { expiresIn: number; contentType: string },
  ): Promise<string>;
  /** Size of a stored file, or null when it does not exist. Checks an upload made through a signed link. */
  size(key: string): Promise<number | null>;
}

/** Signed links last this long: enough to start a download on a slow phone, not enough to be passed around. */
export const SIGNED_URL_SECONDS = 300;
