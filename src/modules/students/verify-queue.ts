import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import type { GuardianRelationship } from "@/lib/db/schema/students";
import { messages } from "@/lib/messages";
import { writeAuditLogs } from "@/modules/audit";
import {
  assertCanAcrossAllBranches,
  can,
  hasAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { formatDateOfBirth, RELATIONSHIP_LABELS } from "./format";
import { normalisePage } from "./shared";
import {
  currentGroupsOf,
  phoneSearchDigits,
  type CurrentGroup,
} from "./student-list";
import { parseSearch, verificationMethodSchema } from "./validators";

/**
 * Verifying many guardians at once (Phase 109, ADR-0105), above all after an import. It does exactly what "Verify link"
 * on a student's page does (./links), for each ticked link, under the same permission, with one activity log entry each.
 *
 * Only links that were never verified and are not revoked are here: verifying a revoked link gives access back, and
 * that stays a decision about one person. Nothing is sent, no login is made, and consent is not touched.
 */
const VERIFY_PAGE_SIZE = 50;
/** The filter value for students who are in no class or batch now. */
export const NO_GROUP = "none";

export const canVerifyGuardians = (context: AccessContext): boolean =>
  can(context, "guardians.verify") && hasAllBranches(context);

export type VerifyQuery = {
  /** A section or batch id, or `NO_GROUP`. */
  group?: string;
  /** The day the guardian was added, `YYYY-MM-DD` in the institute's time zone. */
  added?: string;
  search?: string;
  page?: number;
};
export type Choice = { value: string; label: string; count: number };
export type VerifyRow = {
  linkId: string;
  guardianId: string;
  studentId: string;
  studentName: string;
  groups: string[];
  guardianName: string;
  phone: string;
  relation: string;
  addedOn: string;
};
export type VerifyQueue = {
  rows: VerifyRow[];
  /** How many match the filters, on all pages. */
  total: number;
  /** How many are waiting in all. */
  waiting: number;
  page: number;
  pages: number;
  groups: Choice[];
  days: Choice[];
};

const l = schema.studentGuardians;
const waitingLinks = (tenantId: string) =>
  and(
    eq(l.tenantId, tenantId),
    eq(l.verificationStatus, "unverified"),
    eq(l.accessStatus, "active"),
  );

/** For the link on other pages: 0 for anyone who may not verify. */
export async function countUnverifiedGuardians(
  db: Database,
  context: AccessContext,
): Promise<number> {
  if (!canVerifyGuardians(context)) return 0;
  return db.$count(l, waitingLinks(context.tenantId));
}

const digitsOf = (text: string) => text.replace(/\D/g, "");

/** For the access list (./guardian-access) too. Counts how many rows carry each value, in the order the values are first met. */
export function tally(values: { value: string; label: string }[]): Choice[] {
  const found = new Map<string, Choice>();
  for (const { value, label } of values) {
    const choice = found.get(value);
    if (choice) choice.count += 1;
    else found.set(value, { value, label, count: 1 });
  }
  return [...found.values()];
}

/** Names of classes and batches for a filter. Two branches can each have a "5 A": then the branch is part of the name. */
export function groupLabels(groups: CurrentGroup[]) {
  const idsByLabel = new Map<string, Set<string>>();
  for (const x of groups)
    idsByLabel.set(x.label, (idsByLabel.get(x.label) ?? new Set()).add(x.id));
  return (x: CurrentGroup): string =>
    idsByLabel.get(x.label)!.size > 1
      ? `${x.label} (${x.branchName})`
      : x.label;
}

export async function listUnverifiedGuardians(
  db: Database,
  context: AccessContext,
  query: VerifyQuery = {},
): Promise<VerifyQueue> {
  assertCanAcrossAllBranches(context, "guardians.verify");
  const { tenantId } = context;
  const g = schema.guardians;
  const s = schema.students;
  const t = schema.tenantSettings;
  const [links, groups] = await Promise.all([
    db
      .select({
        linkId: l.id,
        guardianId: l.guardianId,
        studentId: l.studentId,
        studentName: s.fullName,
        guardianName: g.fullName,
        phone: g.phone,
        relation: l.relationshipType,
        day: sql<string>`to_char(${l.createdAt} at time zone coalesce(${t.timezone}, 'Asia/Kolkata'), 'YYYY-MM-DD')`,
      })
      .from(l)
      .innerJoin(g, and(eq(g.tenantId, l.tenantId), eq(g.id, l.guardianId)))
      .innerJoin(s, and(eq(s.tenantId, l.tenantId), eq(s.id, l.studentId)))
      .leftJoin(t, eq(t.tenantId, l.tenantId))
      .where(waitingLinks(tenantId))
      .orderBy(asc(s.fullName), asc(s.id), asc(l.createdAt), asc(l.id)),
    currentGroupsOf(
      db,
      context,
      sql`(select ${l.studentId} from ${l} where ${waitingLinks(tenantId)})`,
    ),
  ]);
  const byStudent = new Map<string, typeof groups>();
  for (const group of groups)
    byStudent.set(group.studentId, [
      ...(byStudent.get(group.studentId) ?? []),
      group,
    ]);
  const groupsOf = (studentId: string) => byStudent.get(studentId) ?? [];

  const search = parseSearch(query.search);
  const words = search?.toLowerCase();
  const digits = phoneSearchDigits(search);
  const found = links.filter((link) => {
    const mine = groupsOf(link.studentId);
    return (
      (!query.added || link.day === query.added) &&
      (!query.group ||
        (query.group === NO_GROUP
          ? mine.length === 0
          : mine.some((x) => x.id === query.group))) &&
      (!words ||
        link.studentName.toLowerCase().includes(words) ||
        link.guardianName.toLowerCase().includes(words) ||
        (digits !== null && digitsOf(link.phone).includes(digits)))
    );
  });
  const pages = Math.max(1, Math.ceil(found.length / VERIFY_PAGE_SIZE));
  const page = Math.min(normalisePage(query.page), pages);

  const linksOf = new Map<string, number>();
  for (const link of links)
    linksOf.set(link.studentId, (linksOf.get(link.studentId) ?? 0) + 1);
  const labelOf = groupLabels(groups);
  const choices = tally(
    groups.flatMap((x) =>
      Array.from({ length: linksOf.get(x.studentId) ?? 0 }, () => ({
        value: x.id,
        label: labelOf(x),
      })),
    ),
  );
  const without = links.filter((x) => groupsOf(x.studentId).length === 0);
  return {
    rows: found
      .slice((page - 1) * VERIFY_PAGE_SIZE, page * VERIFY_PAGE_SIZE)
      .map(({ day, relation, ...link }) => ({
        ...link,
        groups: groupsOf(link.studentId).map((x) => x.label),
        relation: RELATIONSHIP_LABELS[relation as GuardianRelationship],
        addedOn: formatDateOfBirth(day),
      })),
    total: found.length,
    waiting: links.length,
    page,
    pages,
    groups: [
      ...choices,
      ...(without.length > 0
        ? [
            {
              value: NO_GROUP,
              label: messages.students.noGroup,
              count: without.length,
            },
          ]
        : []),
    ],
    days: tally(
      links.map((x) => ({ value: x.day, label: formatDateOfBirth(x.day) })),
    ).sort((a, b) => b.value.localeCompare(a.value)),
  };
}

/** No more than one page can be ticked. */
const linkIdsSchema = z.array(z.uuid()).min(1).max(VERIFY_PAGE_SIZE);

/**
 * Verifies the ticked links in one transaction. A link that somebody verified, revoked or unlinked in the meantime is
 * left as it is and not counted, and so is one of another institute.
 */
export async function verifyLinks(
  db: Database,
  context: AccessContext,
  linkIds: string[],
  method: string,
): Promise<{ verified: number }> {
  assertCanAcrossAllBranches(context, "guardians.verify");
  const chosen = verificationMethodSchema.parse(method);
  const ids = [...new Set(linkIdsSchema.parse(linkIds))];
  return db.transaction(async (tx) => {
    const waiting = await tx
      .select({ id: l.id })
      .from(l)
      .where(and(waitingLinks(context.tenantId), inArray(l.id, ids)))
      .orderBy(asc(l.id))
      .for("update");
    if (waiting.length === 0) return { verified: 0 };
    await tx
      .update(l)
      .set({
        verificationStatus: "verified",
        verificationMethod: chosen,
        verifiedByUserId: context.userId,
        verifiedAt: new Date(),
      })
      .where(
        and(
          eq(l.tenantId, context.tenantId),
          inArray(
            l.id,
            waiting.map((x) => x.id),
          ),
        ),
      );
    await writeAuditLogs(
      tx,
      waiting.map(({ id }) => ({
        tenantId: context.tenantId,
        actorUserId: context.userId,
        source: "app" as const,
        action: "student_guardian.verified",
        resourceType: "student_guardian",
        resourceId: id,
        previousValues: {
          verificationStatus: "unverified",
          accessStatus: "active",
        },
        newValues: {
          verificationStatus: "verified",
          accessStatus: "active",
          method: chosen,
          together: waiting.length,
        },
        requestId: context.requestId ?? null,
      })),
    );
    return { verified: waiting.length };
  });
}
