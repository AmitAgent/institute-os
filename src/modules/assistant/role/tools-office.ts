import { pick, list, LIST_LIMIT } from "./clean";
import {
  type Named,
  type ScreenEnv,
  type ScreenTool,
  formOnly,
  recordId,
  found,
  ifCan,
  assertStudentInScope,
  assertWide,
  ownStudents,
  dayRange,
  ScreenRefusal,
  NOT_YOURS,
} from "./env";
import { messages } from "@/lib/messages";
import { listDocuments } from "@/modules/admissions/application-documents";
import {
  listApplications,
  getApplication,
} from "@/modules/admissions/applications";
import { listEnquiries, getEnquiry } from "@/modules/admissions/staff";
import { getArchive } from "@/modules/ai-carryon/archive";
import { getPromoOverview } from "@/modules/ai-carryon/promo";
import { getWorkspace } from "@/modules/ai-carryon/workspace";
import { getYouTubeStatus } from "@/modules/ai-carryon/youtube";
import { loadAssistantSettings } from "@/modules/assistant/settings";
import { shiftDay } from "@/modules/attendance/sessions";
import { listNotices, getNotice } from "@/modules/communications/notices";
import {
  listDueFollowups,
  getEnquiryFollowup,
} from "@/modules/family-desk/followups";
import { familyHistory } from "@/modules/family-desk/history";
import {
  listFamilyRequests,
  getFamilyRequest,
} from "@/modules/family-desk/requests";
import { getFeeAccount } from "@/modules/finance/accounts";
import { listConcessionTypes } from "@/modules/finance/concessions";
import {
  listFeeHeads,
  listFeeStructures,
  getFeeHead,
  getFeeStructure,
} from "@/modules/finance/configuration";
import { dailyCashbook, listExpenses } from "@/modules/finance/expenses";
import {
  getFeeAccountBalance,
  listFeeInvoicesForAccount,
  listFeeInvoices,
  getFeeInvoice,
} from "@/modules/finance/invoices";
import { listOnlineActivity } from "@/modules/finance/online";
import {
  listPaymentRecords,
  getPaymentRecord,
} from "@/modules/finance/payments";
import { listRefunds } from "@/modules/finance/refunds";
import {
  dailyCollections,
  outstandingByBranchProgram,
  collectionsByMethod,
} from "@/modules/finance/reports";
import { getRunningCosts } from "@/modules/growth/costs";
import { getOnboarding } from "@/modules/growth/onboarding";
import {
  listSupportRequests,
  getSupportRequest,
} from "@/modules/growth/support";
import { can } from "@/modules/identity-access/policy";
import { listSecurityAlerts } from "@/modules/identity-access/security-alerts";
import { getMaintenanceView } from "@/modules/maintenance";
import { listDeliveryHistory } from "@/modules/notifications/history";
import { getNotificationSettings } from "@/modules/notifications/settings";
import { listFeatureFlags } from "@/modules/operations/feature-flags";
import {
  searchGateStudents,
  gateView,
  listVisitors,
} from "@/modules/operations/gate";
import {
  listItems,
  getItem,
  listRepairs,
  getRepair,
} from "@/modules/operations/inventory";
import {
  listBranches,
  getBranch,
  listPrograms,
  getProgram,
} from "@/modules/organisation/service";
import {
  getPublicSiteSettings,
  getInstituteContact,
} from "@/modules/public-site/admin";
import { promoPorts } from "@/modules/promo-sources/ports";
import { getPromoSources } from "@/modules/promo-sources/sources";
import { listAnnouncements } from "@/modules/public-site/announcements";
import { attendanceByDay, studentStrength } from "@/modules/reporting/charts";
import {
  missingRegisters,
  missingMarks,
  staffToday,
  admissionsToday,
  complaintsNow,
  resultsNow,
} from "@/modules/reporting/command-centre";
import {
  studentMetrics,
  attendanceMetrics,
} from "@/modules/reporting/dashboard";
import { financeMetrics, workMetrics } from "@/modules/reporting/finance";
import {
  ownerReport,
  parseOwnerReportFilter,
} from "@/modules/reporting/owner-report";
import {
  listTeacherAssignments,
  listMyTeacherAssignments,
} from "@/modules/staff/assignments";
import {
  listLeave,
  leaveBalances,
  myAttendanceToday,
  staffAttendanceRegister,
  leaveCover,
} from "@/modules/staff/leave";
import {
  getOwnStaffProfileId,
  listStaff,
  getStaff,
} from "@/modules/staff/staff";
import { listGuardians, getGuardian } from "@/modules/students/guardians";
import { listLinksForGuardian } from "@/modules/students/links";
import { listApprovals } from "@/modules/tasks-approvals/approvals";
import { listGrants } from "@/modules/tasks-approvals/grants";
import { listTasks, getTask } from "@/modules/tasks-approvals/tasks";
/** Dashboard, admissions, organisation, staff, fees, operations and AI CarryON screens (Phase 91, ADR-0100). */
async function dashboard(e: ScreenEnv) {
  const { from, to } = dayRange(e);
  const filter = { from, to, branchId: null, programId: null };
  return {
    from,
    to,
    students: await ifCan(e, "students.read", () =>
      studentMetrics(e.db, e.context, filter),
    ),
    attendance: await ifCan(e, "attendance.review", () =>
      attendanceMetrics(e.db, e.context, filter),
    ),
    fees: await ifCan(e, "fees.read", () =>
      financeMetrics(e.db, e.context, filter),
    ),
    work: await workMetrics(e.db, e.context, { branchId: null }, e.today),
  };
}

