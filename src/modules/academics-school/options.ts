import { and, asc, eq, isNull } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import {
  assertCan,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { branchVisibility } from "./shared";

/** A branch-program pair a person may add classes or subjects to, as a form choice. */
export type PairOption = {
  id: string;
  branchName: string;
  programName: string;
  academicModel: "school" | "coaching";
};

/**
 * The branch and program pairs the person works in that can take new structure: neither the pair, its branch nor
 * its program is archived. Classes need a school-style program, so `schoolOnly` leaves coaching out. Needs
 * `academics.read`.
 */
export async function listPairOptions(
  db: Database,
  context: AccessContext,
  options: { schoolOnly?: boolean } = {},
): Promise<PairOption[]> {
  assertCan(context, "academics.read");
  const bp = schema.branchPrograms;
  const rows = await db
    .select({
      id: bp.id,
      branchName: schema.branches.name,
      programName: schema.programs.name,
      academicModel: schema.programs.academicModel,
    })
    .from(bp)
    .innerJoin(
      schema.branches,
      and(
        eq(schema.branches.tenantId, bp.tenantId),
        eq(schema.branches.id, bp.branchId),
      ),
    )
    .innerJoin(
      schema.programs,
      and(
        eq(schema.programs.tenantId, bp.tenantId),
        eq(schema.programs.id, bp.programId),
      ),
    )
    .where(
      and(
        eq(bp.tenantId, context.tenantId),
        branchVisibility(context, bp.branchId),
        isNull(bp.archivedAt),
        isNull(schema.branches.archivedAt),
        isNull(schema.programs.archivedAt),
        options.schoolOnly
          ? eq(schema.programs.academicModel, "school")
          : undefined,
      ),
    )
    .orderBy(asc(schema.branches.name), asc(schema.programs.name));
  return rows as PairOption[];
}
