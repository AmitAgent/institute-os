import type { PermissionKey } from "@/modules/identity-access/permissions";

/**
 * Every admin screen, by a fixed key (Phase 52, ADR-0060). The assistant panel tells the server which screen Sir is
 * on by its path; the server turns it into one of these keys, and only the KEY goes to the model, never the data on
 * the screen. `openScreen` picks a key and the server fills in the link. A unit test fails if an admin page has no
 * entry here, or if a help topic has no Hindi and English article.
 *
 * - `path`: the page's route, with `[param]` segments exactly as in `src/app/(admin)`.
 * - `permission`: what the page itself requires (`requirePermission`), checked again before any link is offered.
 * - `record`: what the `[param]` holds, so the screen's record can be the "current" student, batch, exam, ….
 * - `filters`: the query parameters the page reads, so a link can carry a period, branch, ….
 * - `help`: the help article (`help/<topic>.hi.md` and `.en.md`).
 */
export type RecordKind =
  | "student"
  | "guardian"
  | "staff"
  | "batch"
  | "section"
  | "exam"
  | "enrollment"
  | "enquiry"
  | "request"
  | "feeAccount"
  | "other";

export type ScreenFilter =
  | "from"
  | "to"
  | "day"
  | "month"
  | "period"
  | "branch"
  | "program"
  | "section"
  | "batch"
  | "exam"
  | "q"
  | "status"
  | "show";

export type HelpTopic =
  | "dashboard"
  | "command-centre"
  | "reports"
  | "assistant"
  | "enquiries"
  | "applications"
  | "branches-programs"
  | "school-structure"
  | "coaching-structure"
  | "public-site"
  | "students"
  | "guardians"
  | "staff"
  | "leave"
  | "staff-attendance"
  | "attendance"
  | "exams-setup"
  | "marks"
  | "results-publishing"
  | "result-messages"
  | "report-cards"
  | "exam-analysis"
  | "notices"
  | "homework"
  | "timetable"
  | "syllabus"
  | "fee-structures"
  | "invoices"
  | "payments"
  | "fee-accounts"
  | "fee-reports"
  | "refunds"
  | "expenses-cashbook"
  | "salary"
  | "online-payments"
  | "tasks"
  | "approvals"
  | "messages-settings"
  | "message-history"
  | "requests"
  | "meetings"
  | "carryon"
  | "youtube"
  | "promo-shorts"
  | "access"
  | "maintenance"
  | "features"
  | "lessons"
  | "concepts"
  | "activities"
  | "practice"
  | "insights"
  | "interventions"
  | "impact"
  | "onboarding"
  | "costs"
  | "support"
  | "library"
  | "learning-history"
  | "growth"
  | "support-paths"
  | "student-experience"
  | "parent-updates"
  | "early-warning"
  | "certificates"
  | "inventory"
  | "repairs"
  | "gate"
  | "security";

export type Screen = {
  key: string;
  path: string;
  en: string;
  hi: string;
  permission: PermissionKey;
  help: HelpTopic;
  record?: Partial<Record<string, RecordKind>>;
  filters?: readonly ScreenFilter[];
};

const s = (
  key: string,
  path: string,
  en: string,
  hi: string,
  permission: PermissionKey,
  help: HelpTopic,
  extra: Pick<Screen, "record" | "filters"> = {},
): Screen => ({ key, path, en, hi, permission, help, ...extra });

const admin = "portal.admin.access" as const;

