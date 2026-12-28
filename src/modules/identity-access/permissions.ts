/**
 * The permission catalogue (README §5, §45.3, ADR-0005). Permissions are CODE-DEFINED keys: they are
 * listed here, copied into the `permissions` table by `syncPermissionCatalogue()`, and checked by key.
 * Roles are tenant data that bundle these keys; a key that is not in this file can never be granted.
 *
 * Only modules that already exist (as placeholders) have keys today. A later phase adds its own keys
 * here (and to the owner template) in the same change as its code. Finer keys such as approve and
 * export arrive with the phases that need them.
 */
export const PERMISSIONS = {
  "portal.admin.access": {
    module: "portal",
    description: "Open the admin and staff dashboard.",
  },
  "portal.parent.access": {
    module: "portal",
    description: "Open the parent portal.",
  },
  "portal.student.access": {
    module: "portal",
    description: "Open the student portal.",
  },
  "admissions.read": {
    module: "admissions",
    description: "View admission enquiries and applications.",
  },
  "admissions.manage": {
    module: "admissions",
    description: "Create and update admission enquiries and applications.",
  },
  "admissions.approve": {
    module: "admissions",
    description:
      "Approve or reject an admission application that has been submitted for approval.",
  },
  "enrollments.manage": {
    module: "enrollments",
    description:
      "Activate an approved application into an enrollment, and withdraw, complete or reopen enrollments.",
  },
  "academics.read": {
    module: "academics",
    description:
      "View academic years, school classes, sections and subjects in the branches you work in.",
  },
  "academics.manage": {
    module: "academics",
    description:
      "Create, rename and archive classes, sections and subjects in your branches. Academic years need all-branch access.",
  },
  "students.read": {
    module: "students",
    description: "View student records.",
  },
  "students.learning_history": {
    module: "students",
    description:
      "See a student's learning history (lessons, homework statuses, practice, teacher notes). Teachers: only students in groups they teach; others: their branches. Every look is recorded.",
  },
  "students.manage": {
    module: "students",
    description: "Create and update student records.",
  },
  "students.portal": {
    module: "students",
    description:
      "Give an enrolled student a login to the student portal (timetable, homework, results), or take it away.",
  },
  "guardians.read": {
    module: "guardians",
    description:
      "View guardians, their contact details and which students they are linked to.",
  },
  "guardians.manage": {
    module: "guardians",
    description:
      "Create and edit guardians and link them to students. Does not verify a link.",
  },
  "guardians.verify": {
    module: "guardians",
    description:
      "Verify a guardian's link to a student, or revoke it. Verified links are what give a parent access.",
  },
  "guardians.portal": {
    module: "guardians",
    description:
      "Give a guardian with a verified link a parent-portal login (by email), or take it away.",
  },
  "guardians.onboard": {
    module: "guardians",
    description:
      "For many verified guardians at once: make parent logins, send the invitations, and record that they agreed to messages.",
  },
  "attendance.read": {
    module: "attendance",
    description: "View attendance.",
  },
  "attendance.manage": {
    module: "attendance",
    description:
      "Mark attendance, as a draft and then submitted, for the classes and batches you are assigned to teach.",
  },
  "attendance.review": {
    module: "attendance",
    description:
      "View all submitted attendance in your branches, with its correction history.",
  },
  "attendance.notify": {
    module: "attendance",
    description:
      "Send WhatsApp or email to the parents of students marked absent on a submitted register (teachers: own classes and batches only).",
  },
  "attendance.correct": {
    module: "attendance",
    description:
      "Correct a submitted attendance mark, with a reason (owner only by default).",
  },
  "exams.read": {
    module: "exams",
    description:
      "Open examinations. Teachers see only the papers they are assigned to mark.",
  },
  "exams.manage": {
    module: "exams",
    description:
      "Set up grade scales, examinations and their papers (subjects and maximum marks).",
  },
  "exams.enter": {
    module: "exams",
    description:
      "Enter and submit marks for the subjects and classes or batches you are assigned to teach.",
  },
  "exams.approve": {
    module: "exams",
    description:
      "Check submitted marks and approve them, or correct them with a reason. Never marks you entered yourself.",
  },
  "exams.publish": {
    module: "exams",
    description:
      "Publish approved results, and correct published marks with a reason. Never marks you entered yourself.",
  },
  "exams.distribute": {
    module: "exams",
    description:
      "Send parents a private “result available” message for published results (never the marks), in your branches.",
  },
  "exams.resend": {
    module: "exams",
    description:
      "Resend one parent's result message, or retry failed ones. Never changes or republishes a result.",
  },
  "exams.configure_notifications": {
    module: "exams",
    description:
      "Choose whether parents are messaged automatically when results are published, and whether parents see ranks.",
  },
  "exams.report_cards": {
    module: "exams",
    description:
      "Generate, preview and download report cards from published results, in your branches.",
  },
  "notices.read": {
    module: "notices",
    description: "View institute notices and who they are for.",
  },
  "notices.manage": {
    module: "notices",
    description:
      "Write notice drafts, choose their audience, publish and expire them. Branch-limited staff reach only their branches.",
  },
  "homework.read": {
    module: "homework",
    description:
      "Open homework and learning resources. Teachers see the items of the classes and batches they teach.",
  },
  "homework.manage": {
    module: "homework",
    description:
      "Write homework and share resources (files up to 10 MB) for the classes and batches you teach, publish and archive them.",
  },
  "homework.review": {
    module: "homework",
    description:
      "See every homework and resource item in your branches and archive any of them.",
  },
  "timetable.read": {
    module: "timetable",
    description:
      "View published timetables. Teachers see the classes and batches they teach and their own week.",
  },
  "timetable.manage": {
    module: "timetable",
    description:
      "Plan classrooms, periods and weekly slots in your branches, and publish them once nothing clashes.",
  },
  "syllabus.manage": {
    module: "syllabus",
    description:
      "Write the syllabus units of subjects in your branches, and see every class's lesson progress there.",
  },
  "syllabus.progress": {
    module: "syllabus",
    description:
      "Record lesson progress (planned, in progress, completed) for the classes and subjects you teach.",
  },
  "fees.read": {
    module: "fees",
    description: "View fee structures, invoices and payments.",
  },
  "fees.manage": {
    module: "fees",
    description:
      "Make and cancel invoices, and reverse payments and allocations. Does not change fee heads or fee structures.",
  },
  "fees.collect": {
    module: "fees",
    description:
      "Record payments received (cash, UPI, bank transfer) and allocate them to invoices. Cannot reverse them.",
  },
  "fees.propose": {
    module: "fees",
    description:
      "Propose a change to a fee structure for someone else to approve, when the institute requires approval for fee changes.",
  },
  "fees.configure": {
    module: "fees",
    description:
      "Create, change and archive fee heads and fee structures (owner only until approvals exist).",
  },
  "fees.refund": {
    module: "fees",
    description:
      "Ask for a refund from the part of a payment not applied to invoices. Someone else approves it.",
  },
  "fees.refund_approve": {
    module: "fees",
    description:
      "Approve or reject refunds others asked for (owner only by default). Never your own.",
  },
  "fees.adjust": {
    module: "fees",
    description:
      "Write off or correct part of an invoice, with a reason, and reverse such an adjustment (owner only by default).",
  },
  "fees.export": {
    module: "fees",
    description:
      "Download fee, cashbook and expense reports as files. Every download is recorded.",
  },
  "expenses.read": {
    module: "expenses",
    description: "See expenses, their bills, and the daily cashbook.",
  },
  "expenses.record": {
    module: "expenses",
    description: "Record expenses paid by the institute, with the bill.",
  },
  "expenses.manage": {
    module: "expenses",
    description:
      "Set up expense categories and void an expense recorded by mistake, with a reason.",
  },
  "salary.read": {
    module: "salary",
    description:
      "See what the staff of your branches earn: salaries, advances and payments.",
  },
  "salary.manage": {
    module: "salary",
    description:
      "Set salaries, give advances and pay salaries in your branches. Never set your own salary.",
  },
  "leave.request": {
    module: "leave",
    description: "Ask for your own leave and mark your own attendance.",
  },
  "leave.decide": {
    module: "leave",
    description:
      "Approve or reject others' leave in your branches, set leave types and assign substitutes. Never your own leave.",
  },
  "staff_attendance.mark": {
    module: "staff_attendance",
    description: "Mark and correct staff attendance in your branches.",
  },
  "complaints.read": {
    module: "complaints",
    description:
      "See complaints, queries and meeting requests from families in your branches, and their history.",
  },
  "complaints.manage": {
    module: "complaints",
    description:
      "Assign, answer, prioritise and resolve complaints, queries and meeting requests, and raise one for a family.",
  },
  "reports.view": {
    module: "reports",
    description:
      "Open the Command Centre, charts and owner reports. Each figure still needs the permission of the records behind it.",
  },
  "reports.export": {
    module: "reports",
    description:
      "Download owner reports as CSV. Every download is recorded in the audit log.",
  },
  "assistant.use": {
    module: "assistant",
    description:
      "Ask the AI Institute Assistant questions in Hindi or English. Each answer uses only what you may already see; actions run only after you confirm.",
  },
  "assistant.manage": {
    module: "assistant",
    description:
      "Set the assistant's monthly AI budget and switches, and see its usage (owner only).",
  },
  "assistant.contacts": {
    module: "assistant",
    description:
      "See phone numbers in assistant answers and tap to call (owner by default). Without it the assistant names people but shows no numbers.",
  },
  "maintenance.view": {
    module: "maintenance",
    description:
      "See the monthly Institute OS maintenance charge, what it covers and which months are paid (owner only).",
  },
  "lessons.record": {
    module: "lessons",
    description:
      "Record what you taught each day for the classes, batches and subjects you teach (or cover as a substitute), confirm and correct your own records.",
  },
  "lessons.read": {
    module: "lessons",
    description:
      "Read every lesson record and the syllabus coverage of classes and batches in your branches.",
  },
  "lessons.review": {
    module: "lessons",
    description:
      "Mark a confirmed lesson record in your branches as seen, with a comment. Never changes what the teacher recorded.",
  },
  "concepts.read": {
    module: "concepts",
    description:
      "Read the institute's concepts with their objectives, prerequisites and the published resource references.",
  },
  "concepts.edit": {
    module: "concepts",
    description:
      "Add and review objectives and prerequisites of concepts (teachers: subjects they teach; others: their branches).",
  },
  "references.manage": {
    module: "references",
    description:
      "Add resource references (textbook pages, worksheets, videos, notes), publish and archive your own.",
  },
  "references.authorise": {
    module: "references",
    description:
      "Record on what terms the institute may use a reference (owned, publisher licence, open licence), which AI processing needs.",
  },
  "activities.manage": {
    module: "activities",
    description:
      "Make, approve and publish learning activities for concepts you may edit, to classes and batches of the right age band.",
  },
  "activities.configure": {
    module: "activities",
    description:
      "Set the institute's age bands, the question types each band allows and the age band of each class or batch.",
  },
  "practice.enter": {
    module: "practice",
    description:
      "Type in the answers from printed worksheets for the classes and batches you teach, see who has practised, and write a comment on a child's attempt. Never changes what a child answered on screen.",
  },
  "practice.configure": {
    module: "practice",
    description:
      "Set how long students' practice attempts are kept before they are erased.",
  },
  "insights.read": {
    module: "insights",
    description:
      "See the evidence of how students are doing on each concept (practice, checks, observations) and the suggested next steps, for the classes and batches you teach or, with syllabus management, in your branches. Never shown to students or parents.",
  },
  "insights.record": {
    module: "insights",
    description:
      "Rate open answers and checks, write dated observations, record retention checks, and confirm or dismiss suggested common mistakes and next steps, for the classes and batches you may see.",
  },
  "insights.configure": {
    module: "insights",
    description:
      "Set how much evidence is needed before any conclusion is shown, and how many days after teaching a concept is checked again.",
  },
  "interventions.manage": {
    module: "interventions",
    description:
      "Plan and record what you did about a concept for a class, a small group or a child (reteach, small group, extra practice, a talk with the parents), follow it up against new evidence, and write “how to help at home” tips for the weekly parent note. Your classes, or your branches with syllabus management.",
  },
  "impact.manage": {
    module: "impact",
    description:
      "Run the impact pilot: set up evaluations (cohort and measures fixed before the start), record the numbers, open feedback forms, write the honest report and its improvement plan, and export it. Owner only.",
  },
  "impact.respond": {
    module: "impact",
    description:
      "Answer the anonymous teacher feedback form of an impact pilot that covers a class or batch you teach.",
  },
  "resources.share": {
    module: "resources",
    description:
      "Share your own published worksheet, video link or note with teachers at other institutes, and withdraw it. Nothing about students, parents or staff is ever shared.",
  },
  "growth.record": {
    module: "growth",
    description:
      "Write, correct and confirm a student's growth profile from recorded evidence: teachers for students in a group they teach, others for their branches. Never a score or a rank.",
  },
  "early_warning.review": {
    module: "early_warning",
    description:
      "See early-warning flags (attendance, a drop in a student's own exam results) with their evidence and record what was done: teachers for students in a group they teach, reviewers for their branches. Never shown to students or families.",
  },
  "early_warning.manage": {
    module: "early_warning",
    description: "Set the early-warning thresholds and run a scan now.",
  },
  "inventory.read": {
    module: "inventory",
    description: "See the stock of items in your branches and their movements.",
  },
  "inventory.manage": {
    module: "inventory",
    description:
      "Add items, record stock received, issued and adjusted (with a reason), set reorder levels and archive items in your branches.",
  },
  "repairs.report": {
    module: "repairs",
    description:
      "Report something that needs repair in your branches and follow the requests you reported.",
  },
  "repairs.manage": {
    module: "repairs",
    description:
      "See every repair request in your branches, assign and progress them, and close them with a note and an optional cost.",
  },
  "security.alerts": {
    module: "security",
    description:
      "See and acknowledge unusual-activity alerts: large exports, many failed sign-ins, a new device signing in at night, two-factor turned off.",
  },
  "visitors.record": {
    module: "visitors",
    description:
      "Record visitors entering and leaving your branches and see the visitor log.",
  },
  "visitors.manage": {
    module: "visitors",
    description:
      "Set how long visitors' personal details are kept before they are erased.",
  },
  "pickups.release": {
    module: "pickups",
    description:
      "At the gate, release a student of your branches to an authorised person or verified guardian, and record refused attempts.",
  },
  "pickups.manage": {
    module: "pickups",
    description:
      "Add and revoke the people authorised to collect a student of your branches.",
  },
  "certificates.manage": {
    module: "certificates",
    description:
      "Issue and revoke certificates and student ID cards for students in your branches, and download them. Issued documents never change.",
  },
  "parent_updates.write": {
    module: "parent_updates",
    description:
      "Write and confirm short updates to a student's guardians (progress and how to help, a milestone), and send confirmed ones: teachers for students in a group they teach, others for their branches.",
  },
  "parent_updates.manage": {
    module: "parent_updates",
    description:
      "Choose the parent update types, how often a guardian may get each and the language, and read the monthly review of consent, delivery and frequency.",
  },
  "growth.manage": {
    module: "growth",
    description:
      "Load the stage rubrics and edit what each dimension means and what evidence supports it.",
  },
  "support.request": {
    module: "support",
    description:
      "Ask the Institute OS provider for help and read the answers to your own requests.",
  },
  "support.view_all": {
    module: "support",
    description:
      "Read every support request of the institute and its answers. Owner only.",
  },
  "features.manage": {
    module: "features",
    description:
      "Switch institute features (such as the education features) on or off, see the system's health and set the education AI budget (owner only).",
  },
  "ptm.attend": {
    module: "ptm",
    description:
      "See your own parent–teacher meetings and record how each one went.",
  },
  "ptm.manage": {
    module: "ptm",
    description:
      "Set up parent–teacher meeting days in your branches: teachers, hours, booking for a family and outcomes.",
  },
  "approvals.decide": {
    module: "approvals",
    description:
      "Approve or reject requests that the institute's approval policies send to approvers, in your branches. Never your own request unless the policy allows it.",
  },
  "approvals.manage": {
    module: "approvals",
    description:
      "Choose which actions need approval and who approves them (owner only).",
  },
  "tasks.manage": {
    module: "tasks",
    description:
      "Create tasks and assign them to staff in your branches, review completed work, reassign and cancel. Everyone sees and works on their own tasks without this.",
  },
  "messages.read": {
    module: "messages",
    description:
      "See the message settings, opt-outs and the history of messages sent to guardians, with failures and retries.",
  },
  "messages.manage": {
    module: "messages",
    description:
      "Choose which messages the institute sends on which channel, set quiet hours, approve fee reminders and record opt-outs (owner only).",
  },
  "messages.resend": {
    module: "messages",
    description:
      "Send a payment's receipt again on WhatsApp to the guardians who may receive it, and see its delivery status.",
  },
  "messages.usage": {
    module: "messages",
    description:
      "See how many messages were handed to the WhatsApp provider this month (paid messages).",
  },
  "carryon.read": {
    module: "carryon",
    description:
      "See the AI CarryON workspace: Promo Shorts, branding profile, AI budget and AI usage.",
  },
  "carryon.manage": {
    module: "carryon",
    description:
      "Set up AI CarryON, make, approve and send Promo Shorts, change its branding profile and AI budget, and connect or disconnect its YouTube channel (owner only).",
  },
  "branches.read": {
    module: "branches",
    description: "View branches and the programs each branch offers.",
  },
  "branches.manage": {
    module: "branches",
    description:
      "Create, edit and archive branches, and choose which programs each branch offers.",
  },
  "programs.read": {
    module: "programs",
    description: "View programs such as School and Coaching.",
  },
  "programs.manage": {
    module: "programs",
    description: "Create, edit and archive programs.",
  },
  "public_site.manage": {
    module: "public_site",
    description:
      "Edit the public website's text and choose which branches and programs it lists.",
  },
  "staff.read": {
    module: "staff",
    description:
      "View staff records in your branches and see who has access to the institute.",
  },
  "staff.manage": {
    module: "staff",
    description:
      "Create, edit, archive and link staff records in your branches, and give and take away access to the institute (owner only).",
  },
  "roles.read": {
    module: "roles",
    description: "View roles and their permissions.",
  },
  "roles.manage": {
    module: "roles",
    description: "Assign and remove roles (owner only).",
  },
  "audit.read": {
    module: "audit",
    description: "Read the activity log.",
  },
} as const satisfies Record<string, { module: string; description: string }>;

