import { NextResponse, type NextRequest } from "next/server";
import { getStorage, MockStorage } from "@/integrations/storage";

/**
 * Accepts a PUT to a signed upload link of the in-memory development storage (Phase 37: recordings and rendered
 * Shorts). With real storage configured this route always answers 404: signed links then point at the bucket.
 * Development only; files live in this process's memory.
 */
const MAX_BYTES = 2 * 1024 * 1024 * 1024;

export async function PUT(request: NextRequest) {
  const storage = getStorage();
  if (!(storage instanceof MockStorage))
    return new NextResponse(null, { status: 404 });
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_BYTES) return new NextResponse(null, { status: 413 });
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > MAX_BYTES) return new NextResponse(null, { status: 413 });
  return storage.receive(request.nextUrl.searchParams, bytes)
    ? new NextResponse(null, { status: 200 })
    : new NextResponse("This link has expired.", { status: 403 });
}
