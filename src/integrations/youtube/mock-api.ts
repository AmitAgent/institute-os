import { randomBytes, randomUUID } from "node:crypto";
import type { Failure } from "./types";
import type {
  CaptionTrack,
  ChatMessage,
  ChatPage,
  BroadcastInfo,
  BroadcastInput,
  LiveStream,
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

  async uploadBytes(
    sessionUri: string,
    bytes: Uint8Array,
  ): Promise<UploadStatus> {
    const planned = this.plan("uploadBytes");
    if (planned) return planned;
    const result = this.receive(sessionUri, {
      start: 0,
      end: bytes.length - 1,
      total: bytes.length,
    });
    if (result.status === 201)
      return { ok: true, state: "complete", videoId: result.videoId };
    if (result.status === 308)
      return { ok: true, state: "incomplete", received: result.received };
    if (result.status === 404) return { ok: true, state: "expired" };
    return { ok: false, code: "rejected_400", retryable: false };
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

  /** Live broadcasts are videos too. */
  protected hasBroadcast(id: string): boolean {
    return this.broadcasts.has(id);
  }

  // ------------------------------------------------------------ live (Phase 34)

  streams: LiveStream[] = [
    { id: "mockstream-obs-1080p", title: "OBS 1080p", status: "ready" },
  ];
  readonly broadcasts = new Map<
    string,
    BroadcastInfo & { description: string }
  >();
  /** Tests: YouTube accepts the bind call but leaves the broadcast unbound. */
  bindSilentlyFails = false;

  async listStreams(accessToken: string) {
    const planned = this.plan("listStreams");
    if (planned) return planned;
    if (!this.tokenOk(accessToken))
      return { ok: false as const, code: "unauthorised", retryable: false };
    return { ok: true as const, streams: [...this.streams] };
  }

  async insertBroadcast(accessToken: string, input: BroadcastInput) {
    const planned = this.plan("insertBroadcast");
    if (planned) return planned;
    if (!this.tokenOk(accessToken))
      return { ok: false as const, code: "unauthorised", retryable: false };
    const id = `b${randomBytes(8).toString("hex")}`.slice(0, 11);
    this.broadcasts.set(id, {
      id,
      title: input.title,
      description: input.description,
      lifeCycleStatus: "created",
      privacy: input.privacy,
      scheduledStartTime: input.scheduledStartTime.toISOString(),
      boundStreamId: null,
      liveChatId: `chat-${id}`,
    });
    return { ok: true as const, broadcastId: id };
  }

  async bindBroadcast(
    accessToken: string,
    broadcastId: string,
    streamId: string,
  ) {
    const planned = this.plan("bindBroadcast");
    if (planned) return planned;
    const b = this.broadcasts.get(broadcastId);
    if (!b || !this.streams.some((s) => s.id === streamId))
      return { ok: false as const, code: "not_found", retryable: false };
    if (!this.bindSilentlyFails) {
      b.boundStreamId = streamId;
      b.lifeCycleStatus = "ready";
    }
    return { ok: true as const };
  }

  async getBroadcast(accessToken: string, broadcastId: string) {
    const planned = this.plan("getBroadcast");
    if (planned) return planned;
    if (!this.tokenOk(accessToken))
      return { ok: false as const, code: "unauthorised", retryable: false };
    const b = this.broadcasts.get(broadcastId);
    if (!b) return { ok: true as const, broadcast: null };
    const { description, ...info } = b;
    void description;
    return { ok: true as const, broadcast: { ...info } };
  }

  async updateBroadcast(
    accessToken: string,
    broadcastId: string,
    input: BroadcastInput,
  ) {
    const planned = this.plan("updateBroadcast");
    if (planned) return planned;
    const b = this.broadcasts.get(broadcastId);
    if (!b) return { ok: false as const, code: "not_found", retryable: false };
    if (!["created", "ready"].includes(b.lifeCycleStatus))
      return { ok: false as const, code: "rejected_403", retryable: false };
    Object.assign(b, {
      title: input.title,
      description: input.description,
      privacy: input.privacy,
      scheduledStartTime: input.scheduledStartTime.toISOString(),
    });
    return { ok: true as const };
  }

  async deleteBroadcast(accessToken: string, broadcastId: string) {
    const planned = this.plan("deleteBroadcast");
    if (planned) return planned;
    if (!this.broadcasts.delete(broadcastId))
      return { ok: false as const, code: "not_found", retryable: false };
    return { ok: true as const };
  }

  // ------------------------------------------------------------ live chat (Phase 35)

  readonly chats = new Map<
    string,
    { messages: ChatMessage[]; ended: boolean }
  >();
  readonly posted: { liveChatId: string; text: string }[] = [];
  pollingIntervalMillis = 5000;

  /** Tests: a viewer writes in the chat. Returns the message id. */
  say(
    liveChatId: string,
    authorName: string,
    text: string,
    id?: string,
  ): string {
    const chat = this.chats.get(liveChatId) ?? { messages: [], ended: false };
    this.chats.set(liveChatId, chat);
    const messageId = id ?? `msg-${randomUUID()}`;
    chat.messages.push({
      id: messageId,
      authorName,
      text,
      publishedAt: new Date(),
    });
    return messageId;
  }
  endChat(liveChatId: string) {
    const chat = this.chats.get(liveChatId) ?? { messages: [], ended: false };
    chat.ended = true;
    this.chats.set(liveChatId, chat);
  }

  async listChatMessages(
    accessToken: string,
    liveChatId: string,
    pageToken: string | null,
  ): Promise<ChatPage> {
    const planned = this.plan("listChatMessages");
    if (planned) return planned;
    if (!this.tokenOk(accessToken))
      return { ok: false, code: "unauthorised", retryable: false };
    const chat = this.chats.get(liveChatId) ?? { messages: [], ended: false };
    this.chats.set(liveChatId, chat);
    if (chat.ended && pageToken === `p${chat.messages.length}`)
      return { ok: false, code: "chat_ended", retryable: false };
    const from = pageToken ? Number(pageToken.slice(1)) : 0;
    return {
      ok: true,
      messages: chat.messages.slice(from).map((m) => ({ ...m })),
      nextPageToken: `p${chat.messages.length}`,
      pollingIntervalMillis: this.pollingIntervalMillis,
      ended: false,
    };
  }

  async insertChatMessage(
    accessToken: string,
    liveChatId: string,
    text: string,
  ) {
    const planned = this.plan("insertChatMessage");
    if (planned) return planned;
    if (!this.tokenOk(accessToken))
      return { ok: false as const, code: "unauthorised", retryable: false };
    if (this.chats.get(liveChatId)?.ended)
      return { ok: false as const, code: "chat_ended", retryable: false };
    this.posted.push({ liveChatId, text });
    return { ok: true as const, messageId: `posted-${this.posted.length}` };
  }

  // ------------------------------------------------------------ captions (Phase 36)

  readonly captions = new Map<string, (CaptionTrack & { vtt: string })[]>();

  /** Tests and local runs: YouTube has finished captions for a video. */
  addCaptions(
    videoId: string,
    vtt: string,
    options: Partial<CaptionTrack> = {},
  ) {
    const list = this.captions.get(videoId) ?? [];
    list.push({
      id: `cap-${randomUUID()}`,
      language: "en",
      trackKind: "asr",
      status: "serving",
      isDraft: false,
      ...options,
      vtt,
    });
    this.captions.set(videoId, list);
  }

  async listCaptions(accessToken: string, videoId: string) {
    const planned = this.plan("listCaptions");
    if (planned) return planned;
    if (!this.tokenOk(accessToken))
      return { ok: false as const, code: "unauthorised", retryable: false };
    if (!this.videos.has(videoId) && !this.hasBroadcast(videoId))
      return { ok: false as const, code: "not_found", retryable: false };
    return {
      ok: true as const,
      tracks: (this.captions.get(videoId) ?? []).map(
        ({ vtt, ...t }) => (void vtt, t),
      ),
    };
  }

  async downloadCaption(accessToken: string, captionId: string) {
    const planned = this.plan("downloadCaption");
    if (planned) return planned;
    for (const list of this.captions.values()) {
      const track = list.find((t) => t.id === captionId);
      if (track) return { ok: true as const, vtt: track.vtt };
    }
    return { ok: false as const, code: "not_found", retryable: false };
  }
}
