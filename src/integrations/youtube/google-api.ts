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
  VideoList,
  YouTubeApi,
} from "./api";

type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

const API = "https://www.googleapis.com/youtube/v3";
const UPLOAD =
  "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status";
/** YouTube's "Education" category. */
const EDUCATION_CATEGORY = "27";

/** A short code for a failed response: never Google's text. */
export function failureOf(status: number): Failure {
  if (status === 401)
    return { ok: false, code: "unauthorised", retryable: false };
  if (status === 403)
    return { ok: false, code: "forbidden_or_quota", retryable: false };
  if (status === 404) return { ok: false, code: "not_found", retryable: false };
  if (status === 429 || status >= 500)
    return { ok: false, code: "provider_error", retryable: true };
  return { ok: false, code: `rejected_${status}`, retryable: false };
}

/**
 * The YouTube Data API v3 (ADR-0039). Disabled unless YOUTUBE_DRIVER=google; tests pass a fake fetcher. Upload session
 * addresses are treated like tokens: never logged, never put in an error.
 */
export class GoogleYouTubeApi implements YouTubeApi {
  readonly kind = "google" as const;
  constructor(private readonly fetcher: Fetcher = fetch) {}

  protected async call(
    url: string,
    init: RequestInit,
  ): Promise<Response | Failure> {
    try {
      return await this.fetcher(url, {
        ...init,
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      return { ok: false, code: "network", retryable: true };
    }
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
    const response = await this.call(UPLOAD, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Length": String(input.sizeBytes),
        "X-Upload-Content-Type": input.contentType,
        // So the session accepts the browser's cross-origin PUTs (to be confirmed in the manual test, ADR-0039).
        Origin: input.origin,
      },
      body: JSON.stringify({
        snippet: {
          title: input.metadata.title,
          description: input.metadata.description,
          tags: input.metadata.tags,
          categoryId: EDUCATION_CATEGORY,
        },
        status: { privacyStatus: input.metadata.privacy },
      }),
    });
    if (!(response instanceof Response)) return response;
    if (!response.ok) return failureOf(response.status);
    const location = response.headers.get("location");
    if (!location?.startsWith("https://"))
      return { ok: false as const, code: "bad_response", retryable: true };
    return { ok: true as const, sessionUri: location };
  }

  async uploadStatus(
    sessionUri: string,
    sizeBytes: number,
  ): Promise<UploadStatus> {
    const response = await this.call(sessionUri, {
      method: "PUT",
      headers: {
        "Content-Length": "0",
        "Content-Range": `bytes */${sizeBytes}`,
      },
      redirect: "manual",
    });
    if (!(response instanceof Response)) return response;
    if (response.status === 308) {
      const range = response.headers.get("range")?.match(/bytes=0-(\d+)/);
      return {
        ok: true,
        state: "incomplete",
        received: range ? Number(range[1]) + 1 : 0,
      };
    }
    if (response.status === 200 || response.status === 201) {
      const json = (await response.json().catch(() => null)) as {
        id?: unknown;
      } | null;
      return typeof json?.id === "string" && /^[A-Za-z0-9_-]{11}$/.test(json.id)
        ? { ok: true, state: "complete", videoId: json.id }
        : { ok: false, code: "bad_response", retryable: true };
    }
    if (response.status === 404 || response.status === 410)
      return { ok: true, state: "expired" };
    return failureOf(response.status);
  }

  async uploadBytes(
    sessionUri: string,
    bytes: Uint8Array,
  ): Promise<UploadStatus> {
    const response = await this.call(sessionUri, {
      method: "PUT",
      headers: {
        "Content-Length": String(bytes.length),
        "Content-Range": `bytes 0-${bytes.length - 1}/${bytes.length}`,
      },
      body: new Uint8Array(bytes),
      redirect: "manual",
    });
    if (!(response instanceof Response)) return response;
    if (response.status === 200 || response.status === 201) {
      const json = (await response.json().catch(() => null)) as {
        id?: unknown;
      } | null;
      return typeof json?.id === "string" && /^[A-Za-z0-9_-]{11}$/.test(json.id)
        ? { ok: true, state: "complete", videoId: json.id }
        : { ok: false, code: "bad_response", retryable: true };
    }
    // Not all of it arrived: the caller asks for the status and tries again later.
    if (response.status === 308)
      return this.uploadStatus(sessionUri, bytes.length);
    if (response.status === 404 || response.status === 410)
      return { ok: true, state: "expired" };
    return failureOf(response.status);
  }

