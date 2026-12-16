import { getYouTubeApi, MockYouTubeApi } from "@/integrations/youtube";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * DEVELOPMENT ONLY: stands in for YouTube's resumable upload address when YOUTUBE_DRIVER=mock (Phase 32), so the
 * browser upload, progress and resume can be tried without Google. Answers like YouTube: 308 with a Range header while
 * incomplete, 201 with the video id when the last byte arrives, 404 for an unknown session. The bytes are counted and
 * dropped. With any other driver (and so always in production, where the mock is refused) this route is 404.
 */
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ sessionId: string }> },
) {
  const api = getYouTubeApi();
  if (!(api instanceof MockYouTubeApi))
    return new Response(null, { status: 404 });
  const { sessionId } = await params;
  const sessionUri = `/${sessionId}`;
  const range = request.headers.get("content-range") ?? "";
  const body = new Uint8Array(await request.arrayBuffer());
  const statusOnly = range.match(/^bytes \*\/(\d+)$/);
  const chunk = range.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
  const session = api.sessions.get(sessionId);
  let result: ReturnType<MockYouTubeApi["receive"]>;
  if (statusOnly) {
    if (!session || session.expired) result = { status: 404 };
    else if (session.videoId)
      result = { status: 201, videoId: session.videoId };
    else result = { status: 308, received: session.received };
  } else if (chunk) {
    const start = Number(chunk[1]);
    const end = Number(chunk[2]);
    if (end - start + 1 !== body.byteLength) result = { status: 400 };
    else
      result = api.receive(sessionUri, {
        start,
        end,
        total: Number(chunk[3]),
      });
  } else result = { status: 400 };
  const headers = {
    "Cache-Control": "no-store",
    "Access-Control-Expose-Headers": "Range",
  };
  if (result.status === 308)
    return new Response(null, {
      status: 308,
      headers: result.received
        ? { ...headers, Range: `bytes=0-${result.received - 1}` }
        : headers,
    });
  if (result.status === 201)
    return Response.json({ id: result.videoId }, { status: 201, headers });
  return new Response(null, { status: result.status, headers });
}