/** The named records of a list: "INV-12 Asha Kumar". */
const named = <T extends { id: string }>(
  rows: readonly T[],
  label: (row: T) => string,
): Named[] => rows.map((r) => ({ id: r.id, label: label(r) }));

const invoices = async (e: ScreenEnv) =>
  ownStudents(e, await listFeeInvoices(e.db, e.context, {}));
const payments = async (e: ScreenEnv) =>
  ownStudents(e, await listPaymentRecords(e.db, e.context, {}));

/** Requests from families: everyone's for a reviewer, otherwise the ones given to this person. */
const requests = async (e: ScreenEnv) =>
  listFamilyRequests(
    e.db,
    e.context,
    (await e.scope()).wide ? {} : { mine: true },
  );

const tasks = async (e: ScreenEnv) => {
  const mine = await listTasks(e.db, e.context, "mine");
  const all =
    (await ifCan(e, "tasks.manage", () => listTasks(e.db, e.context, "all"))) ??
    [];
  return [...new Map([...mine, ...all].map((t) => [t.id, t])).values()];
};

/** AI CarryON's screens hold nothing until its workspace is made. */
const carryon = (tool: ScreenTool): ScreenTool => ({
  ...tool,
  run: async (e) => {
    if (!(await getWorkspace(e.db, e.context)))
      throw new ScreenRefusal("AI CarryON is not set up for this institute.");
    return tool.run(e);
  },
});

