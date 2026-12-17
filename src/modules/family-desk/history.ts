import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import {
  assertCan,
  can,
  hasAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { listFamilyRequests, type FamilyRequestSummary } from "./requests";

/**
 * Communication history for one family (Phase 46, ADR-0053), for staff who may read guardians. It brings together
 * what the family raised (requests in my branches, with `complaints.read`) and what the institute sent them
 * (notification deliveries: event, channel, status and time, with `messages.read`). Message text and phone numbers
 * are not repeated here; each line links to its record. Like guardian records themselves (ADR-0010), it needs all-branch
 * scope.
 */
export type FamilyDelivery = {
  event: string;
  channel: string;
  status: string;
  errorCode: string | null;
  createdAt: Date;
};

export type FamilyHistory = {
  guardianId: string;
  guardianName: string;
  /** Children on an active link, for raising a request about one of them. */
  children: { studentId: string; name: string }[];
  requests: FamilyRequestSummary[] | null;
  deliveries: FamilyDelivery[] | null;
};

export async function familyHistory(
  db: Database,
  context: AccessContext,
  guardianId: string,
): Promise<FamilyHistory | null> {
  assertCan(context, "guardians.read");
  if (!z.uuid().safeParse(guardianId).success || !hasAllBranches(context))
    return null;
  const [guardian] = await db
    .select({ id: schema.guardians.id, fullName: schema.guardians.fullName })
    .from(schema.guardians)
    .where(
      and(
        eq(schema.guardians.tenantId, context.tenantId),
        eq(schema.guardians.id, guardianId),
      ),
    );
  if (!guardian) return null;
  const nd = schema.notificationDeliveries;
  const sg = schema.studentGuardians;
  const children = await db
    .select({ studentId: schema.students.id, name: schema.students.fullName })
    .from(sg)
    .innerJoin(
      schema.students,
      and(
        eq(schema.students.tenantId, sg.tenantId),
        eq(schema.students.id, sg.studentId),
      ),
    )
    .where(
      and(
        eq(sg.tenantId, context.tenantId),
        eq(sg.guardianId, guardian.id),
        eq(sg.accessStatus, "active"),
      ),
    );
  return {
    guardianId: guardian.id,
    guardianName: guardian.fullName,
    children,
    requests: can(context, "complaints.read")
      ? await listFamilyRequests(db, context, { guardianId: guardian.id })
      : null,
    deliveries: can(context, "messages.read")
      ? await db
          .select({
            event: nd.event,
            channel: nd.channel,
            status: nd.status,
            errorCode: nd.errorCode,
            createdAt: nd.createdAt,
          })
          .from(nd)
          .where(
            and(
              eq(nd.tenantId, context.tenantId),
              eq(nd.guardianId, guardian.id),
            ),
          )
          .orderBy(desc(nd.createdAt))
          .limit(100)
      : null,
  };
}
