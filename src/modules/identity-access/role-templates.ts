import { PERMISSION_KEYS, type PermissionKey } from "./permissions";

/**
 * Role TEMPLATES (README §5.2). They are starting points copied into every tenant as ordinary `roles`
 * rows, so each institute can change them. Nothing in the code treats a role name as special except
 * the owner safeguards (`OWNER_ROLE_KEY`). The platform administrator is a platform-level actor, not a
 * tenant role, and is not part of this list.
 *
 * The owner's permissions are listed explicitly (every key), never a wildcard (README §5.1 / Phase 06 brief).
 *
 * Branch scope (Phase 07) is a property of a person's membership, not of a role: any role can be held by
 * someone limited to particular branches. Class scope for teachers arrives in Phases 12-13.
 */
export const OWNER_ROLE_KEY = "owner";

export type RoleTemplate = {
  key: string;
  name: string;
  description: string;
  permissions: readonly PermissionKey[];
};

export const ROLE_TEMPLATES: readonly RoleTemplate[] = [
  {
    key: OWNER_ROLE_KEY,
    name: "Institute owner",
    description: "Full control of the institute, including who has access.",
    permissions: PERMISSION_KEYS,
  },
  {
    key: "principal",
    name: "Principal / academic head",
    description: "Academic and operational oversight. Cannot change access.",
    permissions: [
      "assistant.use",
      "reports.view",
      "complaints.read",
      "complaints.manage",
      "ptm.attend",
      "ptm.manage",
      "leave.request",
      "leave.decide",
      "staff_attendance.mark",
      "portal.admin.access",
      "admissions.read",
      "admissions.approve",
      "academics.read",
      "academics.manage",
      "branches.read",
      "programs.read",
      "students.read",
      "guardians.read",
      "guardians.verify",
      "guardians.portal",
      "students.portal",
      "attendance.read",
      "attendance.review",
      "attendance.notify",
      "exams.read",
      "exams.manage",
      "exams.approve",
      "exams.publish",
      "exams.distribute",
      "exams.resend",
      "exams.report_cards",
      "notices.read",
      "notices.manage",
      "homework.read",
      "homework.review",
      "timetable.read",
      "timetable.manage",
      "syllabus.manage",
      "lessons.read",
      "lessons.review",
      "fees.read",
      "expenses.read",
      "messages.read",
      "messages.resend",
      "tasks.manage",
      "staff.read",
      "roles.read",
      "audit.read",
    ],
  },
  {
    key: "accountant",
    name: "Central accountant",
    description: "Financial operations.",
    permissions: [
      "complaints.read",
      "leave.request",
      "portal.admin.access",
      "students.read",
      "fees.read",
      "fees.manage",
      "fees.collect",
      "fees.propose",
      "fees.refund",
      "fees.export",
      "expenses.read",
      "expenses.record",
      "messages.read",
      "messages.resend",
    ],
  },
  {
    key: "admission_assistant",
    name: "Admission assistant",
    description: "Enquiries and application processing.",
    permissions: [
      "complaints.read",
      "leave.request",
      "portal.admin.access",
      "admissions.read",
      "admissions.manage",
      "enrollments.manage",
      "academics.read",
      "students.read",
      "students.manage",
      "guardians.read",
      "guardians.manage",
    ],
  },
  {
    key: "branch_coordinator",
    name: "Branch coordinator",
    description:
      "Branch operations. Can be limited to particular branches (npm run access -- set-branches).",
    permissions: [
      "complaints.read",
      "complaints.manage",
      "ptm.attend",
      "ptm.manage",
      "leave.request",
      "leave.decide",
      "staff_attendance.mark",
      "portal.admin.access",
      "admissions.read",
      "academics.read",
      "branches.read",
      "programs.read",
      "students.read",
      "students.manage",
      "attendance.read",
      "attendance.review",
      "attendance.manage",
      "exams.read",
      "exams.manage",
      "exams.approve",
      "notices.read",
      "notices.manage",
      "homework.read",
      "homework.review",
      "timetable.read",
      "timetable.manage",
      "syllabus.manage",
      "lessons.read",
      "lessons.review",
    ],
  },
  {
    key: "teacher",
    name: "Teacher",
    description:
      "Classes and attendance. Limited to assigned classes once they exist (Phase 12-13).",
    permissions: [
      "ptm.attend",
      "leave.request",
      "portal.admin.access",
      "academics.read",
      "students.read",
      "attendance.read",
      "attendance.manage",
      "attendance.notify",
      "exams.read",
      "exams.enter",
      "homework.read",
      "homework.manage",
      "timetable.read",
      "syllabus.progress",
      "lessons.record",
    ],
  },
  {
    key: "parent",
    name: "Parent / guardian",
    description:
      "Parent portal. Sees only children linked through a verified relationship (Phase 19).",
    permissions: ["portal.parent.access"],
  },
  {
    key: "student",
    name: "Student",
    description: "Student portal.",
    permissions: ["portal.student.access"],
  },
];
