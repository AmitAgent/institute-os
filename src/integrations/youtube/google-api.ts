import type { Failure } from "./types";
import type {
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
    },
  ) {
    const response = await this.call(UPLOAD, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Length": String(input.sizeBytes),
        "X-Upload-Content-Type": input.contentType,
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
}
