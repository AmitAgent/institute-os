import { describe, expect, it } from "vitest";
import { GoogleYouTubeApi } from "@/integrations/youtube/google-api";

type Seen = { url: string; init: RequestInit };
function fake(responses: Response[]) {
  const seen: Seen[] = [];
  const fetcher = async (url: string, init: RequestInit) => {
    seen.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error("network");
    return next;
  };
  return { seen, api: new GoogleYouTubeApi(fetcher) };
}
const meta = {
  title: "T",
  description: "D",
  tags: ["a"],
  privacy: "private" as const,
};

describe("GoogleYouTubeApi uploads", () => {
  it("opens a resumable session with the metadata, size and type", async () => {
    const { seen, api } = fake([
      new Response(null, {
        status: 200,
        headers: { location: "https://upload.example/s1" },
      }),
    ]);
    const r = await api.startUpload("tok", {
      metadata: meta,
      sizeBytes: 5,
      contentType: "video/mp4",
    });
    expect(r).toEqual({ ok: true, sessionUri: "https://upload.example/s1" });
    const headers = seen[0]!.init.headers as Record<string, string>;
    expect(seen[0]!.url).toContain("uploadType=resumable");
    expect(headers["X-Upload-Content-Length"]).toBe("5");
    expect(JSON.parse(String(seen[0]!.init.body))).toMatchObject({
      snippet: { title: "T", categoryId: "27" },
      status: { privacyStatus: "private" },
    });
  });
  it("maps failures to codes without Google's text", async () => {
    const { api } = fake([new Response("secret detail", { status: 403 })]);
    expect(
      await api.startUpload("tok", {
        metadata: meta,
        sizeBytes: 5,
        contentType: "video/mp4",
      }),
    ).toEqual({ ok: false, code: "forbidden_or_quota", retryable: false });
    const { api: down } = fake([]);
    expect((await down.uploadStatus("https://u/s", 5)).ok).toBe(false);
  });
  it("reads upload status: incomplete, complete, expired", async () => {
    const { seen, api } = fake([
      new Response(null, { status: 308, headers: { range: "bytes=0-999" } }),
      new Response(null, { status: 308 }),
      Response.json({ id: "abcdefghijk" }, { status: 201 }),
      new Response(null, { status: 404 }),
    ]);
    expect(await api.uploadStatus("https://u/s", 5000)).toEqual({
      ok: true,
      state: "incomplete",
      received: 1000,
    });
    expect(
      (seen[0]!.init.headers as Record<string, string>)["Content-Range"],
    ).toBe("bytes */5000");
    expect(await api.uploadStatus("https://u/s", 5000)).toEqual({
      ok: true,
      state: "incomplete",
      received: 0,
    });
    expect(await api.uploadStatus("https://u/s", 5000)).toEqual({
      ok: true,
      state: "complete",
      videoId: "abcdefghijk",
    });
    expect(await api.uploadStatus("https://u/s", 5000)).toEqual({
      ok: true,
      state: "expired",
    });
  });
  it("lists videos with channel and status", async () => {
    const { api } = fake([
      Response.json({
        items: [
          {
            id: "abcdefghijk",
            snippet: { channelId: "UCx", title: "V" },
            status: { privacyStatus: "private", uploadStatus: "processed" },
          },
        ],
      }),
    ]);
    expect(await api.getVideos("tok", ["abcdefghijk", "bad id"])).toEqual({
      ok: true,
      videos: [
        {
          id: "abcdefghijk",
          channelId: "UCx",
          title: "V",
          privacy: "private",
          uploadStatus: "processed",
          failureReason: null,
        },
      ],
    });
  });
});
