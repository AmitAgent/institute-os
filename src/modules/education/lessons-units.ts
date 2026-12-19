import { and, asc, eq, isNull } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";

/** A subject's syllabus units in teaching order (titles only), for pick lists. Callers check access first. */
export async function listSyllabusUnitsOf(
  db: Database,
  tenantId: string,
  subjectId: string,
): Promise<{ id: string; title: string }[]> {
  const unit = schema.syllabusUnits;
  return db
    .select({ id: unit.id, title: unit.title })
    .from(unit)
    .where(
      and(
        eq(unit.tenantId, tenantId),
        eq(unit.subjectId, subjectId),
        isNull(unit.archivedAt),
      ),
    )
    .orderBy(asc(unit.sortOrder), asc(unit.createdAt));
}
