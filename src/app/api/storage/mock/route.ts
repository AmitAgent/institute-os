import { NextResponse, type NextRequest } from "next/server";
import { getStorage, MockStorage } from "@/integrations/storage";

/**
 * Serves files from the in-memory development storage, only for a valid, unexpired signed link (Phase 23A.1). With
 * real storage configured this route always answers 404: signed links then point at the bucket.
 */
export async function GET(request: NextRequest) {
  const storage = getStorage();
  if (!(storage instanceof MockStorage))
    return new NextResponse(null, { status: 404 });
  const file = storage.open(request.nextUrl.searchParams);
  if (!file) return new NextResponse("This link has expired.", { status: 403 });
  return new NextResponse(new Uint8Array(file.bytes), {
    headers: {
      "content-type": file.contentType,
      "content-disposition": `attachment; filename="${file.name.replace(/"/g, "")}"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
