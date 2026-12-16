import { randomBytes, randomUUID } from "node:crypto";
import type { Failure } from "./types";
import type {
  UploadMetadata,
  UploadStatus,
  VideoInfo,
  VideoList,
  YouTubeApi,
} from "./api";

type Session = {
  sizeBytes: number;
  received: number;
  metadata: UploadMetadata;
  videoId: string | null;
  expired: boolean;
};

/** Where the development mock receives bytes (see src/app/api/carryon/mock-upload). */
export const MOCK_UPLOAD_PATH = "/api/carryon/mock-upload";

/**
 * In-memory YouTube for development and tests (Phases 32 onwards). Upload sessions live here; the development route
 * feeds them bytes so the browser upload can be tried without Google. A video is created exactly when a session's
 * last byte arrives, so tests can count videos to prove a retry never makes a second one. Nothing leaves the process.
 */
export class MockYouTubeApi implements YouTubeApi {
  readonly kind = "mock" as const;
  /** The connected channel's id, as the mock OAuth client reports it. */
  channelId = "UCmockchannel0000000001";
  readonly sessions = new Map<string, Session>();
  readonly videos = new Map<string, VideoInfo>();
  readonly calls: Record<string, number> = {};
  /** videoId → sha-less record of the last thumbnail set. */
  readonly thumbnails = new Map<
    string,
    { size: number; contentType: string }
  >();
  private planned: Record<string, Failure[]> = {};

  failNext(method: string, code: string, retryable = false) {
    (this.planned[method] ??= []).push({ ok: false, code, retryable });
  }
  protected plan(method: string): Failure | undefined {
    this.calls[method] = (this.calls[method] ?? 0) + 1;
    return this.planned[method]?.shift();
  }
  protected tokenOk(accessToken: string) {
    return accessToken.startsWith("mock-access-");
  }

  async startUpload(
    accessToken: string,
    input: {
      metadata: UploadMetadata;
      sizeBytes: number;
      contentType: string;
      origin: string;
    },
  ) {
    const planned = this.plan("startUpload");
    if (planned) return planned;
    if (!this.tokenOk(accessToken))
      return { ok: false as const, code: "unauthorised", retryable: false };
    const id = randomUUID();
    this.sessions.set(id, {
      sizeBytes: input.sizeBytes,
      received: 0,
      metadata: input.metadata,
      videoId: null,
      expired: false,
    });
    return {
      ok: true as const,
      sessionUri: `${new URL(input.origin).origin}${MOCK_UPLOAD_PATH}/${id}`,
    };
  }

  private sessionOf(sessionUri: string) {
    const id = sessionUri.split("/").pop() ?? "";
    return { id, session: this.sessions.get(id) };
  }

  /** Tests and the development route: bytes [start, end] of `total` arrive. Mirrors YouTube's PUT answers. */
  receive(
    sessionUri: string,
    range: { start: number; end: number; total: number },
  ):
    | { status: 308; received: number }
    | { status: 201; videoId: string }
    | { status: 404 | 400 } {
    const { session } = this.sessionOf(sessionUri);
    if (!session || session.expired) return { status: 404 };
    if (session.videoId) return { status: 201, videoId: session.videoId };
    if (range.total !== session.sizeBytes || range.start > session.received)
      return { status: 400 };
    session.received = Math.max(
      session.received,
      Math.min(range.end + 1, session.sizeBytes),
    );
    if (session.received < session.sizeBytes)
      return { status: 308, received: session.received };
    const videoId = randomBytes(8)
      .toString("base64url")
      .replace(/[^A-Za-z0-9]/g, "a")
      .slice(0, 11)
      .padEnd(11, "x");
    session.videoId = videoId;
    this.videos.set(videoId, {
      id: videoId,
      channelId: this.channelId,
      title: session.metadata.title,
      privacy: session.metadata.privacy,
      uploadStatus: "uploaded",
      failureReason: null,
    });
    return { status: 201, videoId };
  }

  /** Tests: make a session address unknown, as YouTube does after about a week. */
  expire(sessionUri: string) {
    const { session } = this.sessionOf(sessionUri);
    if (session) session.expired = true;
  }

  /** Tests: a video uploaded through YouTube Studio, on this channel or another. */
  addVideo(video: Partial<VideoInfo> & { id: string }) {
    this.videos.set(video.id, {
      channelId: this.channelId,
      title: "Studio upload",
      privacy: "private",
      uploadStatus: "processed",
      failureReason: null,
      ...video,
    });
  }

  async uploadStatus(sessionUri: string): Promise<UploadStatus> {
    const planned = this.plan("uploadStatus");
    if (planned) return planned;
    const { session } = this.sessionOf(sessionUri);
    if (!session || session.expired) return { ok: true, state: "expired" };
    if (session.videoId)
      return { ok: true, state: "complete", videoId: session.videoId };
    return { ok: true, state: "incomplete", received: session.received };
  }

  async getVideos(accessToken: string, ids: string[]): Promise<VideoList> {
    const planned = this.plan("getVideos");
    if (planned) return planned;
    if (!this.tokenOk(accessToken))
      return { ok: false, code: "unauthorised", retryable: false };
    return {
      ok: true,
      videos: ids.flatMap((id) => {
        const v = this.videos.get(id);
        return v ? [{ ...v }] : [];
      }),
    };
  }

  async setThumbnail(
    accessToken: string,
    videoId: string,
    image: { bytes: Uint8Array; contentType: string },
  ): Promise<{ ok: true } | Failure> {
    const planned = this.plan("setThumbnail");
    if (planned) return planned;
    if (!this.tokenOk(accessToken))
      return { ok: false, code: "unauthorised", retryable: false };
    if (!this.videos.has(videoId) && !this.hasBroadcast(videoId))
      return { ok: false, code: "not_found", retryable: false };
    this.thumbnails.set(videoId, {
      size: image.bytes.byteLength,
      contentType: image.contentType,
    });
    return { ok: true };
  }

  /** Live broadcasts are videos too; Phase 34 keeps them. */
  protected hasBroadcast(id: string): boolean {
    void id;
    return false;
  }
}
