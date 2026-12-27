import { getDb } from "@/lib/db";
import { archiveFileUrl, CarryonError } from "@/modules/ai-carryon";
import { requireApiPermission } from "@/modules/identity-access/context";
import { redirectTo, refusal } from "../../../../responses";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** One kept file of the retired CarryON parts (ADR-0101): a five-minute link, for this institute's files only. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ kind: string; fileId: string }> },
) {
  const result = await requireApiPermission("carryon.read");
  if (result instanceof Response) return result;
  const { kind, fileId } = await params;
  try {
    return redirectTo(
      await archiveFileUrl(getDb(), result.access, kind, fileId),
    );
  } catch (error) {
    if (error instanceof CarryonError) return refusal(error);
    throw error;
  }
}