export const SCREENS: readonly Screen[] = [
  s("dashboard", "/admin", "Dashboard", "डैशबोर्ड", admin, "dashboard", {
    filters: ["from", "to", "branch", "program"],
  }),
  s(
    "command-centre",
    "/admin/command-centre",
    "Command Centre",
    "कमांड सेंटर",
    "reports.view",
    "command-centre",
    {
      filters: ["branch", "program"],
    },
  ),
  s(
    "owner-reports",
    "/admin/reports",
    "Owner reports",
    "मालिक रिपोर्ट",
    "reports.view",
    "reports",
    {
      filters: [
        "period",
        "day",
        "month",
        "branch",
        "program",
        "section",
        "batch",
      ],
    },
  ),
  s(
    "assistant",
    "/admin/assistant",
    "Assistant",
    "असिस्टेंट",
    "assistant.use",
    "assistant",
  ),
  s(
    "maintenance",
    "/admin/maintenance",
    "Maintenance recharge",
    "मेंटेनेंस रिचार्ज",
    "maintenance.view",
    "maintenance",
  ),
  s(
    "features",
    "/admin/features",
    "Features and system health",
    "फ़ीचर और सिस्टम की स्थिति",
    "features.manage",
    "features",
  ),

  // Admissions
  s(
    "enquiries",
    "/admin/admissions",
    "Admission enquiries",
    "एडमिशन पूछताछ",
    "admissions.read",
    "enquiries",
    {
      filters: ["status"],
    },
  ),
  s(
    "enquiry",
    "/admin/admissions/[enquiryId]",
    "Enquiry",
    "पूछताछ",
    "admissions.read",
    "enquiries",
    {
      record: { enquiryId: "enquiry" },
    },
  ),
  s(
    "applications",
    "/admin/admissions/applications",
    "Applications",
    "आवेदन",
    "admissions.read",
    "applications",
    {
      filters: ["status"],
    },
  ),
  s(
    "application-new",
    "/admin/admissions/applications/new",
    "New application",
    "नया आवेदन",
    "admissions.manage",
    "applications",
  ),
  s(
    "application",
    "/admin/admissions/applications/[applicationId]",
    "Application",
    "आवेदन",
    "admissions.read",
    "applications",
    {
      record: { applicationId: "other" },
    },
  ),

  // Organisation
  s(
    "branches",
    "/admin/branches",
    "Branches",
    "शाखाएँ",
    "branches.read",
    "branches-programs",
  ),
  s(
    "branch",
    "/admin/branches/[branchId]",
    "Branch",
    "शाखा",
    "branches.read",
    "branches-programs",
    {
      record: { branchId: "other" },
    },
  ),
  s(
    "programs",
    "/admin/programs",
    "Programs",
    "प्रोग्राम",
    "programs.read",
    "branches-programs",
  ),
  s(
    "program",
    "/admin/programs/[programId]",
    "Program",
    "प्रोग्राम",
    "programs.read",
    "branches-programs",
    {
      record: { programId: "other" },
    },
  ),
  s(
    "public-site",
    "/admin/public-site",
    "Public website",
    "वेबसाइट",
    "public_site.manage",
    "public-site",
  ),

  // Academics
  s(
    "academics",
    "/admin/academics",
    "Academics",
    "अकादमिक",
    "academics.read",
    "school-structure",
  ),
  s(
    "classes",
    "/admin/academics/classes",
    "Classes",
    "कक्षाएँ",
    "academics.read",
    "school-structure",
  ),
  s(
    "class",
    "/admin/academics/classes/[classId]",
    "Class",
    "कक्षा",
    "academics.read",
    "school-structure",
    {
      record: { classId: "other" },
    },
  ),
  s(
    "section",
    "/admin/academics/sections/[sectionId]",
    "Section",
    "सेक्शन",
    "academics.read",
    "school-structure",
    {
      record: { sectionId: "section" },
    },
  ),
  s(
    "section-promote",
    "/admin/academics/sections/[sectionId]/promote",
    "Promote section",
    "सेक्शन को अगली कक्षा में भेजें",
    "enrollments.manage",
    "school-structure",
    {
      record: { sectionId: "section" },
    },
  ),
  s(
    "academic-year",
    "/admin/academics/years/[yearId]",
    "Academic year",
    "शैक्षणिक वर्ष",
    "academics.read",
    "school-structure",
    {
      record: { yearId: "other" },
    },
  ),
  s(
    "subjects",
    "/admin/academics/subjects",
    "Subjects",
    "विषय",
    "academics.read",
    "school-structure",
  ),
  s(
    "subject",
    "/admin/academics/subjects/[subjectId]",
    "Subject",
    "विषय",
    "academics.read",
    "school-structure",
    {
      record: { subjectId: "other" },
    },
  ),
  s(
    "coaching",
    "/admin/academics/coaching",
    "Courses and batches",
    "कोर्स और बैच",
    "academics.read",
    "coaching-structure",
  ),
  s(
    "course",
    "/admin/academics/coaching/courses/[courseId]",
    "Course",
    "कोर्स",
    "academics.read",
    "coaching-structure",
    {
      record: { courseId: "other" },
    },
  ),
  s(
    "batch",
    "/admin/academics/coaching/batches/[batchId]",
    "Batch",
    "बैच",
    "academics.read",
    "coaching-structure",
    {
      record: { batchId: "batch" },
    },
  ),

  // People
  s(
    "students",
    "/admin/students",
    "Students",
    "विद्यार्थी",
    "students.read",
    "students",
    { filters: ["q"] },
  ),
  s(
    "student-new",
    "/admin/students/new",
    "New student",
    "नया विद्यार्थी",
    "students.manage",
    "students",
  ),
  s(
    "student-import",
    "/admin/students/import",
    "Import students from Excel",
    "Excel से विद्यार्थी लाएँ",
    "students.manage",
    "students",
  ),
  s(
    "student",
    "/admin/students/[studentId]",
    "Student",
    "विद्यार्थी",
    "students.read",
    "students",
    {
      record: { studentId: "student" },
    },
  ),
  s(
    "guardians",
    "/admin/guardians",
    "Guardians",
    "अभिभावक",
    "guardians.read",
    "guardians",
    { filters: ["q"] },
  ),
  s(
    "guardians-verify",
    "/admin/guardians/verify",
    "Verify guardians",
    "अभिभावक verify करें",
    "guardians.verify",
    "guardians",
  ),
  s(
    "guardian-new",
    "/admin/guardians/new",
    "New guardian",
    "नया अभिभावक",
    "guardians.manage",
    "guardians",
  ),
  s(
    "guardian",
    "/admin/guardians/[guardianId]",
    "Guardian",
    "अभिभावक",
    "guardians.read",
    "guardians",
    {
      record: { guardianId: "guardian" },
    },
  ),
  s("staff-list", "/admin/staff", "Staff", "स्टाफ", "staff.read", "staff", {
    filters: ["q"],
  }),
  s(
    "staff-new",
    "/admin/staff/new",
    "New staff member",
    "नया स्टाफ",
    "staff.manage",
    "staff",
  ),
  s(
    "staff-member",
    "/admin/staff/[staffId]",
    "Staff member",
    "स्टाफ सदस्य",
    admin,
    "staff",
    {
      record: { staffId: "staff" },
    },
  ),
  s(
    "staff-me",
    "/admin/staff/me",
    "My staff profile",
    "मेरी स्टाफ प्रोफ़ाइल",
    admin,
    "staff",
  ),
  s(
    "my-salary",
    "/admin/staff/me/salary",
    "My salary slips",
    "मेरी वेतन पर्चियाँ",
    admin,
    "salary",
  ),
  s("leave", "/admin/leave", "Leave", "छुट्टी", "leave.request", "leave"),
  s(
    "leave-request",
    "/admin/leave/[leaveId]",
    "Leave and cover",
    "छुट्टी और substitute",
    "leave.decide",
    "leave",
    {
      record: { leaveId: "other" },
    },
  ),
  s(
    "staff-attendance",
    "/admin/leave/attendance",
    "Staff attendance",
    "स्टाफ हाज़िरी",
    "staff_attendance.mark",
    "staff-attendance",
    {
      filters: ["day"],
    },
  ),

  // Attendance
  s(
    "attendance",
    "/admin/attendance",
    "Attendance",
    "हाज़िरी",
    "attendance.read",
    "attendance",
    {
      filters: ["from", "to", "branch"],
    },
  ),
  s(
    "attendance-register",
    "/admin/attendance/sessions/[sessionId]",
    "Attendance register",
    "हाज़िरी रजिस्टर",
    "attendance.read",
    "attendance",
    {
      record: { sessionId: "other" },
    },
  ),

  // Exams
  s("exams", "/admin/exams", "Exams", "परीक्षाएँ", "exams.read", "exams-setup"),
  s(
    "exam-new",
    "/admin/exams/new",
    "New exam",
    "नई परीक्षा",
    "exams.manage",
    "exams-setup",
  ),
  s(
    "exam",
    "/admin/exams/[examId]",
    "Exam",
    "परीक्षा",
    "exams.read",
    "exams-setup",
    {
      record: { examId: "exam" },
    },
  ),
  s(
    "exam-results",
    "/admin/exams/[examId]/results",
    "Exam results",
    "परीक्षा परिणाम",
    "exams.read",
    "results-publishing",
    {
      record: { examId: "exam" },
    },
  ),
  s(
    "result-distribution",
    "/admin/exams/[examId]/distribution/[batchId]",
    "Result messages",
    "परिणाम संदेश",
    "exams.read",
    "result-messages",
    {
      record: { examId: "exam", batchId: "other" },
    },
  ),
  s(
    "mark-sheet",
    "/admin/exams/sheets/[sheetId]",
    "Mark entry",
    "अंक प्रविष्टि",
    "exams.read",
    "marks",
    {
      record: { sheetId: "other" },
    },
  ),
  s(
    "shared-class-tests",
    "/admin/exams/shared",
    "Shared class tests",
    "साझा किए गए class test",
    "exams.publish",
    "marks",
  ),
  s(
    "exam-analysis",
    "/admin/exams/analysis",
    "Result analysis",
    "परिणाम विश्लेषण",
    "exams.read",
    "exam-analysis",
    {
      filters: ["exam"],
    },
  ),
  s(
    "student-trend",
    "/admin/exams/analysis/student/[enrollmentId]",
    "Student result trend",
    "विद्यार्थी परिणाम ट्रेंड",
    "exams.read",
    "exam-analysis",
    {
      record: { enrollmentId: "enrollment" },
    },
  ),
  s(
    "result-publishing",
    "/admin/exams/distribute",
    "Send results to parents",
    "अभिभावकों को परिणाम भेजें",
    "exams.distribute",
    "result-messages",
    {
      filters: ["branch", "program"],
    },
  ),
  s(
    "report-cards",
    "/admin/exams/report-cards",
    "Report cards",
    "रिपोर्ट कार्ड",
    "exams.read",
    "report-cards",
  ),
  s(
    "report-card-view",
    "/admin/exams/report-cards/view",
    "Report card",
    "रिपोर्ट कार्ड",
    "exams.read",
    "report-cards",
  ),
  s(
    "result-settings",
    "/admin/exams/settings",
    "Result message settings",
    "परिणाम संदेश सेटिंग",
    "exams.configure_notifications",
    "result-messages",
  ),

  // Communication
  s("notices", "/admin/notices", "Notices", "सूचनाएँ", "notices.read", "notices"),
  s(
    "notice-new",
    "/admin/notices/new",
    "New notice",
    "नई सूचना",
    "notices.manage",
    "notices",
  ),
  s(
    "notice",
    "/admin/notices/[noticeId]",
    "Notice",
    "सूचना",
    "notices.read",
    "notices",
    {
      record: { noticeId: "other" },
    },
  ),
  s(
    "homework",
    "/admin/homework",
    "Homework and resources",
    "होमवर्क",
    "homework.read",
    "homework",
  ),
  s(
    "homework-new",
    "/admin/homework/new",
    "New homework",
    "नया होमवर्क",
    "homework.read",
    "homework",
  ),
  s(
    "homework-item",
    "/admin/homework/[itemId]",
    "Homework",
    "होमवर्क",
    "homework.read",
    "homework",
    {
      record: { itemId: "other" },
    },
  ),
  s(
    "messages-settings",
    "/admin/messages",
    "Messages settings",
    "मैसेज सेटिंग",
    "messages.read",
    "messages-settings",
  ),
  s(
    "message-history",
    "/admin/messages/history",
    "Message history",
    "मैसेज इतिहास",
    "messages.read",
    "message-history",
    {
      filters: ["show"],
    },
  ),
  s(
    "requests",
    "/admin/requests",
    "Parent requests",
    "अभिभावक अनुरोध",
    "complaints.read",
    "requests",
    {
      filters: ["show"],
    },
  ),
  s(
    "request",
    "/admin/requests/[requestId]",
    "Parent request",
    "अभिभावक अनुरोध",
    "complaints.read",
    "requests",
    {
      record: { requestId: "request" },
    },
  ),
  s(
    "family-history",
    "/admin/requests/family/[guardianId]",
    "Family history",
    "परिवार का इतिहास",
    "guardians.read",
    "requests",
    {
      record: { guardianId: "guardian" },
    },
  ),
  s(
    "meetings",
    "/admin/meetings",
    "Parent–teacher meetings",
    "अभिभावक-शिक्षक मीटिंग",
    "ptm.attend",
    "meetings",
  ),
  s(
    "meeting-day",
    "/admin/meetings/[dayId]",
    "Meeting day",
    "मीटिंग का दिन",
    "ptm.attend",
    "meetings",
    {
      record: { dayId: "other" },
    },
  ),

  // Timetable
  s(
    "timetable",
    "/admin/timetable",
    "Timetable",
    "समय-सारणी",
    "timetable.read",
    "timetable",
  ),
  s(
    "group-timetable",
    "/admin/timetable/[groupKey]",
    "Class timetable",
    "कक्षा की समय-सारणी",
    "timetable.read",
    "timetable",
    {
      record: { groupKey: "other" },
    },
  ),
  // Phase 59: lesson records
  s("lessons", "/admin/lessons", "Lessons", "पाठ", admin, "lessons"),
  s(
    "lesson-new",
    "/admin/lessons/new",
    "Record a lesson",
    "पाठ दर्ज करें",
    "lessons.record",
    "lessons",
  ),
  s(
    "lesson-detail",
    "/admin/lessons/[recordId]",
    "Lesson record",
    "पाठ रिकॉर्ड",
    admin,
    "lessons",
    { record: { recordId: "other" } },
  ),
  s(
    "lesson-coverage",
    "/admin/lessons/coverage",
    "Lesson coverage",
    "पाठ कवरेज",
    admin,
    "lessons",
  ),
  s(
    "lesson-coverage-detail",
    "/admin/lessons/coverage/[groupKey]/[subjectId]",
    "Lesson coverage of a subject",
    "विषय का पाठ कवरेज",
    admin,
    "lessons",
    { record: { groupKey: "other", subjectId: "other" } },
  ),
  // Phase 60: concepts, objectives, prerequisites, references
  s(
    "concepts",
    "/admin/concepts",
    "Concepts",
    "अवधारणाएँ",
    "concepts.read",
    "concepts",
  ),
  s(
    "concept-detail",
    "/admin/concepts/[conceptId]",
    "Concept",
    "अवधारणा",
    "concepts.read",
    "concepts",
    { record: { conceptId: "other" } },
  ),
  s(
    "references",
    "/admin/concepts/references",
    "Resource references",
    "संदर्भ सामग्री",
    "concepts.read",
    "concepts",
  ),
  s(
    "reference-detail",
    "/admin/concepts/references/[referenceId]",
    "Resource reference",
    "संदर्भ",
    "concepts.read",
    "concepts",
    { record: { referenceId: "other" } },
  ),
  // Phase 61: learning activities
  s(
    "activities",
    "/admin/activities",
    "Activities",
    "गतिविधियाँ",
    admin,
    "activities",
  ),
  s(
    "activity-new",
    "/admin/activities/new",
    "New activity",
    "नई गतिविधि",
    "activities.manage",
    "activities",
  ),
  s(
    "activity-detail",
    "/admin/activities/[activityId]",
    "Activity",
    "गतिविधि",
    admin,
    "activities",
    { record: { activityId: "other" } },
  ),
  s(
    "activity-preview",
    "/admin/activities/[activityId]/preview",
    "Activity preview",
    "गतिविधि पूर्वावलोकन",
    admin,
    "activities",
    { record: { activityId: "other" } },
  ),
  s(
    "age-bands",
    "/admin/activities/bands",
    "Age bands",
    "आयु वर्ग",
    "activities.configure",
    "activities",
  ),
  // Phase 62: student practice
  s(
    "practice",
    "/admin/practice",
    "Practice",
    "अभ्यास",
    "practice.enter",
    "practice",
  ),
  s(
    "practice-entry",
    "/admin/practice/[activityId]",
    "Enter practice answers",
    "अभ्यास के उत्तर दर्ज करें",
    "practice.enter",
    "practice",
    { record: { activityId: "other" } },
  ),
  s(
    "practice-settings",
    "/admin/practice/settings",
    "Practice retention",
    "अभ्यास रिकॉर्ड की अवधि",
    "practice.configure",
    "practice",
  ),
  // Phase 63: understanding evidence and teacher insights
  s(
    "insights",
    "/admin/insights",
    "Insights",
    "समझ के प्रमाण",
    "insights.read",
    "insights",
  ),
  s(
    "insight-concept",
    "/admin/insights/[conceptId]",
    "Concept insight",
    "अवधारणा पर प्रमाण",
    "insights.read",
    "insights",
    { record: { conceptId: "other" } },
  ),
  s(
    "insight-experience",
    "/admin/insights/[conceptId]/experience",
    "Choice and creative tasks",
    "चुनाव और रचनात्मक काम",
    "insights.read",
    "student-experience",
    { record: { conceptId: "other" } },
  ),
  s(
    "insight-student",
    "/admin/insights/students/[enrollmentId]",
    "Student's concepts",
    "विद्यार्थी की अवधारणाएँ",
    "insights.read",
    "insights",
    { record: { enrollmentId: "enrollment" } },
  ),
  s(
    "insight-settings",
    "/admin/insights/settings",
    "Insight settings",
    "प्रमाण की सेटिंग",
    "insights.configure",
    "insights",
  ),
  // Phase 64: interventions and parent partnership
  s(
    "interventions",
    "/admin/interventions",
    "Interventions",
    "हस्तक्षेप",
    "interventions.manage",
    "interventions",
  ),
  s(
    "intervention-new",
    "/admin/interventions/new",
    "Plan an intervention",
    "हस्तक्षेप की योजना",
    "interventions.manage",
    "interventions",
  ),
  s(
    "intervention",
    "/admin/interventions/[interventionId]",
    "Intervention",
    "हस्तक्षेप",
    "interventions.manage",
    "interventions",
    { record: { interventionId: "other" } },
  ),
  s(
    "intervention-tips",
    "/admin/interventions/tips/[conceptId]",
    "How to help at home",
    "घर पर कैसे मदद करें",
    "interventions.manage",
    "interventions",
    { record: { conceptId: "other" } },
  ),
  s(
    "intervention-talking-points",
    "/admin/interventions/meetings/[bookingId]",
    "Meeting talking points",
    "बैठक के बिंदु",
    "interventions.manage",
    "interventions",
    { record: { bookingId: "other" } },
  ),
  // Phase 66: repeatability and growth
  s(
    "onboarding",
    "/admin/onboarding",
    "Getting started",
    "शुरुआत",
    "features.manage",
    "onboarding",
  ),
  s(
    "costs",
    "/admin/costs",
    "Running costs",
    "चलाने का खर्च",
    "maintenance.view",
    "costs",
  ),
  s(
    "support",
    "/admin/support",
    "Help and support",
    "सहायता",
    "support.request",
    "support",
  ),
  s(
    "support-request",
    "/admin/support/[requestId]",
    "Support request",
    "सहायता अनुरोध",
    "support.request",
    "support",
    { record: { requestId: "other" } },
  ),
  s(
    "library",
    "/admin/concepts/library",
    "Shared library",
    "साझा संग्रह",
    "concepts.read",
    "library",
  ),
  // Phase 69: a student's learning history (teachers: students in their groups)
  s(
    "learning-history",
    "/admin/students/[studentId]/history",
    "Learning history",
    "सीखने का इतिहास",
    "students.learning_history",
    "learning-history",
    {
      record: { studentId: "student" },
    },
  ),
  // Phase 70: growth profiles and their rubrics
  s(
    "growth",
    "/admin/growth",
    "Growth profiles",
    "विकास प्रोफ़ाइल",
    "growth.record",
    "growth",
  ),
  s(
    "student-growth",
    "/admin/students/[studentId]/growth",
    "Student growth profiles",
    "विद्यार्थी की विकास प्रोफ़ाइल",
    "growth.record",
    "growth",
    {
      record: { studentId: "student" },
    },
  ),
  s(
    "growth-snapshot",
    "/admin/students/[studentId]/growth/[snapshotId]",
    "Growth profile",
    "विकास प्रोफ़ाइल",
    "growth.record",
    "growth",
    {
      record: { studentId: "student", snapshotId: "other" },
    },
  ),
  // Phase 71: support paths and suggestions
  s(
    "support-paths",
    "/admin/support-paths",
    "Support paths",
    "सहायता पथ",
    "insights.read",
    "support-paths",
  ),
  s(
    "support-path",
    "/admin/support-paths/[pathId]",
    "Support path",
    "सहायता पथ",
    "insights.read",
    "support-paths",
    {
      record: { pathId: "other" },
    },
  ),
  s(
    "support-suggestions",
    "/admin/support-paths/suggestions",
    "Support suggestions",
    "सहायता सुझाव",
    "insights.record",
    "support-paths",
  ),
  // Phase 56: unusual-activity alerts and sign-in security
  s(
    "security-alerts",
    "/admin/security-alerts",
    "Security alerts",
    "सुरक्षा चेतावनियाँ",
    "security.alerts",
    "security",
    { filters: ["status"] },
  ),
  // Phase 77: visitors and pickup at the gate
  s(
    "visitors",
    "/admin/visitors",
    "Visitors",
    "आगंतुक",
    "visitors.record",
    "gate",
  ),
  s(
    "pickups",
    "/admin/pickups",
    "Pickup at the gate",
    "गेट पर बच्चे को सौंपना",
    "pickups.release",
    "gate",
  ),
  s(
    "student-pickup",
    "/admin/pickups/[studentId]",
    "Student pickup",
    "छात्र को सौंपना",
    "pickups.release",
    "gate",
    { record: { studentId: "student" } },
  ),
  // Phase 76: inventory and repairs
  s(
    "inventory",
    "/admin/inventory",
    "Inventory",
    "सामान का भंडार",
    "inventory.read",
    "inventory",
  ),
  s(
    "inventory-item",
    "/admin/inventory/[itemId]",
    "Inventory item",
    "भंडार का सामान",
    "inventory.read",
    "inventory",
    { record: { itemId: "other" } },
  ),
  s(
    "repairs",
    "/admin/repairs",
    "Repairs",
    "मरम्मत",
    "repairs.report",
    "repairs",
    { filters: ["status"] },
  ),
  s(
    "repair",
    "/admin/repairs/[requestId]",
    "Repair request",
    "मरम्मत अनुरोध",
    "repairs.report",
    "repairs",
    { record: { requestId: "other" } },
  ),
  // Phase 75: certificates and ID cards
  s(
    "student-certificates",
    "/admin/students/[studentId]/certificates",
    "Certificates and ID cards",
    "प्रमाणपत्र और पहचान पत्र",
    "certificates.manage",
    "certificates",
    { record: { studentId: "student" } },
  ),
  // Phase 74: early-warning indicators
  s(
    "early-warning",
    "/admin/early-warning",
    "Early warnings",
    "शुरुआती चेतावनी",
    "early_warning.review",
    "early-warning",
    { filters: ["status"] },
  ),
  s(
    "early-warning-flag",
    "/admin/early-warning/[flagId]",
    "Early warning",
    "शुरुआती चेतावनी",
    "early_warning.review",
    "early-warning",
    { record: { flagId: "other" } },
  ),
  s(
    "early-warning-settings",
    "/admin/early-warning/settings",
    "Early-warning thresholds",
    "चेतावनी की सीमाएँ",
    "early_warning.manage",
    "early-warning",
  ),
  // Phase 73: parent updates
  s(
    "parent-updates",
    "/admin/parent-updates",
    "Parent updates",
    "अभिभावकों को अपडेट",
    "parent_updates.write",
    "parent-updates",
  ),
  s(
    "parent-update-new",
    "/admin/parent-updates/new",
    "Write a parent update",
    "अभिभावक अपडेट लिखें",
    "parent_updates.write",
    "parent-updates",
  ),
  s(
    "parent-update",
    "/admin/parent-updates/[updateId]",
    "Parent update",
    "अभिभावक अपडेट",
    "parent_updates.write",
    "parent-updates",
    { record: { updateId: "other" } },
  ),
  s(
    "parent-update-settings",
    "/admin/parent-updates/settings",
    "Parent update types and limits",
    "अपडेट के प्रकार और सीमा",
    "parent_updates.manage",
    "parent-updates",
  ),
  s(
    "parent-update-review",
    "/admin/parent-updates/review",
    "Parent updates: monthly review",
    "अभिभावक अपडेट: मासिक समीक्षा",
    "parent_updates.manage",
    "parent-updates",
    { filters: ["month"] },
  ),
  // Phase 65: impact validation pilot (owner only; teachers answer the anonymous form)
  s(
    "impact",
    "/admin/impact",
    "Impact pilot",
    "प्रभाव की जाँच",
    "impact.manage",
    "impact",
  ),
  s(
    "impact-new",
    "/admin/impact/new",
    "Set up an evaluation",
    "मूल्यांकन बनाएँ",
    "impact.manage",
    "impact",
  ),
  s(
    "impact-evaluation",
    "/admin/impact/[evaluationId]",
    "Evaluation",
    "मूल्यांकन",
    "impact.manage",
    "impact",
    { record: { evaluationId: "other" } },
  ),
  s(
    "impact-report",
    "/admin/impact/reports/[reportId]",
    "Impact report",
    "प्रभाव रिपोर्ट",
    "impact.manage",
    "impact",
    { record: { reportId: "other" } },
  ),
  s(
    "impact-feedback",
    "/admin/impact/feedback/[formId]",
    "Pilot feedback form",
    "पायलट फ़ीडबैक फ़ॉर्म",
    "impact.respond",
    "impact",
    { record: { formId: "other" } },
  ),
  s(
    "syllabus-progress",
    "/admin/timetable/[groupKey]/progress",
    "Syllabus progress",
    "सिलेबस प्रगति",
    "timetable.read",
    "syllabus",
    {
      record: { groupKey: "other" },
    },
  ),
  s(
    "syllabus",
    "/admin/timetable/syllabus",
    "Syllabus units",
    "सिलेबस",
    "syllabus.manage",
    "syllabus",
  ),

  // Fees and money
  s(
    "fee-structures",
    "/admin/fees",
    "Fee structures",
    "फीस ढाँचा",
    "fees.read",
    "fee-structures",
  ),
  s(
    "fee-structure-new",
    "/admin/fees/structures/new",
    "New fee structure",
    "नया फीस ढाँचा",
    "fees.configure",
    "fee-structures",
  ),
  s(
    "fee-structure",
    "/admin/fees/structures/[structureId]",
    "Fee structure",
    "फीस ढाँचा",
    "fees.read",
    "fee-structures",
    {
      record: { structureId: "other" },
    },
  ),
  s(
    "fee-head",
    "/admin/fees/heads/[headId]",
    "Fee head",
    "फीस मद",
    "fees.read",
    "fee-structures",
    {
      record: { headId: "other" },
    },
  ),
  s(
    "fee-account",
    "/admin/fees/accounts/[accountId]",
    "Fee account",
    "फीस खाता",
    "fees.read",
    "fee-accounts",
    {
      record: { accountId: "feeAccount" },
    },
  ),
  s(
    "monthly-bills",
    "/admin/fees/bills",
    "Monthly bills",
    "महीने के बिल",
    "fees.read",
    "invoices",
  ),
  s(
    "invoices",
    "/admin/fees/invoices",
    "Invoices",
    "बिल",
    "fees.read",
    "invoices",
    {
      filters: ["month", "status"],
    },
  ),
  s(
    "invoice",
    "/admin/fees/invoices/[invoiceId]",
    "Invoice",
    "बिल",
    "fees.read",
    "invoices",
    {
      record: { invoiceId: "other" },
    },
  ),
  s(
    "payments",
    "/admin/fees/payments",
    "Payments",
    "भुगतान",
    "fees.read",
    "payments",
  ),
  s(
    "payment",
    "/admin/fees/payments/[paymentId]",
    "Payment",
    "भुगतान",
    "fees.read",
    "payments",
    {
      record: { paymentId: "other" },
    },
  ),
  s(
    "fee-reports",
    "/admin/fees/reports",
    "Fee reports",
    "फीस रिपोर्ट",
    "fees.read",
    "fee-reports",
    {
      filters: ["from", "to"],
    },
  ),
  s(
    "refunds",
    "/admin/fees/refunds",
    "Refunds",
    "रिफंड",
    "fees.read",
    "refunds",
  ),
  s(
    "expenses",
    "/admin/fees/expenses",
    "Expenses",
    "खर्च",
    "expenses.read",
    "expenses-cashbook",
    {
      filters: ["from", "to"],
    },
  ),
  s(
    "cashbook",
    "/admin/fees/cashbook",
    "Cashbook",
    "कैशबुक",
    "expenses.read",
    "expenses-cashbook",
    {
      filters: ["from", "to"],
    },
  ),
  s("salary", "/admin/salary", "Salary", "वेतन", "salary.read", "salary"),
  s(
    "salary-pay",
    "/admin/salary/pay",
    "Pay salaries",
    "वेतन देना",
    "salary.read",
    "salary",
  ),
  s(
    "salary-staff",
    "/admin/salary/[staffId]",
    "Staff salary",
    "स्टाफ का वेतन",
    "salary.read",
    "salary",
    { record: { staffId: "staff" } },
  ),
  s(
    "online-payments",
    "/admin/fees/online",
    "Online payments",
    "ऑनलाइन भुगतान",
    "fees.read",
    "online-payments",
    {
      filters: ["month"],
    },
  ),

  // Work
  s("tasks", "/admin/tasks", "Tasks", "काम", admin, "tasks"),
  s("task", "/admin/tasks/[taskId]", "Task", "काम", admin, "tasks", {
    record: { taskId: "other" },
  }),
  s(
    "access-grants",
    "/admin/tasks/access",
    "Temporary access",
    "अस्थायी पहुँच",
    "roles.manage",
    "access",
  ),
  s("approvals", "/admin/approvals", "Approvals", "अनुमोदन", admin, "approvals"),

  // AI CarryON
  s(
    "carryon",
    "/admin/carryon",
    "AI CarryON",
    "AI CarryON",
    "carryon.read",
    "carryon",
  ),
  s(
    "youtube-channel",
    "/admin/carryon/youtube",
    "YouTube channel",
    "YouTube चैनल",
    "carryon.read",
    "youtube",
  ),
  s(
    "promo-shorts",
    "/admin/carryon/promos",
    "Promo Shorts",
    "प्रोमो Shorts",
    "carryon.read",
    "promo-shorts",
  ),
  s(
    "promo-sources",
    "/admin/carryon/promos/sources",
    "Photos, admissions, fees and toppers for Shorts",
    "Shorts के लिए फ़ोटो, एडमिशन, फीस और टॉपर",
    "carryon.manage",
    "promo-shorts",
  ),
  s(
    "carryon-archive",
    "/admin/carryon/archive",
    "Earlier CarryON work",
    "CarryON का पुराना काम",
    "carryon.read",
    "carryon",
  ),
];

