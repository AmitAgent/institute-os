import { randomBytes } from "node:crypto";
import { AttendanceGroupUnavailableError } from "@/modules/attendance";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import {
  part,
  PickNeeded,
  Refusal,
  type AssistantPart,
  type ToolEnv,
} from "../answer";
import type { ToolCall } from "../choice";
import * as attendance from "./attendance";
import * as daily from "./daily";
import * as exams from "./exams";
import * as families from "./families";
import * as money from "./money";
import * as navigate from "./navigate";
import * as people from "./people";
import * as insights from "./insights";
import * as lessons from "./lessons";
import * as staff from "./staff";
import * as summary from "./summary";

/**
 * Runs ONE tool call with the asking member's own access (Phase 48 ADR-0056, Phase 52 ADR-0060). Every number comes
 * from an existing service or a read scoped to the person's branches and checked against the screen's permission. A
 * refusal from a service becomes a refused part, never a partial one; several matches become a pick list.
 */
async function dispatch(env: ToolEnv, call: ToolCall): Promise<AssistantPart> {
  switch (call.tool) {
    case "attendanceSummary":
      return daily.attendanceSummary(env, call);
    case "absentStudents":
      return daily.absentStudents(env, call);
    case "proposeAbsenceAlert":
      return daily.proposeAbsenceAlert(env, call);
    case "proposeTask":
      return daily.proposeTask(env, call);
    case "pendingFees":
      return money.pendingFees(env, call);
    case "collections":
      return money.collections(env, call);
    case "examResults":
      return exams.examResults(env, call);
    case "pendingApprovals":
      return staff.pendingApprovals(env, call);
    case "overdueTasks":
      return staff.overdueTasks(env, call);
    case "openScreen":
      return navigate.openScreen(env, call);
    case "explainFeature":
      return navigate.explainFeature(env, call);
    case "suggestSettings":
      return navigate.suggestSettings(env, call);
    case "whatCanYouDo":
      return navigate.whatCanYouDo(env, call);
    case "runReport":
      return navigate.runReport(env, call, (c) => runCall(env, c));
    case "prepareAction":
      return navigate.prepareAction(env, call, (c) => runCall(env, c));
    case "studentProfile":
      return people.studentProfile(env, call);
    case "guardianContact":
      return people.guardianContact(env, call);
    case "studentStrength":
      return people.strength(env, call);
    case "newAdmissions":
      return people.newAdmissions(env, call);
    case "batchRoster":
      return people.batchRoster(env, call);
    case "batchSeats":
      return people.batchSeats(env, call);
    case "enquiryList":
      return people.enquiryList(env, call);
    case "dueFollowups":
      return people.dueFollowups(env, call);
    case "applicationsPending":
      return people.applicationsPending(env, call);
    case "admissionsFunnel":
      return people.admissionsFunnel(env, call);
    case "studentFees":
      return money.studentFees(env, call);
    case "feeDefaulters":
      return money.feeDefaulters(env, call);
    case "collectionsByMethod":
      return money.collectionsByMethod(env, call);
    case "outstandingByBranchProgram":
      return money.outstanding(env, call);
    case "concessionsActive":
      return money.concessionsActive(env, call);
    case "refundsPending":
      return money.refundsPending(env, call);
    case "expenses":
      return money.expenses(env, call);
    case "cashbookToday":
      return money.cashbookToday(env, call);
    case "moneyInOut":
      return money.moneyInOut(env, call);
    case "onlinePayments":
      return money.onlinePayments(env, call);
    case "studentAttendance":
      return attendance.studentAttendance(env, call);
    case "lowAttendance":
      return attendance.lowAttendance(env, call);
    case "missingRegisters":
      return attendance.missingRegisters(env, call);
    case "groupAttendanceTrend":
      return attendance.groupAttendanceTrend(env, call);
    case "studentResult":
      return exams.studentResult(env, call);
    case "studentTrend":
      return exams.studentTrend(env, call);
    case "toppers":
      return exams.toppers(env, call);
    case "marksPending":
      return exams.marksPending(env, call);
    case "resultsUnpublished":
      return exams.resultsUnpublished(env, call);
    case "reportCardsPending":
      return exams.reportCardsPending(env, call);
    case "staffToday":
      return staff.staffToday(env, call);
    case "staffContact":
      return staff.staffContact(env, call);
    case "leaveBalance":
      return staff.leaveBalance(env, call);
    case "coverToday":
      return staff.coverToday(env, call);
    case "teacherOf":
      return staff.teacherOf(env, call);
    case "timetableToday":
      return staff.timetableToday(env, call);
    case "syllabusProgress":
      return staff.syllabusProgress(env, call);
    case "lessonsToday":
      return lessons.lessonsToday(env, call);
    case "coverageSummary":
      return lessons.coverageSummary(env, call);
    case "conceptInsights":
      return insights.conceptInsights(env, call);
    case "studentConcepts":
      return insights.studentConcepts(env, call);
    case "openRequests":
      return families.openRequests(env, call);
    case "familyHistory":
      return families.familyHistory(env, call);
    case "noticesRecent":
      return families.noticesRecent(env, call);
    case "messageFailures":
      return families.messageFailures(env, call);
    case "todaySummary":
      return summary.todaySummary(env, call);
    case "monthSummary":
      return summary.monthSummary(env, call);
  }
}

/** A "not found" from a service means the same as "not yours": refused, without saying which. */
const isRefusal = (error: unknown) =>
  error instanceof AccessDeniedError ||
  error instanceof AttendanceGroupUnavailableError ||
  (error instanceof Error && /NotFoundError$/.test(error.name));

export async function runCall(
  env: ToolEnv,
  call: ToolCall,
): Promise<AssistantPart> {
  try {
    return await dispatch(env, call);
  } catch (error) {
    if (error instanceof Refusal)
      return part(call.tool, { status: "refused", lines: [error.line] });
    if (error instanceof PickNeeded) {
      const picks = error.options.map((option) => {
        const token = randomBytes(6).toString("hex");
        env.picks[token] = option;
        return {
          token,
          label: option.kind === "group" ? option.group.label : option.label,
        };
      });
      return part(call.tool, { status: "pick", lines: [error.line], picks });
    }
    if (isRefusal(error))
      return part(call.tool, { status: "refused", lines: [env.t.refused] });
    throw error;
  }
}