  async getVideos(accessToken: string, ids: string[]): Promise<VideoList> {
    const wanted = ids.filter((id) => /^[A-Za-z0-9_-]{11}$/.test(id));
    if (wanted.length === 0) return { ok: true, videos: [] };
    const response = await this.call(
      `${API}/videos?part=snippet,status&id=${wanted.slice(0, 50).join(",")}`,
      { method: "GET", headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (!(response instanceof Response)) return response;
    if (!response.ok) return failureOf(response.status);
    const json = (await response.json().catch(() => null)) as {
      items?: {
        id?: unknown;
        snippet?: { channelId?: unknown; title?: unknown };
        status?: {
          privacyStatus?: unknown;
          uploadStatus?: unknown;
          failureReason?: unknown;
          rejectionReason?: unknown;
        };
      }[];
    } | null;
    if (!json) return { ok: false, code: "bad_response", retryable: true };
    const text = (v: unknown) => (typeof v === "string" ? v : "");
    return {
      ok: true,
      videos: (json.items ?? []).flatMap((item) =>
        typeof item.id === "string"
          ? [
              {
                id: item.id,
                channelId: text(item.snippet?.channelId),
                title: text(item.snippet?.title).slice(0, 200),
                privacy: text(item.status?.privacyStatus),
                uploadStatus: text(item.status?.uploadStatus),
                failureReason:
                  text(item.status?.failureReason) ||
                  text(item.status?.rejectionReason) ||
                  null,
              },
            ]
          : [],
      ),
    };
  }

  async setThumbnail(
    accessToken: string,
    videoId: string,
    image: { bytes: Uint8Array; contentType: string },
  ): Promise<{ ok: true } | Failure> {
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId))
      return { ok: false, code: "not_found", retryable: false };
    const response = await this.call(
      `https://www.googleapis.com/upload/youtube/v3/thumbnails/set?uploadType=media&videoId=${videoId}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": image.contentType,
        },
        body: new Uint8Array(image.bytes),
      },
    );
    if (!(response instanceof Response)) return response;
    return response.ok ? { ok: true } : failureOf(response.status);
  }

  private async json<T>(
    url: string,
    accessToken: string,
    init: { method: string; body?: unknown } = { method: "GET" },
  ): Promise<{ ok: true; data: T } | Failure> {
    const response = await this.call(url, {
      method: init.method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
    });
    if (!(response instanceof Response)) return response;
    if (!response.ok) return failureOf(response.status);
    if (response.status === 204) return { ok: true, data: {} as T };
    const data = (await response.json().catch(() => null)) as T | null;
    return data
      ? { ok: true, data }
      : { ok: false, code: "bad_response", retryable: true };
  }

  async listStreams(accessToken: string) {
    const r = await this.json<{
      items?: {
        id?: unknown;
        snippet?: { title?: unknown };
        status?: { streamStatus?: unknown };
      }[];
    }>(
      `${API}/liveStreams?part=snippet,status&mine=true&maxResults=25`,
      accessToken,
    );
    if (!r.ok) return r;
    const streams: LiveStream[] = (r.data.items ?? []).flatMap((s) =>
      typeof s.id === "string"
        ? [
            {
              id: s.id,
              title:
                typeof s.snippet?.title === "string"
                  ? s.snippet.title.slice(0, 200)
                  : s.id,
              status:
                typeof s.status?.streamStatus === "string"
                  ? s.status.streamStatus
                  : "",
            },
          ]
        : [],
    );
    return { ok: true as const, streams };
  }

  private broadcastBody(input: BroadcastInput, id?: string) {
    return {
      ...(id ? { id } : {}),
      snippet: {
        title: input.title,
        description: input.description,
        scheduledStartTime: input.scheduledStartTime.toISOString(),
      },
      status: { privacyStatus: input.privacy, selfDeclaredMadeForKids: false },
      // The teacher starts and stops streaming in OBS; YouTube follows the stream (ADR-0041).
      contentDetails: {
        enableAutoStart: true,
        enableAutoStop: true,
        monitorStream: { enableMonitorStream: false },
      },
    };
  }

  async insertBroadcast(accessToken: string, input: BroadcastInput) {
    const r = await this.json<{ id?: unknown }>(
      `${API}/liveBroadcasts?part=snippet,status,contentDetails`,
      accessToken,
      { method: "POST", body: this.broadcastBody(input) },
    );
    if (!r.ok) return r;
    return typeof r.data.id === "string" &&
      /^[A-Za-z0-9_-]{11}$/.test(r.data.id)
      ? { ok: true as const, broadcastId: r.data.id }
      : { ok: false as const, code: "bad_response", retryable: false };
  }

  async bindBroadcast(
    accessToken: string,
    broadcastId: string,
    streamId: string,
  ) {
    const r = await this.json(
      `${API}/liveBroadcasts/bind?part=id,contentDetails&id=${encodeURIComponent(broadcastId)}&streamId=${encodeURIComponent(streamId)}`,
      accessToken,
      { method: "POST" },
    );
    return r.ok ? { ok: true as const } : r;
  }

  async getBroadcast(accessToken: string, broadcastId: string) {
    const r = await this.json<{
      items?: {
        id?: unknown;
        snippet?: {
          title?: unknown;
          scheduledStartTime?: unknown;
          liveChatId?: unknown;
        };
        status?: { lifeCycleStatus?: unknown; privacyStatus?: unknown };
        contentDetails?: { boundStreamId?: unknown };
      }[];
    }>(
      `${API}/liveBroadcasts?part=snippet,status,contentDetails&id=${encodeURIComponent(broadcastId)}`,
      accessToken,
    );
    if (!r.ok) return r;
    const item = (r.data.items ?? []).find((i) => i.id === broadcastId);
    const text = (v: unknown) => (typeof v === "string" && v ? v : null);
    const broadcast: BroadcastInfo | null = item
      ? {
          id: broadcastId,
          title: (text(item.snippet?.title) ?? "").slice(0, 200),
          lifeCycleStatus: text(item.status?.lifeCycleStatus) ?? "",
          privacy: text(item.status?.privacyStatus) ?? "",
          scheduledStartTime: text(item.snippet?.scheduledStartTime),
          boundStreamId: text(item.contentDetails?.boundStreamId),
          liveChatId: text(item.snippet?.liveChatId),
        }
      : null;
    return { ok: true as const, broadcast };
  }

  async updateBroadcast(
    accessToken: string,
    broadcastId: string,
    input: BroadcastInput,
  ) {
    const r = await this.json(
      `${API}/liveBroadcasts?part=snippet,status,contentDetails`,
      accessToken,
      { method: "PUT", body: this.broadcastBody(input, broadcastId) },
    );
    return r.ok ? { ok: true as const } : r;
  }

  async deleteBroadcast(accessToken: string, broadcastId: string) {
    const r = await this.json(
      `${API}/liveBroadcasts?id=${encodeURIComponent(broadcastId)}`,
      accessToken,
      { method: "DELETE" },
    );
    return r.ok ? { ok: true as const } : r;
  }

  /** Live chat errors carry a reason that matters: an ended chat is not a failure to retry. */
  private async chatFailure(response: Response): Promise<Failure> {
    const json = (await response.json().catch(() => null)) as {
      error?: { errors?: { reason?: unknown }[] };
    } | null;
    const reason = json?.error?.errors?.[0]?.reason;
    if (
      reason === "liveChatEnded" ||
      reason === "liveChatDisabled" ||
      reason === "liveChatNotFound" ||
      response.status === 404
    )
      return { ok: false, code: "chat_ended", retryable: false };
    if (reason === "rateLimitExceeded")
      return { ok: false, code: "rate_limited", retryable: true };
    return failureOf(response.status);
  }

  async listChatMessages(
    accessToken: string,
    liveChatId: string,
    pageToken: string | null,
  ): Promise<ChatPage> {
    const url = new URL(`${API}/liveChat/messages`);
    url.searchParams.set("liveChatId", liveChatId);
    url.searchParams.set("part", "snippet,authorDetails");
    url.searchParams.set("maxResults", "200");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const response = await this.call(url.toString(), {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!(response instanceof Response)) return response;
    if (!response.ok) return this.chatFailure(response);
    const json = (await response.json().catch(() => null)) as {
      nextPageToken?: unknown;
      pollingIntervalMillis?: unknown;
      offlineAt?: unknown;
      items?: {
        id?: unknown;
        snippet?: {
          type?: unknown;
          publishedAt?: unknown;
          displayMessage?: unknown;
          textMessageDetails?: { messageText?: unknown };
        };
        authorDetails?: { displayName?: unknown; isChatOwner?: unknown };
      }[];
    } | null;
    if (!json) return { ok: false, code: "bad_response", retryable: true };
    const messages: ChatMessage[] = (json.items ?? []).flatMap((item) => {
      const text =
        item.snippet?.textMessageDetails?.messageText ??
        item.snippet?.displayMessage;
      if (
        typeof item.id !== "string" ||
        item.snippet?.type !== "textMessageEvent" ||
        typeof text !== "string" ||
        item.authorDetails?.isChatOwner === true
      )
        return [];
      const published = new Date(String(item.snippet?.publishedAt ?? ""));
      return [
        {
          id: item.id.slice(0, 200),
          authorName:
            typeof item.authorDetails?.displayName === "string"
              ? item.authorDetails.displayName.slice(0, 100)
              : "",
          text: text.slice(0, 800),
          publishedAt: Number.isNaN(published.getTime())
            ? new Date()
            : published,
        },
      ];
    });
    const interval = Number(json.pollingIntervalMillis);
    return {
      ok: true,
      messages,
      nextPageToken:
        typeof json.nextPageToken === "string" ? json.nextPageToken : null,
      pollingIntervalMillis:
        Number.isFinite(interval) && interval > 0 ? interval : 10_000,
      ended: typeof json.offlineAt === "string",
    };
  }

  async insertChatMessage(
    accessToken: string,
    liveChatId: string,
    text: string,
  ) {
    const response = await this.call(`${API}/liveChat/messages?part=snippet`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        snippet: {
          liveChatId,
          type: "textMessageEvent",
          textMessageDetails: { messageText: text },
        },
      }),
    });
    if (!(response instanceof Response)) return response;
    if (!response.ok) return this.chatFailure(response);
    const json = (await response.json().catch(() => null)) as {
      id?: unknown;
    } | null;
    return typeof json?.id === "string"
      ? { ok: true as const, messageId: json.id.slice(0, 200) }
      : { ok: false as const, code: "bad_response", retryable: false };
  }

  async listCaptions(accessToken: string, videoId: string) {
    const r = await this.json<{
      items?: {
        id?: unknown;
        snippet?: {
          language?: unknown;
          trackKind?: unknown;
          status?: unknown;
          isDraft?: unknown;
        };
      }[];
    }>(
      `${API}/captions?part=snippet&videoId=${encodeURIComponent(videoId)}`,
      accessToken,
    );
    if (!r.ok) return r;
    const tracks: CaptionTrack[] = (r.data.items ?? []).flatMap((i) =>
      typeof i.id === "string"
        ? [
            {
              id: i.id.slice(0, 200),
              language: String(i.snippet?.language ?? "").slice(0, 20),
              trackKind: String(i.snippet?.trackKind ?? "").toLowerCase(),
              status: String(i.snippet?.status ?? ""),
              isDraft: i.snippet?.isDraft === true,
            },
          ]
        : [],
    );
    return { ok: true as const, tracks };
  }

  async downloadCaption(accessToken: string, captionId: string) {
    const response = await this.call(
      `${API}/captions/${encodeURIComponent(captionId)}?tfmt=vtt`,
      { method: "GET", headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (!(response instanceof Response)) return response;
    if (!response.ok) return failureOf(response.status);
    const vtt = await response.text().catch(() => null);
    if (vtt === null || vtt.length > 5_000_000)
      return { ok: false as const, code: "bad_response", retryable: false };
    return { ok: true as const, vtt };
  }
}