export const SCREEN_KEYS = SCREENS.map((x) => x.key);
const byKey = new Map(SCREENS.map((x) => [x.key, x]));

export function screenByKey(key: string): Screen | null {
  return byKey.get(key) ?? null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Segments of a route pattern, e.g. ["admin", "students", "[studentId]"]. */
const segmentsOf = (path: string) => path.split("/").filter(Boolean);

export type ScreenMatch = {
  screen: Screen;
  /** The record ids in the path, by kind; only uuids are kept. */
  records: Partial<Record<RecordKind, string>>;
};

/**
 * The screen for a browser path (the panel sends `location.pathname`), or null. A literal segment beats a `[param]`,
 * so `/admin/students/new` is the "new student" screen and not a student called "new".
 */
export function matchScreen(pathname: string): ScreenMatch | null {
  const parts = segmentsOf(pathname.split(/[?#]/)[0] ?? "");
  let best: { match: ScreenMatch; literals: number } | null = null;
  for (const screen of SCREENS) {
    const pattern = segmentsOf(screen.path);
    if (pattern.length !== parts.length) continue;
    const records: ScreenMatch["records"] = {};
    let literals = 0;
    let ok = true;
    for (let i = 0; i < pattern.length && ok; i++) {
      const p = pattern[i]!;
      const v = decodeURIComponent(parts[i]!);
      if (p.startsWith("[")) {
        const kind = screen.record?.[p.slice(1, -1)];
        if (kind && kind !== "other" && UUID.test(v)) records[kind] = v;
      } else if (p === v) literals++;
      else ok = false;
    }
    if (ok && (!best || literals > best.literals))
      best = { match: { screen, records }, literals };
  }
  return best?.match ?? null;
}

/** The link for a screen with its `[param]` segments filled in, or null when a needed id is missing. */
export function screenHref(
  screen: Screen,
  ids: Partial<Record<string, string>>,
  filters: Partial<Record<ScreenFilter, string>> = {},
): string | null {
  const path = segmentsOf(screen.path).map((p) => {
    if (!p.startsWith("[")) return p;
    const value = ids[p.slice(1, -1)];
    return value ? encodeURIComponent(value) : null;
  });
  if (path.some((p) => p === null)) return null;
  const query = new URLSearchParams();
  for (const f of screen.filters ?? []) {
    const v = filters[f];
    if (v) query.set(f, v);
  }
  const q = query.toString();
  return `/${path.join("/")}${q ? `?${q}` : ""}`;
}

export function screenName(screen: Screen, language: "hi" | "en") {
  return language === "hi" ? screen.hi : screen.en;
}