export type PermissionKey = keyof typeof PERMISSIONS;

export const PERMISSION_KEYS = Object.keys(PERMISSIONS) as PermissionKey[];

export function isPermissionKey(value: string): value is PermissionKey {
  return Object.prototype.hasOwnProperty.call(PERMISSIONS, value);
}

/** Which permission opens each admin section (the portal permission is checked first). */
export const ADMIN_SECTION_PERMISSIONS: Readonly<
  Record<string, PermissionKey>
> = {
  admissions: "admissions.read",
  branches: "branches.read",
  programs: "programs.read",
  academics: "academics.read",
  "public-site": "public_site.manage",
  students: "students.read",
  guardians: "guardians.read",
  staff: "staff.read",
  attendance: "attendance.read",
  exams: "exams.read",
  notices: "notices.read",
  homework: "homework.read",
  timetable: "timetable.read",
  fees: "fees.read",
  salary: "salary.read",
  messages: "messages.read",
  // Everyone in the admin portal has their own tasks; managing others' needs tasks.manage (checked by the services).
  tasks: "portal.admin.access",
  approvals: "approvals.decide",
  carryon: "carryon.read",
  leave: "leave.request",
  requests: "complaints.read",
  // Phase 51: teachers see the days they sit on; ptm.manage roles hold ptm.attend too.
  meetings: "ptm.attend",
  "command-centre": "reports.view",
  reports: "reports.view",
  assistant: "assistant.use",
  maintenance: "maintenance.view",
  features: "features.manage",
  lessons: "lessons.read",
  concepts: "concepts.read",
  activities: "activities.manage",
  practice: "practice.enter",
  insights: "insights.read",
  interventions: "interventions.manage",
  impact: "impact.manage",
  growth: "growth.record",
  "support-paths": "insights.read",
  "parent-updates": "parent_updates.write",
  "early-warning": "early_warning.review",
  inventory: "inventory.read",
  repairs: "repairs.report",
  visitors: "visitors.record",
  "security-alerts": "security.alerts",
  pickups: "pickups.release",
  onboarding: "features.manage",
  costs: "maintenance.view",
  support: "support.request",
};

/** Sections that also open with another permission (Phase 59: teachers record lessons without reading everyone's). */
export const ADMIN_SECTION_ALSO: Readonly<Record<string, PermissionKey[]>> = {
  lessons: ["lessons.record"],
  activities: ["activities.configure"],
  practice: ["practice.configure"],
  insights: ["insights.configure"],
};
