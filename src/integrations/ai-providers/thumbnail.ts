/**
 * Image provider interface for thumbnails (Phase 33, ADR-0040, README §27.2, §28.1). No image provider is chosen: the
 * text model writes briefs, never images, and today every thumbnail is uploaded by a person (from a template or by
 * hand). A provider added later implements this interface and gets a driver value; business code does not change.
 */
export type ThumbnailRequest = {
  brief: string;
  /** 1280x720 for videos and live classes, 720x1280 for Shorts. */
  width: number;
  height: number;
};

export type ThumbnailResult =
  | { ok: true; bytes: Uint8Array; contentType: "image/png" | "image/jpeg" }
  | { ok: false; code: string; retryable: boolean };

export interface ThumbnailProvider {
  readonly kind: "none";
  generate(request: ThumbnailRequest): Promise<ThumbnailResult>;
}

/** The only provider today: says so. */
export const noThumbnailProvider: ThumbnailProvider = {
  kind: "none",
  async generate() {
    return { ok: false, code: "no_image_provider", retryable: false };
  },
};
