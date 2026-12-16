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

/** A stream configuration (encoder settings) on the channel. Its stream key is never read or kept. */
export type LiveStream = { id: string; title: string; status: string };

export type BroadcastInfo = {
  id: string;
  title: string;
  /** YouTube's status.lifeCycleStatus: created, ready, testing, live, complete, revoked, ... */
  lifeCycleStatus: string;
  privacy: string;
  scheduledStartTime: string | null;
  boundStreamId: string | null;
  liveChatId: string | null;
};

export type BroadcastInput = {
  title: string;
  description: string;
  scheduledStartTime: Date;
  privacy: VideoPrivacy;
};

/** One chat message as read from YouTube (text messages only; the channel's own messages are left out). */
export type ChatMessage = {
  id: string;
  authorName: string;
  text: string;
  publishedAt: Date;
};

export type ChatPage =
  | {
      ok: true;
      messages: ChatMessage[];
      nextPageToken: string | null;
      /** How long YouTube asks us to wait before the next call. */
      pollingIntervalMillis: number;
      /** YouTube says the chat is over (the broadcast ended). */
      ended: boolean;
    }
  | Failure;

/** A caption track of a video (captions.list). Phase 36. */
export type CaptionTrack = {
  id: string;
  language: string;
  /** standard, asr (automatic speech recognition) or forced. */
  trackKind: string;
  /** serving, syncing or failed. */
  status: string;
  isDraft: boolean;
};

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
  /** liveStreams.list (mine): the channel's stream configurations (Phase 34). */
  listStreams(
    accessToken: string,
  ): Promise<{ ok: true; streams: LiveStream[] } | Failure>;
  /** liveBroadcasts.insert: a scheduled broadcast with this metadata. Never starts anything. */
  insertBroadcast(
    accessToken: string,
    input: BroadcastInput,
  ): Promise<{ ok: true; broadcastId: string } | Failure>;
  /** liveBroadcasts.bind: ties the broadcast to a stream configuration. */
  bindBroadcast(
    accessToken: string,
    broadcastId: string,
    streamId: string,
  ): Promise<{ ok: true } | Failure>;
  /** liveBroadcasts.list by id; `broadcast` is null when YouTube no longer has it. */
  getBroadcast(
    accessToken: string,
    broadcastId: string,
  ): Promise<{ ok: true; broadcast: BroadcastInfo | null } | Failure>;
  /** liveBroadcasts.update: new time or metadata, before it goes live. */
  updateBroadcast(
    accessToken: string,
    broadcastId: string,
    input: BroadcastInput,
  ): Promise<{ ok: true } | Failure>;
  /** liveBroadcasts.delete: only for a broadcast that has not started. */
  deleteBroadcast(
    accessToken: string,
    broadcastId: string,
  ): Promise<{ ok: true } | Failure>;
  /**
   * liveChatMessages.list (Phase 35): one page after `pageToken`. A chat that ended or does not exist fails with code
   * `chat_ended`.
   */
  listChatMessages(
    accessToken: string,
    liveChatId: string,
    pageToken: string | null,
  ): Promise<ChatPage>;
  /** liveChatMessages.insert: posts a text message as the channel. Only ever after a person approved it. */
  insertChatMessage(
    accessToken: string,
    liveChatId: string,
    text: string,
  ): Promise<{ ok: true; messageId: string } | Failure>;
  /**
   * Sends a whole file to a resumable session from the server (Phase 37: rendered Shorts, which are small and already
   * in private storage). Large lecture videos never take this path (ADR-0039).
   */
  uploadBytes(sessionUri: string, bytes: Uint8Array): Promise<UploadStatus>;
  /** captions.list (50 units): the video's caption tracks. A video YouTube does not show us fails `not_found`. */
  listCaptions(
    accessToken: string,
    videoId: string,
  ): Promise<{ ok: true; tracks: CaptionTrack[] } | Failure>;
  /** captions.download (200 units) as WebVTT text. */
  downloadCaption(
    accessToken: string,
    captionId: string,
  ): Promise<{ ok: true; vtt: string } | Failure>;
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
  async listStreams() {
    return off;
  },
  async insertBroadcast() {
    return off;
  },
  async bindBroadcast() {
    return off;
  },
  async getBroadcast() {
    return off;
  },
  async updateBroadcast() {
    return off;
  },
  async deleteBroadcast() {
    return off;
  },
  async listChatMessages() {
    return off;
  },
  async insertChatMessage() {
    return off;
  },
  async uploadBytes() {
    return off;
  },
  async listCaptions() {
    return off;
  },
  async downloadCaption() {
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
