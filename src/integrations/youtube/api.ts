import type { Failure } from "./types";

/**
 * The YouTube Data API calls CarryON makes after a channel is connected (Phases 32 onwards, ADR-0039). Business code
 * never builds a Google URL; it calls this interface with an access token it got from `getYouTubeAccessToken`.
 * Implementations never log tokens, upload session addresses, or Google's error text: failures are short codes.
 */

export type VideoPrivacy = "private" | "unlisted";

export type UploadMetadata = {
  title: string;
  description: string;
  tags: string[];
  privacy: VideoPrivacy;
};

/** Where an upload session stands, asked of YouTube itself (never taken from the browser). */
export type UploadStatus =
  | { ok: true; state: "incomplete"; received: number }
  | { ok: true; state: "complete"; videoId: string }
  /** The session address is no longer known (expired or never existed): a new session is needed. */
  | { ok: true; state: "expired" }
  | Failure;

export type VideoInfo = {
  id: string;
  channelId: string;
  title: string;
  privacy: string;
  /** YouTube's status.uploadStatus: uploaded, processed, failed, rejected, deleted. */
  uploadStatus: string;
  failureReason: string | null;
};

export type VideoList = { ok: true; videos: VideoInfo[] } | Failure;

export interface YouTubeApi {
  readonly kind: "off" | "mock" | "google";
  /**
   * Opens a resumable upload session (videos.insert, uploadType=resumable) and returns its address. The address is a
   * credential: whoever has it can send bytes. `origin` is the page the browser will upload from.
   */
  startUpload(
    accessToken: string,
    input: {
      metadata: UploadMetadata;
      sizeBytes: number;
      contentType: string;
      origin: string;
    },
  ): Promise<{ ok: true; sessionUri: string } | Failure>;
  /** How many bytes YouTube has, or the finished video's id (empty PUT with `Content-Range: bytes * /size`). */
  uploadStatus(sessionUri: string, sizeBytes: number): Promise<UploadStatus>;
  /** videos.list for up to 50 ids (status, snippet). Unknown ids are simply missing. */
  getVideos(accessToken: string, ids: string[]): Promise<VideoList>;
  /** thumbnails.set: the image bytes (JPEG or PNG) for a video or live broadcast (Phase 33). */
  setThumbnail(
    accessToken: string,
    videoId: string,
    image: { bytes: Uint8Array; contentType: string },
  ): Promise<{ ok: true } | Failure>;
}

const off: Failure = { ok: false, code: "youtube_off", retryable: false };

export const offYouTubeApi: YouTubeApi = {
  kind: "off",
  async startUpload() {
    return off;
  },
  async uploadStatus() {
    return off;
  },
  async getVideos() {
    return off;
  },
  async setThumbnail() {
    return off;
  },
};

/** A YouTube video id from an id or a watch, share, Shorts, live or Studio link; null when there is none. */
export function parseVideoId(input: string): string | null {
  const value = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(value)) return value;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www|m)\./, "");
  let id: string | null = null;
  if (host === "youtu.be") id = url.pathname.slice(1).split("/")[0] ?? null;
  else if (host === "youtube.com" || host === "studio.youtube.com") {
    id =
      url.searchParams.get("v") ??
      url.pathname.match(/^\/(?:shorts|live|embed|video)\/([^/]+)/)?.[1] ??
      null;
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}
