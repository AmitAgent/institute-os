import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import {
  GUARDIAN_ACCESS_AREAS,
  type GuardianAccessArea,
} from "@/lib/db/schema/students";
import { messages } from "@/lib/messages";
import { safeErrorSummary } from "@/modules/admissions/safe-log";
import { writeAuditLog, writeAuditLogs } from "@/modules/audit";
import {
  assertCanAcrossAllBranches,
  can,
  hasAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import type { PortalInviter } from "@/modules/identity-access/users";
import { formatDateOfBirth } from "./format";
import {
  createGuardianPortalAccess,
  GuardianAlreadyHasPortalError,
  GuardianNotVerifiedError,
  PortalAccountUnavailableError,
  type PortalAccounts,
} from "./portal-access";
import { normalisePage } from "./shared";
import { currentGroupsOf, phoneSearchDigits } from "./student-list";
import { parseSearch } from "./validators";
import { groupLabels, NO_GROUP, tally, type Choice } from "./verify-queue";

/**
 * What comes after verifying (Phase 112, ADR-0107), for many VERIFIED guardians at once: a parent login, the invitation,
 * and a record that they agreed to messages. Three separate steps, each asked for and confirmed; none follows from
 * another, from an import or from verifying. All need `guardians.onboard`, which only the owner has unless they give it.
 */
const PAGE_SIZE = 50;
const NEEDED = [
  "guardians.onboard",
  "guardians.portal",
  "guardians.manage",
] as const;

export const canOnboardGuardians = (context: AccessContext): boolean =>
  NEEDED.every((key) => can(context, key)) && hasAllBranches(context);
const assertCanOnboard = (context: AccessContext) => {
  for (const key of NEEDED) assertCanAcrossAllBranches(context, key);
};

export type LoginState =
  "none" | "no_email" | "shared_email" | "waiting" | "invited";
/** `stopped`: permission was there once and was taken back, so only the student's page can give it again. */
export type MessageState = "yes" | "no" | "stopped";
export type AccessStatus =
  "no_login" | "waiting" | "invited" | "no_email" | "no_messages";
export type AccessQuery = {
  status?: string;
  group?: string;
  added?: string;
  search?: string;
  page?: number;
};
export type AccessRow = {
  guardianId: string;
  name: string;
  phone: string;
  email: string | null;
  students: { id: string; name: string; groups: string[] }[];
  login: LoginState;
  messages: MessageState;
  /** What this guardian may see of at least one child. */
  areas: GuardianAccessArea[];
  /** There is a child of whom they may see nothing. */
  needsAreas: boolean;
};
export type AccessList = {
  rows: AccessRow[];
  total: number;
  page: number;
  pages: number;
  groups: Choice[];
  days: Choice[];
};

const l = schema.studentGuardians;
const g = schema.guardians;
const s = schema.students;
const log = schema.auditLogs;

const verifiedLinks = (tenantId: string) =>
  and(
    eq(l.tenantId, tenantId),
    eq(l.verificationStatus, "verified"),
    eq(l.accessStatus, "active"),
  );

/**
 * True for a login made in bulk whose invitation has not gone out. The activity log is the record of both: a login made
 * on the guardian's own page sends its email at once and has no `invite: later`.
 */
const inviteWaiting = sql<boolean>`coalesce((
  select ${log.action} = 'guardian.portal_access_created' and ${log.newValues}->>'invite' = 'later'
  from ${log}
  where ${log.tenantId} = ${g.tenantId} and ${log.resourceType} = 'guardian' and ${log.resourceId} = ${g.id}::text
    and ${log.action} in ('guardian.portal_access_created', 'guardian.portal_invited')
  order by ${log.createdAt} desc, (${log.action} = 'guardian.portal_invited') desc
  limit 1), false)`;

/** Message permission starts off, so a link that is off and was ever switched, or revoked, had it taken back. */
const permissionTakenBack = sql<boolean>`(not ${l.mayReceiveMessages} and exists (
  select 1 from ${log}
  where ${log.tenantId} = ${l.tenantId} and ${log.resourceType} = 'student_guardian' and ${log.resourceId} = ${l.id}::text
    and (${log.action} = 'student_guardian.revoked'
      or (${log.action} = 'student_guardian.updated' and ${log.newValues}->'changedFields' @> '["mayReceiveMessages"]'::jsonb))))`;

const STATUS: Record<AccessStatus, (row: AccessRow) => boolean> = {
  no_login: (row) => row.login === "none",
  waiting: (row) => row.login === "waiting",
  invited: (row) => row.login === "invited",
  no_email: (row) => row.login === "no_email" || row.login === "shared_email",
  no_messages: (row) => row.messages === "no",
};

export async function listGuardianAccess(
  db: Database,
  context: AccessContext,
  query: AccessQuery = {},
): Promise<AccessList> {
  assertCanOnboard(context);
  const { tenantId } = context;
  const t = schema.tenantSettings;
  const m = schema.tenantMemberships;
  const u = schema.users;
  const [links, groups] = await Promise.all([
    db
      .select({
        guardianId: g.id,
        name: g.fullName,
        phone: g.phone,
        email: sql<string | null>`coalesce(${u.email}, ${g.email})`,
        hasLogin: sql<boolean>`${g.membershipId} is not null`,
        waiting: inviteWaiting,
        shared: sql<boolean>`(${g.email} is not null and exists (
          select 1 from guardians o where o.tenant_id = ${g.tenantId} and o.email = ${g.email} and o.id <> ${g.id}))`,
        studentId: s.id,
        studentName: s.fullName,
        areas: l.permittedAccess,
        mayReceive: l.mayReceiveMessages,
        takenBack: permissionTakenBack,
        day: sql<string>`to_char(${l.createdAt} at time zone coalesce(${t.timezone}, 'Asia/Kolkata'), 'YYYY-MM-DD')`,
      })
      .from(l)
      .innerJoin(g, and(eq(g.tenantId, l.tenantId), eq(g.id, l.guardianId)))
      .innerJoin(s, and(eq(s.tenantId, l.tenantId), eq(s.id, l.studentId)))
      .leftJoin(m, and(eq(m.tenantId, g.tenantId), eq(m.id, g.membershipId)))
      .leftJoin(u, eq(u.id, m.userId))
      .leftJoin(t, eq(t.tenantId, l.tenantId))
      .where(verifiedLinks(tenantId))
      .orderBy(asc(g.fullName), asc(g.id), asc(s.fullName), asc(s.id)),
    currentGroupsOf(
      db,
      context,
      sql`(select ${l.studentId} from ${l} where ${verifiedLinks(tenantId)})`,
    ),
  ]);
  const byStudent = Map.groupBy(groups, (x) => x.studentId);
  const groupsOf = (id: string) => byStudent.get(id) ?? [];
  const labelOf = groupLabels(groups);

  const guardians = [...Map.groupBy(links, (x) => x.guardianId).values()].map(
    (mine) => {
      const first = mine[0]!;
      const row: AccessRow = {
        guardianId: first.guardianId,
        name: first.name,
        phone: first.phone,
        email: first.email,
        students: mine.map((x) => ({
          id: x.studentId,
          name: x.studentName,
          groups: groupsOf(x.studentId).map((y) => y.label),
        })),
        login: first.hasLogin
          ? first.waiting
            ? "waiting"
            : "invited"
          : !first.email
            ? "no_email"
            : first.shared
              ? "shared_email"
              : "none",
        messages: mine.some((x) => !x.mayReceive && !x.takenBack)
          ? "no"
          : mine.some((x) => x.takenBack)
            ? "stopped"
            : "yes",
        areas: GUARDIAN_ACCESS_AREAS.filter((area) =>
          mine.some((x) => (x.areas as string[]).includes(area)),
        ),
        needsAreas: mine.some((x) => x.areas.length === 0),
      };
      const theirGroups = new Map(
        mine.flatMap((x) =>
          groupsOf(x.studentId).map((y) => [y.id, labelOf(y)] as const),
        ),
      );
      if (mine.some((x) => groupsOf(x.studentId).length === 0))
        theirGroups.set(NO_GROUP, messages.students.noGroup);
      return {
        row,
        groups: theirGroups,
        days: new Set(mine.map((x) => x.day)),
      };
    },
  );

  const search = parseSearch(query.search);
  const words = search?.toLowerCase();
  const digits = phoneSearchDigits(search);
  const status = Object.hasOwn(STATUS, query.status ?? "")
    ? STATUS[query.status as AccessStatus]
    : null;
  const found = guardians.filter(
    ({ row, groups: theirs, days }) =>
      (!status || status(row)) &&
      (!query.group || theirs.has(query.group)) &&
      (!query.added || days.has(query.added)) &&
      (!words ||
        row.name.toLowerCase().includes(words) ||
        row.students.some((x) => x.name.toLowerCase().includes(words)) ||
        (digits !== null && row.phone.replace(/\D/g, "").includes(digits))),
  );
  const pages = Math.max(1, Math.ceil(found.length / PAGE_SIZE));
  const page = Math.min(normalisePage(query.page), pages);
  // The order of `groups` is that of the school: classes first, then batches.
  const order = new Map(
    [...groups.map((x) => x.id), NO_GROUP]
      .map((id, i) => [id, i] as const)
      .reverse(),
  );
  return {
    rows: found
      .slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
      .map((x) => x.row),
    total: found.length,
    page,
    pages,
    groups: tally(
      guardians.flatMap((x) =>
        [...x.groups].map(([value, label]) => ({ value, label })),
      ),
    ).sort((a, b) => order.get(a.value)! - order.get(b.value)!),
    days: tally(
      guardians.flatMap((x) =>
        [...x.days].map((day) => ({
          value: day,
          label: formatDateOfBirth(day),
        })),
      ),
    ).sort((a, b) => b.value.localeCompare(a.value)),
  };
}

/** No more than one page can be ticked. */
const idsSchema = z
  .array(z.uuid())
  .min(1)
  .max(PAGE_SIZE)
  .transform((ids) => [...new Set(ids)]);
const areasSchema = z
  .array(z.enum(GUARDIAN_ACCESS_AREAS))
  .transform((areas) => GUARDIAN_ACCESS_AREAS.filter((a) => areas.includes(a)));

export type SkipReason = keyof typeof messages.guardianAccess.reasons;
export type LoginsResult = {
  created: number;
  skipped: { name: string; reason: SkipReason }[];
};

/**
 * Makes a parent login for each ticked guardian from the email recorded for them. Sends nothing. One guardian's problem
 * does not stop the others; whoever got no login is named with the reason.
 */
export async function createGuardianLogins(
  db: Database,
  context: AccessContext,
  accounts: PortalAccounts,
  guardianIds: string[],
  areas: string[],
): Promise<LoginsResult> {
  assertCanOnboard(context);
  const ids = idsSchema.parse(guardianIds);
  const chosen = areasSchema.parse(areas);
  const { rows } = await db.execute<{
    id: string;
    name: string;
    email: string | null;
    shared: boolean;
  }>(sql`
    select g.id, g.full_name as name, g.email,
      exists (select 1 from guardians o where o.tenant_id = g.tenant_id and o.email = g.email and o.id <> g.id) as shared
    from guardians g
    where g.tenant_id = ${context.tenantId} and ${inArray(sql`g.id`, ids)}
    order by g.full_name, g.id`);
  const result: LoginsResult = { created: 0, skipped: [] };
  for (const { id, name, email, shared } of rows) {
    const skip = (reason: SkipReason) => result.skipped.push({ name, reason });
    if (!email) skip("no_email");
    // Which of the two owns the address is not for the app to guess.
    else if (shared) skip("shared_email");
    else
      try {
        await createGuardianPortalAccess(
          db,
          context,
          accounts,
          id,
          { email },
          { areas: chosen },
        );
        result.created += 1;
      } catch (error) {
        if (error instanceof PortalAccountUnavailableError) skip("unavailable");
        else if (
          error instanceof GuardianAlreadyHasPortalError ||
          error instanceof GuardianNotVerifiedError
        )
          skip("changed");
        else {
          console.error(
            "[guardian-access] login failed",
            safeErrorSummary(error),
          );
          skip("failed");
        }
      }
  }
  return result;
}

export type InvitesResult = {
  sent: number;
  failed: number;
  notConfigured: boolean;
};

/** After this many failures in a row the email service is down: the rest would only make the person wait. */
const GIVE_UP_AFTER = 3;

/**
 * Sends the invitation to each ticked guardian whose login is waiting for one. One at a time, with the guardian's row
 * locked, so pressing twice sends one email. A failed one stays waiting.
 */
export async function sendGuardianInvites(
  db: Database,
  context: AccessContext,
  inviter: PortalInviter,
  guardianIds: string[],
): Promise<InvitesResult> {
  assertCanOnboard(context);
  const ids = idsSchema.parse(guardianIds);
  const m = schema.tenantMemberships;
  const u = schema.users;
  const result: InvitesResult = { sent: 0, failed: 0, notConfigured: false };
  let inARow = 0;
  for (const [i, id] of ids.entries()) {
    const outcome = await db
      .transaction(async (tx) => {
        await tx
          .select({ id: g.id })
          .from(g)
          .where(and(eq(g.tenantId, context.tenantId), eq(g.id, id)))
          .for("update");
        const [person] = await tx
          .select({ userId: u.id, email: u.email })
          .from(g)
          .innerJoin(
            m,
            and(
              eq(m.tenantId, g.tenantId),
              eq(m.id, g.membershipId),
              eq(m.status, "active"),
            ),
          )
          .innerJoin(u, eq(u.id, m.userId))
          .where(
            and(
              eq(g.tenantId, context.tenantId),
              eq(g.id, id),
              inviteWaiting,
              // Revoked since the login was made: there is nothing to invite them to.
              sql`exists (select 1 from ${l} where ${verifiedLinks(context.tenantId)} and ${l.guardianId} = ${g.id})`,
            ),
          );
        if (!person) return "skipped" as const;
        const sent = await inviter.send(person);
        if (sent === "sent")
          await writeAuditLog(tx, {
            tenantId: context.tenantId,
            actorUserId: context.userId,
            source: "app",
            requestId: context.requestId ?? null,
            action: "guardian.portal_invited",
            resourceType: "guardian",
            resourceId: id,
            newValues: { together: ids.length },
          });
        return sent;
      })
      .catch((error: unknown) => {
        console.error(
          "[guardian-access] invite failed",
          safeErrorSummary(error),
        );
        return "failed" as const;
      });
    if (outcome === "not_configured") {
      result.notConfigured = true;
      break;
    }
    if (outcome === "sent") result.sent += 1;
    if (outcome === "failed") {
      result.failed += 1;
      inARow += 1;
      if (inARow === GIVE_UP_AFTER) {
        result.failed += ids.length - i - 1;
        break;
      }
    } else inARow = 0;
  }
  return result;
}

export const AGREED_HOW = ["admission_form", "in_person"] as const;
const agreementSchema = z.object({
  /** The ticked box. Nothing is recorded without it. */
  agreed: z.literal(true),
  how: z.enum(AGREED_HOW),
});

/**
 * Records that the ticked guardians ALREADY agreed to messages, for each of their verified children, with who, when and
 * how. Where permission was taken back before, it stays off: giving it again is a decision about one person.
 */
export async function recordMessageAgreement(
  db: Database,
  context: AccessContext,
  guardianIds: string[],
  input: { agreed: boolean; how: string },
): Promise<{ guardians: number }> {
  assertCanOnboard(context);
  const ids = idsSchema.parse(guardianIds);
  const { how } = agreementSchema.parse(input);
  return db.transaction(async (tx) => {
    const locked = await tx
      .select({ id: l.id })
      .from(l)
      .where(
        and(
          verifiedLinks(context.tenantId),
          inArray(l.guardianId, ids),
          eq(l.mayReceiveMessages, false),
        ),
      )
      .orderBy(asc(l.id))
      .for("update");
    if (locked.length === 0) return { guardians: 0 };
    const changed = await tx
      .update(l)
      .set({ mayReceiveMessages: true })
      .where(
        and(
          verifiedLinks(context.tenantId),
          inArray(
            l.id,
            locked.map((x) => x.id),
          ),
          sql`not ${permissionTakenBack}`,
        ),
      )
      .returning({ id: l.id, guardianId: l.guardianId });
    const guardians = new Set(changed.map((x) => x.guardianId)).size;
    await writeAuditLogs(
      tx,
      changed.map(({ id }) => ({
        tenantId: context.tenantId,
        actorUserId: context.userId,
        source: "app" as const,
        requestId: context.requestId ?? null,
        action: "student_guardian.messages_agreed",
        resourceType: "student_guardian",
        resourceId: id,
        previousValues: { mayReceiveMessages: false },
        newValues: { mayReceiveMessages: true, how, together: guardians },
      })),
    );
    return { guardians };
  });
}
