import type { Failure } from "./types";

/**
 * The YouTube Data API calls CarryON makes after a channel is connected (Phases 32 onwards, ADR-0039). Business code
 * never builds a Google URL; it calls this interface with an access token it got from `getYouTubeAccessToken`.
 * Implementations never log tokens, upload session addresses, or Google's error text: failures are short codes.
 */

export type VideoPrivacy = "private" | "unlisted" | "public";

export type UploadMetadata = {
  title: string;
  description: string;
  tags: string[];
  privacy: VideoPrivacy;
};

/** Where an upload session stands, asked of YouTube itself. */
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
   * credential: whoever has it can send bytes.
   */
  startUpload(
    accessToken: string,
    input: {
      metadata: UploadMetadata;
      sizeBytes: number;
      contentType: string;
    },
  ): Promise<{ ok: true; sessionUri: string } | Failure>;
  /** How many bytes YouTube has, or the finished video's id (empty PUT with `Content-Range: bytes * /size`). */
  uploadStatus(sessionUri: string, sizeBytes: number): Promise<UploadStatus>;
  /** videos.list for up to 50 ids (status, snippet). Unknown ids are simply missing. */
  getVideos(accessToken: string, ids: string[]): Promise<VideoList>;
  /** Sends a whole small file to a resumable session from the server. */
  uploadBytes(sessionUri: string, bytes: Uint8Array): Promise<UploadStatus>;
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
  async uploadBytes() {
    return off;
  },
};