export const OFFICE_TOOLS: Record<string, ScreenTool> = {
  dashboard: { uses: ["dates", "month"], run: dashboard },
  "command-centre": {
    run: async (e) => {
      const none = { branchId: null, programId: null };
      const { db, context, today } = e;
      const day = { from: today, to: today };
      return {
        registersMissing: await missingRegisters(db, context, today, none).then(
          (r) =>
            r && list(r, "groupName", "branchName", "teacherName", "state"),
        ),
        marksMissing: await missingMarks(db, context, today, none).then(
          (r) =>
            r &&
            list(
              r,
              "examinationName",
              "subjectName",
              "groupName",
              "teacherName",
            ),
        ),
        staff: await staffToday(db, context, today).then(
          (s) => s && pick(s, "marks", "pendingLeave"),
        ),
        fees: await ifCan(e, "fees.read", () =>
          financeMetrics(db, context, { ...day, ...none }),
        ),
        admissions: await admissionsToday(db, context, today, none),
        complaints: await complaintsNow(db, context),
        results: await resultsNow(db, context, today, none),
        work: await workMetrics(db, context, { branchId: null }, today),
        strength: await studentStrength(db, context, none),
        attendanceLastTwoWeeks: await attendanceByDay(
          db,
          context,
          { from: shiftDay(today, -13), to: today },
          none,
        ),
      };
    },
  },
  "owner-reports": {
    uses: ["month", "dates"],
    run: async (e) => {
      const input = e.args.month
        ? { period: "month", month: e.args.month }
        : { period: "day", day: e.args.from ?? e.today };
      const r = await ownerReport(
        e.db,
        e.context,
        parseOwnerReportFilter(e.context, input, e.today),
      );
      const wide = (await e.scope()).wide;
      return {
        period: input,
        ...pick(r, "staff", "collections", "admissions", "results"),
        ...pick(r, "complaints", "work"),
        attendance:
          r.attendance &&
          pick(r.attendance, "submittedRegisters", "draftRegisters", "percent"),
        outstanding: r.outstanding && {
          ...pick(r.outstanding, "outstandingPaise", "overduePaise"),
          overdue: wide
            ? list(
                r.outstanding.overdueAccounts,
                "studentName",
                "branchName",
                "overduePaise",
                "oldestDueOn",
              )
            : undefined,
        },
      };
    },
  },
  assistant: {
    run: async (e) => ({
      switches: await loadAssistantSettings(e.db, e.context.tenantId),
    }),
  },
  maintenance: {
    run: async (e) => {
      const v = await getMaintenanceView(e.db, e.context);
      return {
        ...pick(v, "feePaise"),
        status: pick(v.status, "state", "validUntil", "daysLeft"),
        recharges: list(
          v.recharges,
          "months",
          "kind",
          "amountPaise",
          "startsOn",
          "endsOn",
          "status",
        ),
      };
    },
  },
  costs: {
    run: async (e) => {
      const usd = (n: number) => `$${(n / 1_000_000).toFixed(2)}`;
      return (await getRunningCosts(e.db, e.context)).months.map((m) => ({
        ...pick(m, "month", "whatsappSent", "emailSent", "onlinePayments"),
        educationAi: usd(m.educationAiMicroUsd),
        assistant: usd(m.assistantMicroUsd),
      }));
    },
  },
  features: {
    run: async (e) => ({
      switchedOn: (await listFeatureFlags(e.db, e.context))
        .filter((f) => f.enabled)
        .map((f) => f.key),
      switchedOff: (await listFeatureFlags(e.db, e.context))
        .filter((f) => !f.enabled)
        .map((f) => f.key),
    }),
  },
  onboarding: {
    run: async (e) => {
      const o = await getOnboarding(e.db, e.context);
      return {
        done: o.doneCount,
        steps: list(o.steps, "step", "done", "count"),
      };
    },
  },
  support: {
    run: async (e) =>
      list(
        await listSupportRequests(e.db, e.context),
        "subject",
        "topic",
        "status",
        "createdAt",
        "raisedBy",
      ),
  },
  "support-request": {
    record: "subject of the request",
    run: async (e) => {
      const id = await recordId(e, "requestId", "support request", async () =>
        named(await listSupportRequests(e.db, e.context), (r) => r.subject),
      );
      const r = found(await getSupportRequest(e.db, e.context, id));
      return pick(r, "subject", "topic", "body", "status", "response");
    },
  },
  "security-alerts": {
    run: async (e) =>
      list(
        found(await listSecurityAlerts(e.db, e.context, {})),
        "kind",
        "subject",
        "occurredAt",
        "acknowledgedAt",
      ),
  },

  // ---------------------------------------------------------------- admissions
  enquiries: {
    run: async (e) => ({
      recent: list(
        (await listEnquiries(e.db, e.context, {})).items,
        "childName",
        "guardianName",
        "status",
        "branchName",
        "programName",
        "createdAt",
      ),
      followUpsDue: list(
        await listDueFollowups(e.db, e.context),
        "childName",
        "dueOn",
        "assignedName",
        "overdue",
      ),
    }),
  },
  enquiry: {
    record: "child's name on the enquiry",
    contacts: true,
    run: async (e) => {
      const id = await recordId(e, "enquiryId", "enquiry", async () =>
        named(
          (await listEnquiries(e.db, e.context, {})).items,
          (x) => x.childName,
        ),
      );
      const x = await getEnquiry(e.db, e.context, id);
      const f = await getEnquiryFollowup(e.db, e.context, id);
      return {
        ...pick(x, "childName", "guardianName", "phone", "status"),
        ...pick(x, "branchName", "programName", "message", "createdAt"),
        followUp: f && {
          ...pick(f, "assignedName", "dueOn", "overdue"),
          notes: list(f.activities, "kind", "outcome", "note", "createdAt"),
        },
      };
    },
  },
  applications: {
    run: async (e) =>
      list(
        (await listApplications(e.db, e.context, {})).items,
        "applicantName",
        "guardianName",
        "status",
        "branchName",
        "programName",
        "createdAt",
      ),
  },
  "application-new": formOnly("start an application"),
  application: {
    record: "applicant name",
    contacts: true,
    run: async (e) => {
      const id = await recordId(e, "applicationId", "application", async () =>
        named(
          (await listApplications(e.db, e.context, {})).items,
          (a) => a.applicantName,
        ),
      );
      const a = await getApplication(e.db, e.context, id);
      return {
        ...pick(a, "applicantName", "dateOfBirth", "guardianName"),
        ...pick(a, "guardianPhone", "status", "branchName", "programName"),
        ...pick(a, "decisionReason", "createdAt"),
        documents: list(
          await listDocuments(e.db, e.context, id),
          "documentType",
          "status",
        ),
      };
    },
  },

  // ---------------------------------------------------------------- organisation and people
  branches: {
    run: async (e) =>
      list(await listBranches(e.db, e.context, {}), "name", "code", "city"),
  },
  branch: {
    record: "branch name",
    contacts: true,
    run: async (e) => {
      const id = await recordId(e, "branchId", "branch", async () =>
        named(await listBranches(e.db, e.context, {}), (b) => b.name),
      );
      const b = found(await getBranch(e.db, e.context, id));
      return {
        ...pick(b, "name", "code", "addressLine", "city", "state"),
        ...pick(b, "postalCode", "contactPhone"),
        programs: b.programs.map((p) => p.name),
      };
    },
  },
  programs: {
    run: async (e) =>
      (await listPrograms(e.db, e.context, {})).map((p) => ({
        ...pick(p, "name", "description"),
        branches: p.branches.map((b) => b.name),
      })),
  },
  program: {
    record: "program name",
    run: async (e) => {
      const id = await recordId(e, "programId", "program", async () =>
        named(await listPrograms(e.db, e.context, {}), (p) => p.name),
      );
      const p = found(await getProgram(e.db, e.context, id));
      return {
        ...pick(p, "name", "description"),
        branches: p.branches.map((b) => b.name),
      };
    },
  },
  "public-site": {
    contacts: true,
    run: async (e) => ({
      ...pick(await getPublicSiteSettings(e.db, e.context), "intro", "about"),
      contact: await getInstituteContact(e.db, e.context),
      announcements: list(
        await listAnnouncements(e.db, e.context),
        "title",
        "status",
        "expiresOn",
      ),
    }),
  },
  guardians: {
    uses: ["search"],
    contacts: true,
    run: async (e) => {
      // The list has no student on it, so it cannot be limited to a teacher's own classes.
      await assertWide(e);
      return list(
        (await listGuardians(e.db, e.context, { search: e.args.search })).items,
        "fullName",
        "phone",
      );
    },
  },
  "guardian-new": formOnly("add a guardian"),
  "guardians-verify": formOnly("verify many guardians at once"),
  guardian: {
    record: "guardian name",
    contacts: true,
    run: async (e) => {
      const id = await recordId(e, "guardianId", "guardian", async () => {
        await assertWide(e);
        return named(
          (await listGuardians(e.db, e.context, { search: e.args.record }))
            .items,
          (g) => g.fullName,
        );
      });
      const links = await ownStudents(
        e,
        await listLinksForGuardian(e.db, e.context, id),
      );
      if (links.length === 0) await assertWide(e);
      const g = await getGuardian(e.db, e.context, id);
      return {
        ...pick(g, "fullName", "phone"),
        students: await ifCan(e, "students.read", async () =>
          list(links, "studentName", "relationshipType"),
        ),
      };
    },
  },
  "staff-list": {
    uses: ["search"],
    run: async (e) =>
      list(
        (await listStaff(e.db, e.context, { search: e.args.search })).items,
        "fullName",
        "employmentStatus",
        "subjectExpertise",
        "homeBranchName",
      ),
  },
  "staff-new": formOnly("add a member of staff"),
  "staff-member": {
    record: "staff name",
    run: async (e) => {
      const id = await recordId(e, "staffId", "member of staff", async () =>
        can(e.context, "staff.read") && e.args.record
          ? named(
              (await listStaff(e.db, e.context, { search: e.args.record }))
                .items,
              (s) => s.fullName,
            )
          : [],
      );
      return staffMember(e, id);
    },
  },
  "staff-me": {
    run: async (e) =>
      staffMember(e, found(await getOwnStaffProfileId(e.db, e.context))),
  },
  leave: {
    run: async (e) => ({
      mine: list(
        await listLeave(e.db, e.context, { mine: true }),
        "typeName",
        "startsOn",
        "endsOn",
        "status",
        "reason",
        "decisionNote",
      ),
      myBalances: (await leaveBalances(e.db, e.context, undefined)).map(
        (b) => ({
          type: b.name,
          allowedDays: b.allowanceHalves / 2,
          usedDays: b.usedHalves / 2,
        }),
      ),
      myAttendanceToday: (await myAttendanceToday(e.db, e.context))?.status,
      everyone: await ifCan(e, "leave.decide", async () =>
        list(
          await listLeave(e.db, e.context, {}),
          "staffName",
          "typeName",
          "startsOn",
          "endsOn",
          "status",
        ),
      ),
    }),
  },
  "leave-request": {
    record: "staff name",
    run: async (e) => {
      const id = await recordId(e, "leaveId", "leave request", async () =>
        named(
          await listLeave(e.db, e.context, {}),
          (l) => `${l.staffName} ${l.startsOn}`,
        ),
      );
      const { leave, groups } = found(await leaveCover(e.db, e.context, id));
      return {
        ...pick(leave, "staffName", "typeName", "startsOn", "endsOn"),
        ...pick(leave, "reason", "status", "decisionNote"),
        classes: groups.map((g) => ({
          ...pick(g, "groupName", "subjectName"),
          cover: g.substitutes.map((s) => s.staffName),
        })),
      };
    },
  },
  "staff-attendance": {
    uses: ["dates"],
    run: async (e) => {
      const day = dayRange(e).to;
      return {
        day,
        staff: list(
          await staffAttendanceRegister(e.db, e.context, day),
          "name",
          "status",
          "onLeave",
          "note",
        ),
      };
    },
  },

  // ---------------------------------------------------------------- notices, messages, families
  notices: {
    run: async (e) =>
      (await listNotices(e.db, e.context, {}))
        .slice(0, LIST_LIMIT)
        .map((n) => ({
          ...pick(n, "title", "status", "publishedAt", "expiresAt"),
          audiences: n.audiences.map((a) => a.label),
        })),
  },
  "notice-new": formOnly("write a notice"),
  notice: {
    record: "notice title",
    run: async (e) => {
      const id = await recordId(e, "noticeId", "notice", async () =>
        named(await listNotices(e.db, e.context, {}), (n) => n.title),
      );
      const n = found(await getNotice(e.db, e.context, id));
      return {
        ...pick(n, "title", "body", "status", "publishedAt", "expiresAt"),
        audiences: n.audiences.map((a) => a.label),
      };
    },
  },
  "messages-settings": {
    run: async (e) =>
      pick(
        await getNotificationSettings(e.db, e.context),
        "quietHoursStart",
        "quietHoursEnd",
        "absenceMode",
        "switches",
      ),
  },
  "message-history": {
    run: async (e) => {
      await assertWide(e);
      return list(
        await listDeliveryHistory(e.db, e.context, {}),
        "createdAt",
        "event",
        "channel",
        "guardianName",
        "status",
      );
    },
  },
  requests: {
    run: async (e) =>
      list(
        await requests(e),
        "subject",
        "kind",
        "category",
        "priority",
        "status",
        "guardianName",
        "studentName",
        "assignedName",
        "dueAt",
        "overdue",
      ),
  },
  request: {
    record: "subject of the request",
    run: async (e) => {
      const open = await requests(e);
      const id = await recordId(e, "requestId", "request", async () =>
        named(open, (r) => `${r.subject} ${r.guardianName}`),
      );
      if (!(await e.scope()).wide && !open.some((r) => r.id === id))
        throw new ScreenRefusal(NOT_YOURS);
      const r = found(await getFamilyRequest(e.db, e.context, id));
      return {
        ...pick(r, "subject", "kind", "category", "priority", "status"),
        ...pick(r, "guardianName", "studentName", "assignedName", "dueAt"),
        ...pick(r, "body", "resolution"),
      };
    },
  },
  "family-history": {
    record: "guardian name",
    run: async (e) => {
      await assertWide(e);
      const id = await recordId(e, "guardianId", "guardian", async () =>
        named(
          (await listGuardians(e.db, e.context, { search: e.args.record }))
            .items,
          (g) => g.fullName,
        ),
      );
      const h = found(await familyHistory(e.db, e.context, id));
      return {
        guardian: h.guardianName,
        children: h.children.map((c) => c.name),
        requests:
          h.requests && list(h.requests, "subject", "status", "createdAt"),
        messages:
          h.deliveries && list(h.deliveries, "event", "channel", "status"),
      };
    },
  },

  // ---------------------------------------------------------------- fees and money
  "fee-structures": {
    run: async (e) => ({
      structures: list(
        await listFeeStructures(e.db, e.context, {}),
        "name",
        "feeHeadName",
        "branchName",
        "programName",
        "className",
        "courseName",
        "amountPaise",
        "scheduleKind",
        "dueDay",
      ),
      heads: (await listFeeHeads(e.db, e.context, {})).map((h) => h.name),
      concessions: list(
        await listConcessionTypes(e.db, e.context),
        "name",
        "category",
      ),
    }),
  },
  "fee-structure-new": formOnly("add a fee structure"),
  "fee-structure": {
    record: "fee structure name",
    run: async (e) => {
      const id = await recordId(e, "structureId", "fee structure", async () =>
        named(await listFeeStructures(e.db, e.context, {}), (s) => s.name),
      );
      const s = found(await getFeeStructure(e.db, e.context, id));
      return {
        ...pick(s, "name", "feeHeadName", "branchName", "programName"),
        ...pick(s, "className", "courseName", "amountPaise", "scheduleKind"),
        ...pick(s, "intervalMonths", "dueDay"),
      };
    },
  },
  "fee-head": {
    record: "fee head name",
    run: async (e) => {
      const id = await recordId(e, "headId", "fee head", async () =>
        named(await listFeeHeads(e.db, e.context, {}), (h) => h.name),
      );
      return pick(found(await getFeeHead(e.db, e.context, id)), "name");
    },
  },
  "fee-account": {
    record: "student name",
    run: async (e) => {
      const id = await recordId(e, "accountId", "fee account", async () => [
        ...new Map(
          (await invoices(e)).map((i) => [
            i.feeAccountId,
            { id: i.feeAccountId, label: i.studentName },
          ]),
        ).values(),
      ]);
      const a = found(await getFeeAccount(e.db, e.context, id));
      await assertStudentInScope(e, a.studentId);
      return {
        ...pick(a, "studentName", "branchName", "programName"),
        balance: await getFeeAccountBalance(e.db, e.context, id),
        invoices: list(
          await listFeeInvoicesForAccount(e.db, e.context, id),
          "invoiceNumber",
          "period",
          "dueOn",
          "totalPaise",
          "outstandingPaise",
          "status",
        ),
        payments: list(
          await listPaymentRecords(e.db, e.context, { feeAccountId: id }),
          "receivedOn",
          "amountPaise",
          "method",
        ),
      };
    },
  },
  // Salaries are never read by the assistant (ADR-0109).
  salary: formOnly("see and set salaries"),
  "my-salary": formOnly("download your own salary slips"),
  "salary-pay": formOnly("pay the salaries of a month"),
  "salary-staff": formOnly("set one staff member's salary"),
  "monthly-bills": formOnly("make the bills of a month"),
  invoices: {
    run: async (e) =>
      list(
        await invoices(e),
        "invoiceNumber",
        "studentName",
        "period",
        "dueOn",
        "totalPaise",
        "outstandingPaise",
        "status",
        "overdue",
      ),
  },
  invoice: {
    record: "invoice number or student name",
    run: async (e) => {
      const id = await recordId(e, "invoiceId", "invoice", async () =>
        named(
          await invoices(e),
          (i) => `${i.invoiceNumber} ${i.studentName} ${i.period}`,
        ),
      );
      const i = found(await getFeeInvoice(e.db, e.context, id));
      await assertStudentInScope(e, i.studentId);
      return {
        ...pick(i, "invoiceNumber", "studentName", "period", "dueOn"),
        ...pick(i, "totalPaise", "outstandingPaise", "status", "overdue"),
        items: list(i.items, "description", "amountPaise", "kind"),
      };
    },
  },
  payments: {
    run: async (e) =>
      list(
        await payments(e),
        "studentName",
        "receivedOn",
        "amountPaise",
        "method",
        "refundedPaise",
        "collectedByName",
      ),
  },
  payment: {
    record: "student name",
    run: async (e) => {
      const id = await recordId(e, "paymentId", "payment", async () =>
        named(await payments(e), (p) => `${p.studentName} ${p.receivedOn}`),
      );
      const p = found(await getPaymentRecord(e.db, e.context, id));
      await assertStudentInScope(e, p.studentId);
      return {
        ...pick(p, "studentName", "receivedOn", "amountPaise", "method"),
        ...pick(p, "unallocatedPaise", "refundedPaise", "collectedByName"),
        reversed: p.reversal?.reason,
      };
    },
  },
  "fee-reports": {
    uses: ["dates", "month"],
    run: async (e) => {
      const range = dayRange(e);
      return {
        range,
        collected: (await dailyCollections(e.db, e.context, range, {})).total,
        byMethod: (await collectionsByMethod(e.db, e.context, range)).rows,
        outstanding: list(
          (await outstandingByBranchProgram(e.db, e.context, {})).rows,
          "branchName",
          "programName",
          "openInvoices",
          "outstandingPaise",
          "overduePaise",
        ),
      };
    },
  },
  refunds: {
    run: async (e) => {
      await assertWide(e);
      return list(
        await listRefunds(e.db, e.context, {}),
        "studentName",
        "amountPaise",
        "method",
        "paidOn",
        "reason",
        "status",
      );
    },
  },
  expenses: {
    uses: ["dates", "month"],
    // The assistant never learns what one person earns (ADR-0109): salaries and advances are left out, and it says so.
    run: async (e) => {
      const all = await listExpenses(e.db, e.context, dayRange(e), {});
      const others = all.filter((x) => !x.salary);
      return {
        expenses: list(
          others,
          "paidOn",
          "categoryName",
          "amountPaise",
          "payee",
          "note",
          "branchName",
        ),
        salariesLeftOut: others.length < all.length,
      };
    },
  },
  cashbook: {
    uses: ["dates", "month"],
    run: async (e) => {
      const range = dayRange(e);
      const c = await dailyCashbook(e.db, e.context, range, {});
      return { range, ...pick(c, "totals", "inPaise", "outPaise") };
    },
  },
  "online-payments": {
    run: async (e) => {
      await assertWide(e);
      const a = await listOnlineActivity(e.db, e.context);
      return {
        payments: list(
          a.intents,
          "studentName",
          "invoiceNumber",
          "amountPaise",
          "status",
          "createdAt",
        ),
        refunds: list(a.refunds, "studentName", "amountPaise", "status"),
      };
    },
  },

  // ---------------------------------------------------------------- operations
  visitors: {
    contacts: true,
    feature: "operations.gate",
    run: async (e) =>
      list(
        found(await listVisitors(e.db, e.context)),
        "visitorName",
        "purpose",
        "phone",
        "meetingWith",
        "enteredAt",
        "leftAt",
      ),
  },
  pickups: {
    uses: ["search"],
    feature: "operations.gate",
    run: async (e) => {
      if (!e.args.search)
        return { note: "Name a student to see who may collect them." };
      return list(
        await ownStudents(
          e,
          found(await searchGateStudents(e.db, e.context, e.args.search)),
        ),
        "fullName",
        "admissionNumber",
        "branchName",
      );
    },
  },
  "student-pickup": {
    record: "student name",
    contacts: true,
    feature: "operations.gate",
    run: async (e) => {
      const id = await recordId(e, "studentId", "student", async () =>
        (
          await ownStudents(
            e,
            found(
              await searchGateStudents(e.db, e.context, e.args.record ?? ""),
            ),
          )
        ).map((s) => ({ id: s.studentId, label: s.fullName })),
      );
      await assertStudentInScope(e, id);
      const g = found(await gateView(e.db, e.context, id));
      return {
        student: g.student.fullName,
        mayCollect: list(
          g.people.filter((p) => !p.revoked && !p.expired),
          "fullName",
          "relationship",
          "phone",
          "validUntil",
        ),
        guardians: list(g.guardians, "fullName", "relationship"),
        history: list(g.history, "outcome", "collectorName", "at"),
      };
    },
  },
  inventory: {
    feature: "operations.inventory",
    run: async (e) =>
      list(
        found(await listItems(e.db, e.context, {})),
        "name",
        "category",
        "branchName",
        "quantity",
        "unit",
        "low",
      ),
  },
  "inventory-item": {
    record: "item name",
    feature: "operations.inventory",
    run: async (e) => {
      const id = await recordId(e, "itemId", "item", async () =>
        named(found(await listItems(e.db, e.context, {})), (i) => i.name),
      );
      const i = found(await getItem(e.db, e.context, id));
      return {
        ...pick(i.item, "name", "category", "branchName", "quantity", "unit"),
        movements: list(
          i.movements,
          "kind",
          "change",
          "issuedTo",
          "reason",
          "at",
        ),
      };
    },
  },
  repairs: {
    feature: "operations.inventory",
    run: async (e) =>
      list(
        found(await listRepairs(e.db, e.context, {})),
        "location",
        "itemName",
        "description",
        "urgency",
        "status",
        "assignedTo",
        "createdAt",
      ),
  },
  repair: {
    record: "place or item of the repair",
    feature: "operations.inventory",
    run: async (e) => {
      const id = await recordId(e, "requestId", "repair", async () =>
        named(
          found(await listRepairs(e.db, e.context, {})),
          (r) => `${r.location} ${r.itemName ?? ""} ${r.description}`,
        ),
      );
      const r = found(await getRepair(e.db, e.context, id));
      return {
        ...pick(r.request, "location", "itemName", "description", "urgency"),
        ...pick(r.request, "status", "assignedTo", "resolutionNote"),
        history: list(r.events, "status", "note", "at"),
      };
    },
  },
  tasks: {
    run: async (e) =>
      list(
        await tasks(e),
        "title",
        "assigneeName",
        "dueOn",
        "priority",
        "status",
      ),
  },
  task: {
    record: "task title",
    run: async (e) => {
      const id = await recordId(e, "taskId", "task", async () =>
        named(await tasks(e), (t) => t.title),
      );
      const t = found(await getTask(e.db, e.context, id));
      return {
        ...pick(t, "title", "description", "assigneeName", "dueOn"),
        ...pick(t, "priority", "status", "completionNote", "createdByName"),
      };
    },
  },
  "access-grants": {
    run: async (e) =>
      list(
        await listGrants(e.db, e.context, {}),
        "granteeName",
        "permission",
        "reason",
        "expiresAt",
        "live",
      ),
  },
  approvals: {
    run: async (e) =>
      list(
        await listApprovals(e.db, e.context, {}),
        "action",
        "status",
        "requestedByName",
        "decidedByName",
        "decisionNote",
        "createdAt",
      ),
  },

  // ---------------------------------------------------------------- AI CarryON
  carryon: carryon({
    run: async (e) => ({
      workspace: await getWorkspace(e.db, e.context).then(
        (w) => w && pick(w, "name", "status"),
      ),
    }),
  }),
  "youtube-channel": carryon({
    run: async (e) => {
      const s = await getYouTubeStatus(e.db, e.context);
      return {
        ready: s.ready,
        channel: s.channel && pick(s.channel, "title", "status"),
      };
    },
  }),
  // Shorts and their sources can name children of any class: only someone with the whole institute gets the words.
  "promo-shorts": carryon({
    run: async (e) => {
      const { wide } = await e.scope();
      const o = await getPromoOverview(e.db, e.context, promoPorts);
      return {
        enabled: o.enabled,
        schedule:
          o.settings &&
          pick(o.settings, "frequency", "weekday", "time", "language"),
        shorts: list(
          o.shorts.map((s) => ({
            ...pick(s, "state", "slotDate", "createdAt", "blocked"),
            title: wide ? s.version?.title : undefined,
            video: s.version?.renderState,
            youtube: s.upload?.state,
          })),
          "title",
          "state",
          "slotDate",
          "createdAt",
          "blocked",
          "video",
          "youtube",
        ),
      };
    },
  }),
  "promo-sources": {
    run: async (e) => {
      const { wide } = await e.scope();
      const s = await getPromoSources(e.db, e.context);
      return {
        photos: wide
          ? list(s.photos, "subject", "description", "students", "usable")
          : list(s.photos, "subject", "usable"),
        openings: list(
          s.openings,
          "program",
          "branch",
          "batch",
          "opensOn",
          "closesOn",
          "startsOn",
          "usable",
        ),
        fees: list(s.fees, "text", "isPublic"),
        toppers: wide
          ? list(s.toppers, "name", "achievement", "usable")
          : list(s.toppers, "usable"),
      };
    },
  },
  "carryon-archive": {
    run: async (e) => {
      const { tables, files } = await getArchive(e.db, e.context);
      const names = messages.carryon.archive.tables as Record<string, string>;
      return {
        kept: list(
          tables.map((t) => ({ part: names[t.name] ?? t.name, rows: t.rows })),
          "part",
          "rows",
        ),
        files: list(files, "kind", "createdAt"),
      };
    },
  },
};

async function staffMember(e: ScreenEnv, id: string) {
  const person = await getStaff(e.db, e.context, id);
  const own = person.isOwn;
  return {
    ...pick(person, "fullName", "homeBranchName", "employmentStatus"),
    ...pick(person, "subjectExpertise", "joinedOn"),
    teaches: list(
      own
        ? await listMyTeacherAssignments(e.db, e.context)
        : ((await ifCan(e, "staff.read", () =>
            listTeacherAssignments(e.db, e.context, { staffId: id }),
          )) ?? []),
      "groupLabel",
      "subjectName",
      "kind",
      "startsOn",
      "endsOn",
    ),
  };
}
