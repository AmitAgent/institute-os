import { getDb } from "@/lib/db";
import { CarryonError, downloadPromo } from "@/modules/ai-carryon";
import { requireApiPermission } from "@/modules/identity-access/context";
import { promoPorts } from "@/modules/promo-sources";
import { redirectTo, refusal } from "../../../responses";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The approved MP4 (Phase 92): checked again at this moment, audited, then a five-minute link to the private file. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ shortId: string }> },
) {
  const result = await requireApiPermission("carryon.manage");
  if (result instanceof Response) return result;
  try {
    return redirectTo(
      await downloadPromo(
        getDb(),
        result.access,
        promoPorts,
        (await params).shortId,
      ),
    );
  } catch (error) {
    if (error instanceof CarryonError) return refusal(error);
    throw error;
  }
}
