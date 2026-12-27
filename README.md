# Institute OS — Product Vision, Requirements & Technical Blueprint

**Live demo:** https://amitagent.github.io/institute-os-demo/

> **Pilot institute:** Amit Coaching Institute Hansi  
> **Product vision:** A reusable, multi-tenant Institute Management SaaS platform with an integrated, independently operated AI CarryON content platform.  
> **Document status:** Consolidated product vision, requirements, architecture-generation brief and GitHub-first phased implementation blueprint — Version 3.0  
> **Purpose:** Preserve the important product decisions, workflows, requirements, architecture principles, safeguards, and roadmap discussed so far.

---

## Local development (Phase 01)

Requirements: Node.js 22 (`.nvmrc`) and npm.

```bash
git clone https://github.com/AmitAgent/institute-os
cd institute-os
npm ci
cp .env.example .env.local   # no values needed yet
npm run dev                  # http://localhost:3000
```

| Command | What it does |
|---|---|
| `npm run dev` | Start the dev server |
| `npm run build` | Production build |
| `npm run lint` | ESLint |
| `npm run format` / `format:check` | Prettier fix / check |
| `npm run typecheck` | TypeScript check |
| `npm test` | Vitest |

See `CONTRIBUTING.md`, `docs/decisions/0001-repository-layout.md` and, for the database, `docs/development/database.md`.

---

## Table of contents

1. [Executive summary](#1-executive-summary)
2. [Product vision and principles](#2-product-vision-and-principles)
3. [Pilot institute configuration](#3-pilot-institute-configuration)
4. [SaaS and multi-tenant architecture](#4-saas-and-multi-tenant-architecture)
5. [Users, roles, and delegation](#5-users-roles-and-delegation)
6. [Institute and branch management](#6-institute-and-branch-management)
7. [Admissions and student identity](#7-admissions-and-student-identity)
8. [Academic management](#8-academic-management)
9. [Attendance management](#9-attendance-management)
10. [Fee management and accounting](#10-fee-management-and-accounting)
11. [WhatsApp receipts and notifications](#11-whatsapp-receipts-and-notifications)
12. [Staff and teacher management](#12-staff-and-teacher-management)
13. [Examinations and academic performance](#13-examinations-and-academic-performance)
14. [Parent and student portals](#14-parent-and-student-portals)
15. [Communication and complaint management](#15-communication-and-complaint-management)
16. [Timetable, syllabus, and lesson progress](#16-timetable-syllabus-and-lesson-progress)
17. [Learning management and digital resources](#17-learning-management-and-digital-resources)
18. [Principal and owner command centre](#18-principal-and-owner-command-centre)
19. [Task management and controlled delegation](#19-task-management-and-controlled-delegation)
20. [AI Institute Assistant](#20-ai-institute-assistant)
21. [AI CarryON: product boundary and integration](#21-ai-carryon-product-boundary-and-integration)
22. [YouTube content publishing: shared foundation](#22-youtube-content-publishing-shared-foundation)
23. [YouTube Live workflow](#23-youtube-live-workflow)
24. [Recorded long-form video workflow](#24-recorded-long-form-video-workflow)
25. [YouTube Shorts workflow](#25-youtube-shorts-workflow)
26. [Weekly AI AutoPilot](#26-weekly-ai-autopilot)
27. [Thumbnail generation and management](#27-thumbnail-generation-and-management)
28. [AI agents and LangGraph workflows](#28-ai-agents-and-langgraph-workflows)
29. [Analytics and recommendations](#29-analytics-and-recommendations)
30. [Rural and low-connectivity requirements](#30-rural-and-low-connectivity-requirements)
31. [Security, privacy, and child safety](#31-security-privacy-and-child-safety)
32. [Proposed technical architecture](#32-proposed-technical-architecture)
33. [Proposed data model](#33-proposed-data-model)
34. [API and integration boundaries](#34-api-and-integration-boundaries)
35. [Background jobs, reliability, and idempotency](#35-background-jobs-reliability-and-idempotency)
36. [Deployment, hosting, and cost strategy](#36-deployment-hosting-and-cost-strategy)
37. [Testing and quality assurance](#37-testing-and-quality-assurance)
38. [Claude-assisted, GitHub-first implementation roadmap](#38-claude-assisted-github-first-implementation-roadmap)
39. [MVP acceptance criteria](#39-mvp-acceptance-criteria)
40. [Open decisions and discovery questions](#40-open-decisions-and-discovery-questions)
41. [Glossary](#41-glossary)
42. [Final product principles](#42-final-product-principles)
43. [Architecture handoff: what Claude must produce first](#43-architecture-handoff-what-claude-must-produce-first)
44. [Canonical system architecture and boundaries](#44-canonical-system-architecture-and-boundaries)
45. [Architecture diagrams and documentation deliverables](#45-architecture-diagrams-and-documentation-deliverables)
46. [Recommended repository structure](#46-recommended-repository-structure)
47. [Phase execution protocol and free-tier working cadence](#47-phase-execution-protocol-and-free-tier-working-cadence)
48. [Claude collaboration and implementation rules](#48-claude-collaboration-and-implementation-rules)
49. [Architecture decision register](#49-architecture-decision-register)
50. [Architecture review and sign-off checklist](#50-architecture-review-and-sign-off-checklist)

---

# 1. Executive summary

Institute OS is intended to become a reusable software-as-a-service (SaaS) platform for schools, coaching centres, and other educational institutes. It should not be hardcoded exclusively for one institute.

**Amit Coaching Institute Hansi** will be the first pilot configuration. The first deployment will validate the workflows, usability, operational fit, and cost of the platform. The same core product should later support other institutes through configuration rather than institute-specific code forks.

The product has two connected but distinct areas:

1. **Institute ERP / Institute OS**
   - Multi-branch institute administration.
   - Admissions and student records.
   - Academic operations.
   - Fee collection and accounting.
   - Staff and teacher management.
   - Parent and student access.
   - Notifications, reports, and approvals.
   - AI assistance and automation.

2. **AI CarryON**
   - YouTube Live preparation and post-stream assistance.
   - Recorded long-form video publishing.
   - YouTube Shorts publishing.
   - AI-generated titles, descriptions, tags, and content plans.
   - Thumbnail workflows.
   - Optional weekly automated content production.
   - YouTube engagement and analytics.

AI CarryON must remain non-invasive. It should not replace the teacher's existing camera, microphone, phone, OBS Studio, encoder, or YouTube Studio habits. It should operate alongside the existing setup and only use explicitly authorised YouTube integrations.

The central product principle is:

> Configure the platform for each institute. Do not write a separate application for every institute.

The platform should also be owner-first. A single owner must be able to operate the institute without being forced to create a large administrative hierarchy. Delegation is optional and can be introduced when the owner needs help.

---

# 2. Product vision and principles

## 2.1 Vision

Build a dependable, affordable, Hindi-friendly and configurable Institute Operating System that reduces administrative work and helps an institute run its academic and financial operations from one place.

The platform should support:

- A single coaching centre.
- A single school.
- A school and coaching centre under one institute.
- Multiple branches.
- Different programs at different branches.
- A small owner-operated institute.
- An institute with delegated staff and branch coordinators.
- A larger multi-branch organisation in the future.

## 2.2 Product principles

### Configuration over hardcoding

Institute name, logo, branches, programs, fee rules, academic structures, roles, language, notification preferences, and approval policies must be configurable.

The pilot's two-branch arrangement is configuration data, not a permanent rule in application code.

### Owner-first, delegation-ready

The owner receives full control by default. Other users are added only when needed and receive narrowly scoped permissions.

### One identity, multiple enrollments

A student should not need a duplicate identity just because they study in more than one program or branch. Each enrollment has its own academic and financial context.

### Central visibility, scoped operations

The owner may see the whole institute. Teachers, branch staff, accountants, parents, and students should see only the records required for their responsibilities.

### Human approval for consequential actions

AI can prepare, suggest, classify, and draft. It must not silently approve sensitive financial, academic, or public-facing actions unless the institute explicitly configures a safe automation policy.

### Low-bandwidth and mobile-first

The application must work well on common Android phones, slower connections, and interrupted networks. Important forms should autosave and recover.

### Separate product concerns

Institute ERP and AI CarryON may share platform infrastructure, but YouTube credentials, content, publishing permissions, and public engagement must remain logically isolated from private student records.

### Reliability before sophistication

A correct fee receipt, accurate attendance record, and secure parent login are more valuable than an impressive AI feature that occasionally makes mistakes.

---

# 3. Pilot institute configuration

## 3.1 Institute identity

- **Institute name:** Amit Coaching Institute Hansi
- **Pilot role:** First institute configuration and validation customer.
- **Product role:** Pilot tenant on the reusable Institute OS platform.

The institute name and branding should be stored in tenant settings. They must not be hardcoded throughout the application.

## 3.2 Confirmed operating model

The following decisions have been provided for the initial pilot:

| Decision | Confirmed configuration |
|---|---|
| Institute administration | Central |
| Fee collection | Central |
| Admissions | Central |
| Number of initial branches | Two |
| Branch A | School only |
| Branch B | Coaching only |
| Branch-program arrangement | Fixed for this pilot |
| Academic structures | Separate at each branch |
| Parent access | Restricted to the child's authorised enrollment/branch |
| Owner operating style | Owner-first; delegation when needed |
| Transport | Not currently required |
| School classes | Classes 1–10 |
| Fee frequency | Monthly fees were indicated |
| Approximate student population | Approximately 500–1,000, subject to confirmation |
| Sections | Multiple school sections such as A/B/C |
| Shared teachers | Some teachers may work across school/coaching in the wider institute context; actual pilot assignments must be verified |

The pilot currently has a fixed branch-program relationship:

- Branch A offers School only.
- Branch B offers Coaching only.

The **software product must not enforce this relationship globally**. Another tenant may have school and coaching at the same branch, or may operate several branches with different programs.

## 3.3 Unconfirmed details

Do not assume the following without confirming with the institute:

- Exact branch names, addresses, and contact numbers.
- Exact number of students and staff today.
- Current admission workflow.
- Current fee categories, discounts, late-fee rules, and refund policy.
- Whether all payments are recorded centrally today.
- Current accounting software or paper-register process.
- Exact coaching courses and batch structure.
- Exact examination and grading policies.
- Current WhatsApp Business account and consent records.
- Current YouTube channel ownership and OAuth access.
- Current teacher and administrative staff responsibilities.
- Whether a person is responsible for a recurring task or only occasional tasks.

A discovery meeting with Mukesh Sir should validate these details before production rollout.

---

# 4. SaaS and multi-tenant architecture

## 4.1 Tenant model

Each institute is a tenant. A tenant has its own:

- Institute profile and branding.
- Branches and program configuration.
- Users and roles.
- Students and guardians.
- Staff and teacher records.
- Academic structures.
- Fee structures and transactions.
- Notices and communications.
- Documents and files.
- AI settings and usage limits.
- YouTube channel connections.
- Subscription and plan configuration, if monetised.

Example:

```text
Institute OS Platform
|
+-- Tenant: Amit Coaching Institute Hansi
|   +-- Branch A: School
|   +-- Branch B: Coaching
|   +-- Students and guardians
|   +-- Staff
|   +-- Finance
|   +-- Academics
|   +-- AI CarryON configuration
|
+-- Tenant: Future Institute B
|   +-- Its own branches and programs
|   +-- Its own students and staff
|   +-- Its own finance and branding
|
+-- Tenant: Future Institute C
    +-- Its own configuration and data
```

## 4.2 Tenant isolation

Every tenant-owned database record must be associated with a `tenant_id`, directly or through a carefully enforced parent relationship.

The backend must verify tenant access on every request. PostgreSQL Row-Level Security (RLS) is recommended as an additional defence, not as a replacement for application-level authorization.

Isolation must also apply to:

- File storage paths and signed URLs.
- Background jobs and queue payloads.
- Redis keys and caches.
- Vector databases and retrieval filters.
- AI conversation memory.
- Notification recipients.
- YouTube OAuth credentials.
- Analytics and usage reports.
- Exports and backups.

Never trust a `tenant_id` supplied by a browser without checking it against the authenticated user's membership.

## 4.3 Shared database versus separate databases

A shared PostgreSQL database with tenant-scoped rows is a reasonable first implementation for the pilot and early SaaS stage.

The architecture should allow a future enterprise customer to move to a dedicated database or storage environment if required.

Do not build complex database-per-tenant infrastructure before it is justified by scale, compliance, or customer requirements.

## 4.4 Tenant onboarding

A future self-service onboarding flow should collect:

1. Institute name, logo, and contact information.
2. Branch names and addresses.
3. Programs offered.
4. Academic structures.
5. Admission management model.
6. Fee collection and accounting model.
7. User roles and permissions.
8. Parent access policy.
9. Language and notification preferences.
10. Optional YouTube channel connection.

The onboarding flow should create configuration records. It should not generate institute-specific application code.

---

# 5. Users, roles, and delegation

## 5.1 Owner-first model

The pilot's owner may personally manage most activities. The platform must not require an accountant, branch manager, admission officer, or coordinator account before it can be used.

The owner should be able to:

- Manage both branches.
- Manage students and admissions.
- Manage fees and expenses.
- Manage staff and teacher assignments.
- Review attendance and examination records.
- Configure timetables.
- Send notices.
- Review reports.
- Manage YouTube integrations.
- Create and revoke delegated access.

## 5.2 Suggested roles

Roles are configurable templates, not fixed assumptions.

| Role | Typical responsibilities |
|---|---|
| Platform administrator | Operates the SaaS platform; should not casually access tenant private records |
| Institute owner / super admin | Full control within their institute |
| Principal / academic head | Academic and operational oversight |
| Central accountant | Financial operations |
| Admission assistant | Enquiries and application processing |
| Branch coordinator | Assigned branch operations |
| Teacher | Assigned classes, batches, attendance, homework, and marks |
| Parent / guardian | Linked child's authorised records |
| Student | Own learning and academic records |

A user may have more than one role, but permissions must be explicit.

## 5.3 Permission scope

Permissions should be evaluated using:

- Tenant.
- Role.
- Branch.
- Program or enrollment.
- Resource ownership or assignment.
- Action.
- Approval policy.

For example, a teacher may be able to mark attendance for an assigned class but not change fee structures or view institute-wide payroll.

## 5.4 Delegation modes

Support both:

- **Recurring delegation:** A staff member regularly handles a responsibility, such as fee collection or attendance.
- **Task-based delegation:** The owner assigns a specific task to someone for a limited period.

A task assignment should support:

- Task title and description.
- Assigned user.
- Branch and module context.
- Due date.
- Priority.
- Required permission scope.
- Status.
- Attachments or evidence.
- Completion notes.
- Owner review if required.
- Activity history.

## 5.5 Approval levels

The institute should configure which actions need approval.

Example policy:

| Action | Possible policy |
|---|---|
| Mark attendance | Assigned teacher can do independently |
| Create homework | Assigned teacher can do independently |
| Record confirmed cash payment | Authorised collector |
| Fee concession | Owner approval |
| Change fee structure | Owner approval |
| Student transfer | Owner or authorised admission approver |
| Publish examination results | Academic approver |
| Change administrator permissions | Owner only |

The system must not assume that these policies are universal.

## 5.6 Activity log

Important actions should record:

- Actor user ID.
- Tenant ID.
- Branch ID where applicable.
- Action and affected resource.
- Previous and new values for sensitive changes.
- Timestamp.
- Source or request ID.
- Approval details.
- Reason or note where required.

Audit logs should be append-only to ordinary users and protected against tampering.

---

# 6. Institute and branch management

## 6.1 Configurable branch model

A branch is a physical or operational unit belonging to an institute.

Suggested branch attributes:

- `id`
- `tenant_id`
- Name
- Code
- Address
- Contact details
- Branch type or tags
- Active/inactive status
- Operating hours
- Local settings where needed

Do not assume every tenant has exactly two branches.

## 6.2 Program-to-branch configuration

Programs are configured independently of branches.

Examples of programs:

- School.
- Coaching.
- Competitive examination preparation.
- Test series.
- Vocational training.
- Other configurable programs.

A tenant may configure:

- One program at one branch.
- Multiple programs at one branch.
- The same program at several branches.
- Different program availability across branches.

For the pilot, configuration maps Branch A to School and Branch B to Coaching. That is not a global application rule.

## 6.3 Branch-specific operations

Branch-level data may include:

- Classrooms.
- School classes and sections.
- Coaching courses and batches.
- Timetables.
- Attendance sessions.
- Staff assignments.
- Expenses.
- Inventory.
- Notices.
- Local operational reports.

The owner should have a consolidated view and a branch-specific view.

---

# 7. Admissions and student identity

## 7.1 Central admissions

The pilot uses central admissions.

Suggested workflow:

```text
Enquiry
  |
  v
Application
  |
  v
Existing student lookup / duplicate check
  |
  v
Document collection and verification
  |
  v
Program and branch selection
  |
  v
Class-section or course-batch allocation
  |
  v
Fee account setup
  |
  v
Approval
  |
  v
Enrollment activation
```

A future tenant may choose central, branch-wise, or hybrid admission handling.

## 7.2 One student identity, multiple enrollments

A student is a person record. Enrollment represents participation in a particular program, branch, academic year, class, section, course, or batch.

Example:

```text
Student: Student 001
|
+-- School enrollment
|   +-- Branch A
|   +-- Class 10
|   +-- Section B
|   +-- School fee account
|   +-- School attendance and examinations
|
+-- Coaching enrollment
    +-- Branch B
    +-- Class 10 Mathematics batch
    +-- Coaching fee account
    +-- Coaching attendance and tests
```

A student who attends only coaching does not need a school enrollment.

A student identity should not be duplicated simply because the student joins another program or branch.

## 7.3 Duplicate detection

Use admission number and carefully verified identity fields to identify possible duplicates.

Do not merge records automatically based only on a shared phone number. Families may share phone numbers, and data may be entered incorrectly.

Provide a review workflow for possible duplicates.

## 7.4 Guardian relationships

A student may have multiple authorised guardians. A guardian may be linked to multiple students.

Store relationship type, verification status, contact preferences, and permitted access.

---

# 8. Academic management

## 8.1 School academic structure

A school program may use:

- Academic years.
- Classes or grades.
- Sections.
- Subjects.
- Class teachers.
- Subject teachers.
- Periods.
- Terms.
- Examinations.
- Report cards.
- Promotion rules.

For the pilot, the expected school range is Classes 1–10, but this must be configurable.

## 8.2 Coaching academic structure

A coaching program may use:

- Courses.
- Subjects.
- Batches.
- Batch schedules.
- Subject-wise teacher assignments.
- Session attendance.
- Weekly or monthly tests.
- Test series.
- Study materials.

A student may join several coaching batches. Do not force coaching into the school's class-section model.

## 8.3 Separate academic workflows

School and coaching may share infrastructure but should not be forced to share the same:

- Attendance rules.
- Timetable structure.
- Examination format.
- Grading policy.
- Fee policy.
- Academic calendar.
- Promotion workflow.

---

# 9. Attendance management

## 9.1 Teacher-operated attendance

The initial attendance experience should be simple and mobile-friendly.

Teacher selects:

1. Branch.
2. Program.
3. Class/section or coaching batch.
4. Date and session.

Teacher marks:

- Present.
- Absent.
- Late.
- Leave.

Attendance should support draft saving, submission, correction requests, and authorised edits.

## 9.2 Parent notification

When a student is absent, the institute may configure whether a guardian should be notified.

Repeated absence detection can identify patterns and alert authorised staff.

Do not assume that every absence should immediately trigger a message. Support notification preferences, quiet periods, and correction workflows.

## 9.3 Attendance integrity

- Prevent duplicate attendance records for the same student and session.
- Keep a record of corrections.
- Record who marked or changed attendance.
- Do not silently overwrite submitted attendance.
- Allow authorised correction with a reason.
- Maintain separate school and coaching attendance.

## 9.4 Future enhancements

RFID or other attendance hardware may be considered later. It is not an MVP dependency.

QR-based attendance should not be assumed appropriate for younger students who may not carry phones.

---

# 10. Fee management and accounting

## 10.1 Central finance model

For the pilot, fee collection and accounting are central.

The platform should nevertheless retain branch, program, enrollment, and fee-category dimensions so the owner can report separately.

## 10.2 Separate fee accounts

Each enrollment should have its own fee account or ledger.

If a student attends School and Coaching, the two fee obligations must remain separate even if the guardian makes one combined payment.

## 10.3 Fee features

- Configurable fee structures.
- Monthly, quarterly, annual, one-time, or custom schedules.
- Fee invoices.
- Discounts and scholarships.
- Fee concessions with approval.
- Late-fee policies.
- Partial payments.
- Advance payments.
- Refunds and adjustments.
- Payment allocations.
- Receipts.
- Outstanding balances.
- Fee statements.
- Branch-wise and program-wise reports.

The pilot has indicated monthly fees, but the system should not hardcode monthly-only billing.

## 10.4 Payment methods

Support manual recording of:

- Cash.
- UPI.
- Bank transfer.
- Payment gateway, if integrated.

For cash, an authorised staff member confirms receipt.

For UPI or payment gateway transactions, use verified provider callbacks or reconciliation. A screenshot or client-side success message alone must not establish payment success.

## 10.5 Payment allocation

A payment may settle one invoice or be allocated across multiple invoices.

Maintain explicit payment allocations. Never lose the distinction between:

- Amount paid.
- Amount allocated.
- Remaining unapplied amount.
- Outstanding invoice balance.

## 10.6 Accounting reports

- Daily collections.
- Monthly collections.
- Branch-wise collection.
- Program-wise collection.
- Payment-method breakdown.
- Outstanding fees.
- Concessions and refunds.
- Expenses.
- Cash reconciliation.
- UPI/bank reconciliation.
- Payroll and salary reports.

## 10.7 Financial safeguards

- Never mark a payment as paid based only on an AI prediction.
- Never delete a confirmed financial transaction as an ordinary edit.
- Use reversals, refunds, or adjustment entries with audit trails.
- Restrict financial permissions.
- Require approval for sensitive changes according to institute policy.
- Keep receipt numbering unique within the appropriate tenant scope.

---

# 11. WhatsApp receipts and notifications

## 11.1 Core requirement

When a student or guardian pays a fee, the system should automatically generate an official receipt and send it to the verified parent's WhatsApp number, if the institute has enabled the feature and the guardian has the required consent.

This is a core finance workflow, not merely a marketing notification.

## 11.2 Payment-to-receipt workflow

```text
Authorised payment entry / verified payment callback
                    |
                    v
             Payment validation
                    |
                    v
          Update fee ledger and allocation
                    |
                    v
             Generate receipt number
                    |
                    v
              Generate PDF receipt
                    |
                    v
           Store receipt securely
                    |
                    v
        Create WhatsApp notification job
                    |
                    v
        Send approved WhatsApp template
                    |
                    v
        Record provider delivery status
```

## 11.3 Receipt contents

A receipt may include:

- Institute name and logo.
- Branch name and address.
- Receipt number.
- Payment date and time.
- Student name and admission number.
- Program and enrollment.
- Fee category and period.
- Amount paid.
- Payment method.
- Transaction reference, where appropriate.
- Remaining balance, if applicable.
- Authorised institute contact details.

The receipt should be downloadable from the parent portal as well.

## 11.4 WhatsApp delivery states

Track states such as:

- Pending.
- Queued.
- Sent to provider.
- Delivered, where reported by provider.
- Read, where reported and available.
- Failed.
- Retry scheduled.

Do not equate “sent” with “delivered” or “read”.

## 11.5 Critical payment-notification separation

A WhatsApp failure must never reverse or invalidate a confirmed payment.

Correct behaviour:

- Payment succeeds.
- Ledger updates.
- Receipt is generated and stored.
- WhatsApp job fails.
- The system retries safely or provides manual resend.
- Parent can still access the receipt in the portal.

## 11.6 WhatsApp implementation considerations

Use the official WhatsApp Business Platform / Cloud API or a properly authorised provider.

Account for:

- Business verification and setup.
- Approved message templates where required.
- User consent and opt-out handling.
- Applicable messaging windows and template rules.
- Current provider pricing.
- Rate limits and delivery webhooks.
- Secure storage of credentials.
- Retry and failure handling.

WhatsApp is not guaranteed to be free. The product should show messaging usage and costs to the institute owner.

## 11.7 Other useful notifications

- Fee due reminders.
- Overdue fee notices.
- Monthly fee statements.
- Admission status.
- Attendance alerts.
- Examination announcements.
- Homework notices.
- Timetable changes.
- Leave or closure announcements.

Avoid sending excessive messages. Allow institute-level and guardian-level preferences.

---

# 12. Staff and teacher management

## 12.1 Staff profiles

Store:

- Staff identity and contact details.
- Employment status.
- Role and permissions.
- Subject expertise.
- Branch assignments.
- Program assignments.
- Joining and leaving dates.
- Documents, where required.
- Emergency contact details with appropriate access controls.

## 12.2 Teacher assignments

A teacher may teach:

- Multiple classes.
- Multiple sections.
- Multiple coaching batches.
- More than one branch, if configured.

The teacher's identity is separate from their assignments.

## 12.3 Leave management

- Leave application.
- Approval or rejection.
- Leave balance, if used.
- Affected timetable sessions.
- Substitute suggestions.
- Notification to relevant staff.

## 12.4 Substitute teacher workflow

If a teacher is absent:

1. Identify affected classes or batches.
2. Find teachers with relevant subject expertise and availability.
3. Suggest substitutes.
4. Let an authorised person approve the replacement.
5. Update the timetable.
6. Notify affected teachers and, if appropriate, students/parents.

AI may suggest. It must not silently reassign staff unless an explicit policy allows it.

## 12.5 Payroll

Payroll may include:

- Salary structure.
- Attendance or leave adjustments.
- Allowances and deductions.
- Payment records.
- Payslips.
- Branch or program cost allocation.

Payroll is sensitive and should be restricted to authorised roles.

---

# 13. Examinations and academic performance

## 13.1 School examinations

- Examination creation.
- Subject and maximum marks.
- Marks entry.
- Grade and percentage calculations.
- Report cards.
- Result approval and publication.
- Promotion and historical results.

## 13.2 Coaching tests

- Weekly tests.
- Chapter tests.
- Mock tests.
- Subject-wise marks.
- Batch-level performance.
- Test series and ranking, if appropriate.

## 13.3 AI academic assistance

AI may identify weak areas and suggest revision resources.

Example:

| Subject | Marks |
|---|---:|
| Mathematics | 38/100 |
| Science | 82/100 |
| English | 65/100 |
| Hindi | 76/100 |

Possible AI output:

- Mathematics may need additional practice.
- Suggest revision of relevant chapters.
- Recommend teacher-reviewed exercises.
- Compare performance across examinations.

AI must not make definitive claims about a student's ability or automatically change official marks, grades, or promotion status.

## 13.4 Result integrity

Marks and results require:

- Role restrictions.
- Draft and submitted states.
- Review and approval.
- Audit logs.
- Correction history.
- Clear publication status.

---

# 14. Parent and student portals

## 14.1 Parent portal goals

The parent experience should be simple, mobile-first, and Hindi-friendly.

Parents should not need to understand the full ERP.

Possible features:

- Child profile.
- Enrolled branch and program.
- Attendance.
- Fee invoices and payment history.
- Downloadable receipts.
- Homework.
- Examination results.
- Academic progress.
- Notices.
- Teacher communication.
- Complaint submission.

## 14.2 Parent access policy

The pilot requires parent access restricted to the child's authorised branch/enrollment.

If a child is enrolled only in Branch A, the parent should not see Branch B's unrelated records.

If a child has authorised enrollments in both School and Coaching, the guardian may see both relevant enrollment views. Access should be granted through verified guardian-to-student relationships and enrollment permissions.

A shared mobile number alone is not sufficient proof of guardian authority.

## 14.3 Student portal

Possible features:

- Own timetable.
- Homework and assignments.
- Study resources.
- Test results.
- Notices.
- Learning progress.

Younger students may need guardian-mediated access rather than independent accounts.

---

# 15. Communication and complaint management

## 15.1 Notices

Support notices by:

- Institute.
- Branch.
- Program.
- Class or section.
- Coaching batch.
- Selected guardians or staff.

Provide scheduling, expiry, acknowledgement, and delivery tracking where supported.

## 15.2 Complaints and feedback

Parents or students may raise:

- Fee issues.
- Attendance corrections.
- Academic concerns.
- Homework questions.
- Staff or service complaints.
- General suggestions.

Each complaint should have:

- Ticket ID.
- Category.
- Priority.
- Assigned staff member.
- Status.
- Notes and attachments.
- Resolution.
- Escalation history.

Sensitive complaints should not be visible to unauthorised staff.

---

# 16. Timetable, syllabus, and lesson progress

## 16.1 Timetable

Support:

- School period timetable.
- Coaching batch schedule.
- Teacher availability.
- Classroom availability.
- Holidays and special schedules.
- Substitute sessions.
- Timetable conflict detection.

Detect conflicts involving the same teacher, classroom, or group.

## 16.2 Syllabus tracking

For each subject or course:

- Total chapters or topics.
- Planned teaching dates.
- Completed topics.
- Topics in progress.
- Remaining topics.
- Teacher update.
- Expected completion date.

The principal should be able to identify classes or batches that are falling behind.

## 16.3 Lesson completion

After a class, a teacher may record:

- Topic covered.
- Completion status.
- Homework assigned.
- Notes for the next class.

This can update syllabus progress and make appropriate information available to authorised parents and students.

---

# 17. Learning management and digital resources

Support a shared learning-resource system with access scoped by program, branch, class, section, course, and batch.

Resource types:

- PDFs.
- Notes.
- Worksheets.
- Assignments.
- Quizzes.
- Recorded lectures.
- External learning links.
- Approved AI-generated material.

Teachers should be able to upload resources and assign them to the appropriate groups.

AI CarryON may produce transcripts, notes, quizzes, and lecture resources. Those resources should enter the ERP learning library only through an explicit association and approval workflow.

Do not automatically publish unreviewed AI-generated educational material to students.

---

# 18. Principal and owner command centre

## 18.1 Owner dashboard

The owner should have a consolidated overview of the institute.

Possible dashboard metrics:

- Total active students.
- Students by branch and program.
- Today's attendance.
- Staff attendance.
- Today's fee collection.
- Outstanding fees.
- Admissions pipeline.
- Upcoming examinations.
- Pending approvals.
- Complaints awaiting action.
- YouTube publishing status, if connected.

The dashboard should distinguish live values, historical values, and illustrative or estimated values.

## 18.2 Daily institute report

An optional daily summary may include:

- Attendance summary.
- Fee collections.
- Pending payments.
- Staff absences.
- Admission enquiries.
- Pending approvals.
- Important academic events.
- Unresolved complaints.
- YouTube content scheduled or published.

The report should be based on actual database records and link to the underlying details.

## 18.3 Branch-specific view

The owner should be able to switch between:

- Whole institute.
- Branch A.
- Branch B.

A branch switch should change the scope of dashboard metrics and lists, not the user's tenant identity.

---

# 19. Task management and controlled delegation

## 19.1 Why task management matters

The owner may do most work personally but occasionally ask another person to complete a task.

The platform must support this without forcing a permanent organisational hierarchy.

## 19.2 Task workflow

```text
Owner creates task
       |
       v
Assign staff member
       |
       v
Staff accepts / starts
       |
       v
Staff completes task
       |
       v
Owner review if configured
       |
       v
Task closed
```

## 19.3 Task fields

- Title.
- Description.
- Tenant and branch.
- Module/resource reference.
- Assigned user.
- Due date.
- Priority.
- Status.
- Required permissions.
- Attachments.
- Completion note.
- Approval requirement.
- Audit history.

## 19.4 Temporary access

If the owner assigns a task requiring access to a particular record or module, grant only the necessary permission for the required duration.

Revocation should take effect promptly.

Do not share the owner's login credentials.

---

# 20. AI Institute Assistant

## 20.1 Purpose

The AI assistant should help authorised users query institute information and complete low-risk tasks more efficiently.

Example questions:

- "How much fee is pending at Branch B?"
- "Show students absent for three consecutive days."
- "Which classes have not submitted attendance?"
- "Show this month's expenses."
- "What is tomorrow's timetable?"
- "Summarise admission enquiries."

## 20.2 Permission-aware retrieval

The AI assistant must use the same tenant, role, branch, and resource permissions as the rest of the application.

It must not bypass access controls through database queries, vector search, cached context, or conversation memory.

## 20.3 Read versus write actions

Read-only questions may be answered from authorised records.

For consequential actions, the assistant should:

1. Explain the proposed action.
2. Show the affected records.
3. Validate the user's permission.
4. Request confirmation where required.
5. Execute through a normal authorised application service.
6. Record an audit event.

## 20.4 AI limitations

- Do not invent financial figures.
- Do not invent attendance.
- Do not invent marks.
- Do not reveal private records.
- Do not make final student promotion decisions.
- Do not send sensitive messages without proper authorisation.
- Clearly distinguish verified data from AI-generated recommendations.

---

# 21. AI CarryON: product boundary and integration

> **Narrowed on 2026-12-27 (ADR-0101).** CarryON now makes only promotional Shorts for the institute. Sections 22 to 28
> describe the wider product first planned: live classes, chat, long videos, thumbnails, lecture notes and AutoPilot were
> built and then retired.

AI CarryON is a connected creator assistant and content automation platform.

It should be reusable for different institutes and potentially other creators. Each tenant or creator workspace has separate:

- YouTube channel connections.
- OAuth credentials.
- Branding.
- Content calendar.
- Topic preferences.
- Language settings.
- Approval rules.
- AI usage budgets.
- Publishing history.

## 21.1 Non-invasive principle

AI CarryON must not replace or control the teacher's existing recording and streaming setup.

The teacher may continue using:

- Android phone.
- YouTube app.
- Laptop.
- OBS Studio.
- Existing camera.
- Existing microphone.
- Existing encoder.
- Existing YouTube Studio workflow.

No OBS plugin, camera control, microphone control, or hardware integration is required for the initial product.

AI CarryON operates alongside these tools.

## 21.2 Separate from private student ERP data

YouTube public content and comments must not automatically access private ERP records.

The YouTube reply agent must not reveal:

- Student marks.
- Attendance.
- Fee status.
- Parent contact information.
- Home addresses.
- Private admissions information.

A public YouTube username must never be assumed to identify a student in the ERP.

## 21.3 Content types

The content publishing interface should first ask the creator to select:

1. YouTube Shorts.
2. Long-form video.
3. Live streaming.
4. Other content, if configured.

Each content type uses its own workflow and validation rules, while sharing reusable services.

---

# 22. YouTube content publishing: shared foundation

## 22.1 Common creator workflow

For recorded content:

1. Creator selects content type.
2. Creator selects or records the video.
3. Creator enters topic, class, subject, chapter, language, and other relevant context.
4. AI generates metadata.
5. Creator reviews the generated information.
6. Video uploads directly to YouTube.
7. AI CarryON stores the external YouTube video ID and metadata.
8. Publishing status is tracked.
9. Post-publication processing begins.

## 22.2 Shared metadata generation

Grok may initially generate:

- Title.
- Description.
- Tags and hashtags.
- Chapter/playlist suggestions.
- Thumbnail design brief.
- Announcement draft.
- Content summary.

The system should append approved institute branding and contact information from a reusable profile.

## 22.3 Institute branding profile

Configure once:

- Institute name.
- Address and contact information.
- Website and social links.
- Logo.
- Teacher branding.
- Standard description.
- Disclaimer.
- Default language.
- Default hashtags.
- Playlist preferences.

Every generated description should use the correct tenant's approved profile.

## 22.4 Publishing review

Public-facing content should have a review policy.

Possible states:

- Draft.
- AI generated.
- Needs review.
- Approved.
- Uploading.
- Processing.
- Scheduled.
- Published.
- Failed.
- Cancelled.

The owner or authorised creator should be able to inspect the final title, description, thumbnail, visibility, and schedule.

---

# 23. YouTube Live workflow

## 23.1 Example scenario

Mukesh Sir wants to teach a topic at 7 PM.

He opens AI CarryON and enters:

- Topic.
- Chapter.
- Subject.
- Class.
- Language.
- Date and time.
- Visibility.
- Other stream details.

AI CarryON prepares the broadcast and metadata.

## 23.2 Workflow

1. Sir opens AI CarryON.
2. Enters live-class details.
3. AI generates title, description, tags, hashtags, thumbnail brief, and announcement.
4. Sir reviews and approves the content.
5. AI CarryON creates or schedules the YouTube broadcast using authorised YouTube APIs.
6. The system ensures that the broadcast is correctly associated with a stream configuration usable by Sir's existing setup.
7. Sir opens OBS or his existing streaming tool.
8. Sir uses his existing camera, microphone, encoder, and normal workflow.
9. Sir starts streaming himself.
10. AI CarryON detects the broadcast state and monitors live chat if authorised.
11. After the stream ends, AI CarryON waits for the recording to finish processing.
12. The system generates post-stream resources.

## 23.3 Critical stream association detail

Creating a scheduled broadcast does not magically configure OBS.

The broadcast and the stream/encoder configuration must be correctly associated. The actual workflow must be tested with Sir's current YouTube Studio and OBS setup.

Do not claim that AI CarryON can start or stop the teacher's stream.

## 23.4 Live chat monitoring

A background service may monitor the live chat using the appropriate YouTube API resources and permitted polling intervals.

The service must continue working even if the dashboard is closed.

Requirements:

- Secure OAuth token storage.
- Token refresh.
- Live chat ID association.
- API quota awareness.
- Polling interval management.
- Retry and backoff.
- Duplicate message detection.
- Stop switch.
- Monitoring and logs.

## 23.5 Live chat reply policy

AI CarryON must not reply to every message.

Ignore or normally do not reply to:

- Greetings.
- "Hi sir".
- "Hello sir".
- "Good morning".
- Thanks.
- Emojis.
- Generic casual conversation.
- Irrelevant comments.

Classify messages:

| Category | Behaviour |
|---|---|
| Genuine conceptual question | Draft or answer according to mode |
| Numerical problem | Solve and verify; usually require review initially |
| Request to explain a step | Use lesson context and explain |
| Request for next topic | Save as a suggestion |
| Audio/video technical issue | Alert Sir |
| Spam or abuse | Flag or ignore according to policy |
| Personal or sensitive question | Do not answer publicly; escalate |
| Unclear question | Ask clarification or request review |
| Video correction | Human review |
| Fees, marks, attendance, personal records | Never disclose publicly |

## 23.6 Reply modes

- Ignore.
- Draft only.
- Human approval.
- Auto-reply for high-confidence, low-risk educational questions.
- Escalate.

Start with draft/approval mode. Auto-reply should only be enabled after validation and with configurable limits.

## 23.7 Post-stream processing

Once the recording is available:

- Retrieve or associate the recording.
- Transcribe.
- Generate timestamps and chapters.
- Generate notes.
- Generate quizzes.
- Identify potential Shorts.
- Prepare a post-stream report.
- Link resources to the relevant class/subject/chapter if approved.

Recording availability may be delayed. Retry safely; do not assume the recording exists immediately when the live broadcast ends.

---

# 24. Recorded long-form video workflow

## 24.1 Core user experience

Sir should select **Long-form video**, choose a video file, enter topic/class/subject/chapter/language, and let AI CarryON prepare the publishing details.

The key performance requirement is to avoid uploading a large file to the application server and then uploading it again to YouTube.

## 24.2 Direct-to-YouTube upload

Recommended approach:

```text
Sir's browser/device
       |
       | Video bytes
       v
YouTube resumable upload endpoint

AI CarryON backend
       |
       +-- Authenticates creator
       +-- Creates/coordinates upload session
       +-- Stores upload metadata
       +-- Tracks status
       +-- Handles job orchestration
```

The browser sends the video directly to YouTube using the supported resumable upload process. The application server should not proxy the full video bytes.

This avoids unnecessary use of the application's hosting bandwidth and storage.

## 24.3 Why this matters

Poor design:

```text
Browser -> Our server -> YouTube
```

The video is transferred twice and consumes our server bandwidth.

Preferred design:

```text
Browser -> YouTube
       \
        -> Our backend coordinates the process
```

The backend handles authorisation, session creation, metadata, job status, and recovery. It does not need to store the large video file.

## 24.4 Resumable upload requirements

- Upload progress.
- Pause/resume where supported.
- Recovery after network interruption.
- Retry without duplicate video creation.
- Secure upload session handling.
- Upload state persistence.
- Clear user-facing error messages.
- Completion verification.
- YouTube processing status tracking.

Direct upload does not make a slow internet connection faster. A one-hour video may still take a long time depending on file size and available bandwidth. YouTube also needs time to process uploaded videos.

## 24.5 Fallback

YouTube Studio upload followed by import/association should remain a fallback for creators who prefer their existing process.

## 24.6 Metadata and post-processing

Generate:

- SEO-friendly title.
- Description with approved institute information.
- Tags and hashtags.
- Playlist suggestions.
- Thumbnail design brief.
- Announcement draft.

After upload, optionally:

- Transcribe.
- Generate chapters/timestamps.
- Create notes.
- Create quizzes.
- Suggest Shorts.
- Associate the video with an ERP learning resource.

Do not assume all YouTube metadata or analytics features have identical support across every content type. Verify API capabilities during implementation.

---

# 25. YouTube Shorts workflow

## 25.1 Direct Short upload

Sir selects **YouTube Shorts**, chooses a video, enters the topic and relevant educational context, and AI CarryON prepares:

- Short-specific title.
- Description.
- Hashtags.
- Language and category suggestions.
- Cover/opening-frame workflow.
- Publishing schedule.

Validate aspect ratio, duration, and current YouTube Shorts eligibility requirements. These platform rules can change and should be checked against current official documentation.

## 25.2 Shorts from existing lectures

A later workflow should allow Sir to select an existing long-form lecture and ask AI CarryON to identify potential Shorts.

Pipeline:

1. Transcribe the lecture.
2. Identify engaging or useful segments.
3. Propose start and end timestamps.
4. Generate a vertical 9:16 edit.
5. Smart crop or track the relevant speaker/visual.
6. Add captions if enabled.
7. Normalise audio.
8. Add approved intro/outro or institute branding.
9. Check mathematical and scientific symbols.
10. Generate Short metadata.
11. Present a preview for teacher review.
12. Publish or schedule after approval.

Avoid clips that remove essential context or misrepresent the teacher's explanation.

## 25.3 Shorts quality requirements

- Correct vertical framing.
- Readable text and captions.
- Safe margins.
- Good audio.
- No unintended black bars.
- No distorted faces.
- No misleading captions.
- No unlicensed music.
- Correct educational context.
- Human review before publication initially.

The Shorts cover/thumbnail workflow must be verified against current YouTube capabilities. Do not assume it behaves exactly like long-form custom thumbnail upload.

---

# 26. Weekly AI AutoPilot

## 26.1 Purpose

AI CarryON should optionally create and publish a quality educational video on a weekly schedule, using a general educational topic relevant to the channel's audience.

This is separate from Sir's manually uploaded lectures.

## 26.2 Optional feature

- Disabled by default.
- Owner explicitly enables it.
- Owner can disable it at any time.
- Disabling prevents future generation/publishing jobs from being scheduled.
- Existing published videos remain untouched.
- Pending jobs should follow a clearly defined cancellation policy.
- Keep an audit record of enable/disable changes.

## 26.3 Configurable settings

- Weekly cadence.
- Preferred publishing day and time.
- Content format: Short, long-form, or AI-selected.
- Language: Hindi, English, Hinglish, or configured languages.
- Topic categories.
- Audience and class range.
- Channel branding.
- Approval mode.
- Maximum AI usage budget.
- Maximum production cost.
- Publishing visibility.
- Holiday or pause rules.

The original idea is approximately one quality video per week. Whether the channel should create one Short, one long-form video, or both must be configurable rather than assumed.

## 26.4 Production workflow

```text
Weekly Scheduler
       |
       v
Topic Research Agent
       |
       v
Topic Selection / Duplicate Check
       |
       v
Script Generation
       |
       v
Educational Fact Review
       |
       v
Voice Generation
       |
       v
Video Production
       |
       v
Thumbnail and Metadata
       |
       v
Quality Review
       |
       v
Human Approval OR Auto-publish
       |
       v
YouTube Upload / Schedule
       |
       v
Analytics and Learning
```

## 26.5 Topic categories

Examples:

- Science facts.
- Mathematics concepts and tricks.
- General knowledge.
- Technology and AI explainers.
- Logical reasoning.
- Exam preparation.
- Student learning tips.
- Curriculum-related topics.

Topic selection should avoid repetition and match the institute's audience and channel identity.

## 26.6 Approval modes

**Approval mode — recommended default**

AI prepares the full video and preview. Sir reviews and approves publication.

**Autopilot mode**

AI generates, checks, and publishes according to a configured policy.

Start with approval mode. Enable full autopilot only after quality and reliability have been demonstrated.

## 26.7 Failure behaviour

If topic research, script generation, voice generation, video rendering, or upload fails:

- Record the failed stage.
- Retry safely where appropriate.
- Notify the owner.
- Do not publish low-quality output.
- Do not create duplicate videos.
- Allow the week to be skipped rather than forcing a poor upload.

## 26.8 Separate channels and workspaces

The institute's weekly AutoPilot and AI CarryON's own channel automation must be separate configurations.

They may share code and services, but must have separate:

- Credentials.
- Branding.
- Topics.
- Schedules.
- Approval policies.
- Analytics.
- Budgets.
- Publishing history.

---

# 27. Thumbnail generation and management

## 27.1 First-class service

Thumbnail generation must be a dedicated service/agent, not an afterthought.

## 27.2 Initial provider plan

Initially, Grok is intended for text/reasoning tasks:

- Title generation.
- Description generation.
- Design brief.
- Text hierarchy.
- Visual concept.
- Layout suggestions.

Grok should not be assumed to generate the actual thumbnail image.

Initial image options:

- Manual upload.
- Approved reusable templates.
- Existing teacher photo and institute logo.
- Template-based layout with generated text/design instructions.

Later, integrate an image-generation provider, potentially ChatGPT image generation, through an independent provider interface.

## 27.3 Thumbnail types

**Live**

- Teacher photo.
- Topic.
- Class and subject.
- Chapter.
- LIVE indicator.
- Institute branding.

**Long-form**

- Topic headline.
- Relevant illustration.
- Teacher branding.
- Class and subject.
- No LIVE label.

**Shorts**

- Vertical-safe composition.
- Short readable text.
- Strong opening frame or supported cover workflow.

## 27.4 Quality checks

- Correct class and subject.
- Correct chapter.
- Correct language and spelling.
- Correct formulas and symbols.
- No distorted teacher photo.
- Readable text.
- Appropriate aspect ratio and dimensions.
- Correct logo.
- No overcrowding.
- No misleading claims.
- No copyright violations.
- No stale chapter or incorrect topic.

## 27.5 Versioning

Store:

- Design brief.
- Original image.
- Final image.
- Provider.
- Version.
- Approval state.
- Dimensions.
- Associated content ID.
- YouTube upload status.

Use a provider abstraction such as `ThumbnailProvider`; do not hardwire the entire system to one image model.

---

# 28. AI agents and LangGraph workflows

AI workflows should be orchestrated with clear state, checkpoints, retries, and approval nodes.

Potential agents/services:

| Agent/service | Responsibility |
|---|---|
| Research Agent | Topic research and source collection |
| Topic Selection Agent | Select relevant, non-duplicate topics |
| Lesson Planner | Structure educational content |
| Script Agent | Generate narration/script |
| SEO/Metadata Agent | Title, description, tags and hashtags |
| Thumbnail Agent | Thumbnail brief and image workflow |
| Voice Agent | Narration generation |
| Video Agent | Assemble and render video |
| Transcription Agent | Speech-to-text |
| Notes Agent | Study notes |
| Quiz Agent | Educational quiz generation |
| Shorts Agent | Identify and create Short candidates |
| Smart Reply Agent | Classify and answer relevant YouTube questions |
| Quality Review Agent | Check content before publication |
| Analytics Agent | Summarise performance and suggest experiments |

Not every operation needs a separate LLM agent. Deterministic code should handle validation, permissions, payment processing, file movement, and API calls.

## 28.1 Provider abstraction

Use interfaces for:

- LLM providers.
- Image providers.
- Voice providers.
- Transcription providers.
- Storage providers.

Grok is the initial reasoning/text provider. Future providers should be replaceable without rewriting business workflows.

## 28.2 RAG and educational context

The reply and content agents may use:

- Approved lesson notes.
- Transcripts.
- Teacher-approved knowledge resources.
- Curriculum documents.
- Relevant general educational knowledge.

Use tenant-aware and content-aware retrieval.

Never let a public YouTube reply retrieve private ERP data.

## 28.3 AI confidence and escalation

Complex numerical problems, uncertain answers, sensitive questions, and potentially misleading educational claims should require review.

Do not allow the AI to pretend that a teacher covered a concept if the source video or lesson notes do not support that claim.

---

# 29. Analytics and recommendations

## 29.1 Institute analytics

- Student enrolment trends.
- Attendance trends.
- Fee collection and outstanding balances.
- Admission conversion.
- Examination performance.
- Teacher workload.
- Branch comparisons.
- Expense categories.
- Complaint resolution.

## 29.2 YouTube analytics

Keep metrics appropriate to content type and API availability.

Possible metrics:

- Live concurrent/peak viewers where available.
- Live chat activity.
- Watch time.
- Recorded video views.
- Impressions and click-through rate where available.
- Average view duration.
- Audience retention where available.
- Shorts views and engagement metrics available under current YouTube reporting rules.

Do not assume every metric is available for every content type.

## 29.3 AI recommendations

AI may suggest:

- Topics students repeatedly ask about.
- Frequently misunderstood concepts.
- Potential Shorts.
- Publishing schedule experiments.
- Content categories to explore.
- Classes needing additional learning resources.

Recommendations should explain their evidence. Do not claim causal effects from simple correlations.

---

# 30. Rural and low-connectivity requirements

The product is intended to be useful in environments where internet connectivity, device quality, and digital literacy may vary.

## 30.1 Mobile-first design

- Android-friendly.
- Responsive layouts.
- Large controls.
- Simple navigation.
- Hindi-first option.
- English option.
- Avoid unnecessarily complex screens.

## 30.2 Offline-tolerant behaviour

- Autosave form drafts.
- Preserve attendance drafts.
- Queue non-urgent operations.
- Retry uploads and notifications safely.
- Show sync status.
- Detect conflicts.
- Avoid duplicate payments and attendance records.
- Preserve unsent work after a browser refresh where safely possible.

## 30.3 Video uploads

Direct-to-YouTube uploads avoid routing large files through our server, but do not make the user's connection faster.

Support resumable upload, progress visibility, recovery, and clear failure explanations.

## 30.4 Language

Initial language priorities:

- Hindi in Devanagari.
- English.
- Hinglish where useful.

Potential future languages include Bhojpuri, Maithili, and Urdu, depending on institute needs.

For educational transcription and captions, preserve mathematical symbols, scientific terms, names, and formulas.

## 30.5 Parent accessibility

Do not force every parent to install a separate mobile app.

A mobile-friendly web portal plus consent-based WhatsApp notifications can provide a practical starting experience.

---

# 31. Security, privacy, and child safety

Security is a foundational requirement, not a later feature.

## 31.1 Authentication

- Secure password handling or trusted authentication provider.
- Session expiry and revocation.
- Optional multi-factor authentication for privileged users.
- Secure password reset.
- Account recovery.
- Login monitoring.

## 31.2 Authorization

- Enforce tenant isolation.
- Enforce branch and enrollment scope.
- Enforce guardian relationships.
- Enforce staff assignments.
- Restrict financial and academic operations.
- Verify permissions on the backend for every action.

## 31.3 Sensitive data

Protect:

- Student personal details.
- Guardian contact details.
- Marks and academic records.
- Attendance.
- Fee balances.
- Staff salary information.
- Identity documents.
- YouTube OAuth tokens.

Use encryption in transit and appropriate encryption at rest. Keep secrets out of source code and logs.

## 31.4 Child safety

- Do not disclose private student information in public YouTube comments.
- Do not assume a YouTube commenter is a student.
- Do not publish student photographs or personal information without proper authorisation.
- Restrict access to sensitive guardian and emergency information.
- Keep communication professional.
- Provide escalation for sensitive issues.
- Follow applicable child-protection and data-protection requirements.

## 31.5 Data retention and deletion

Define retention policies for:

- Student records.
- Financial records.
- Attendance.
- Uploaded documents.
- AI conversations.
- YouTube comments and chat records.
- Audit logs.

Do not hard-delete financial or academic history through ordinary user workflows. Use archive, correction, and retention procedures.

## 31.6 Backups and recovery

- Automated database backups.
- Tested restoration process.
- File-storage backups or versioning where appropriate.
- Recovery objectives documented.
- Backup access restricted.
- Restore tests performed periodically.

---

# 32. Proposed technical architecture

## 32.1 Recommended stack decision

The implementation will use a **TypeScript-first, Node.js modular monolith**. This is the recommended direction because the owner wants to build with Claude, use Next.js, deploy the web application on Hostinger, and keep the initial system small enough to develop and operate without a dedicated DevOps team.

| Layer | Recommended technology | Why it is used |
|---|---|---|
| Web application and UI | Next.js App Router + React + TypeScript | Public site, admin dashboard, parent portal, student portal in one application |
| Server/API | Next.js Route Handlers and server-side application services on Node.js | One deployable application initially; avoids maintaining a separate API server |
| UI styling | Tailwind CSS + an accessible component system | Consistent responsive UI and faster implementation |
| Database | PostgreSQL | Relational records, finance integrity, reporting, tenant scoping |
| ORM and migrations | Prisma ORM (or Drizzle after a short technical spike; choose one and standardise) | Typed database access and versioned schema migrations |
| Validation | Zod | Validate browser input and server-side requests |
| Authentication | Better Auth or an equivalent maintained auth library | Secure sessions, password reset, and tenant memberships; make a short proof-of-concept before locking it in |
| Authorisation | Application RBAC/permission service, with PostgreSQL RLS as defence-in-depth where supported | Enforce tenant, branch, program, enrollment and resource scope |
| File storage | S3-compatible object storage (Cloudflare R2 or equivalent) | Documents, receipt PDFs, learning files and media assets |
| Background work, initial pilot | Small database-backed job table + scheduled/cron invocations | Avoid operating Redis and always-on workers before they are needed |
| Background work, later | Redis + a durable queue/worker service | Add only when WhatsApp, AI, rendering and YouTube workflows need it |
| AI workflows | LangGraph in a separate worker/service when AI CarryON reaches that phase | Keep complex AI workflows away from finance and access-control logic |
| LLM | Provider adapter; Grok initially if still suitable | Avoid coupling product logic to one model vendor |
| Video processing | FFmpeg on a worker/VPS or media-processing provider | Do not run heavy rendering inside a normal web request |
| Vector retrieval | Defer until approved content search is genuinely needed; then Qdrant or equivalent with tenant filters | Avoid paying and operating a vector database during the ERP MVP |
| Hosting | Hostinger managed Node.js hosting for the initial web app, subject to plan limits | GitHub-connected deployment and straightforward Node.js hosting |
| Monitoring | Structured logs plus an error-monitoring service | Diagnose production failures and background-job outcomes |

**Do not use FastAPI for the first implementation.** It is a good framework, but adding Python/FastAPI beside Next.js/Node.js would mean two application runtimes, two deployment paths and more operational work. The existing AI CarryON experience with Python/LangGraph can be reused later as a separate AI worker/service if a real need arises. Do not rewrite every existing AI component just to make the ERP Node.js-based.

Do not start with microservices, Kubernetes, Kafka, a mandatory Redis cluster, or a vector database. Start with one repository and one modular application. Extract a service only when scale, reliability, security or independent deployment genuinely requires it.

## 32.2 Four experiences, one application

```text
                         One institute domain
                                 |
                     Next.js web application
                                 |
       +----------------+-------+--------+----------------+
       |                |                |                |
   Public site      Admin/staff      Parent portal   Student portal
   no login         authenticated   authenticated   authenticated
       |                |                |                |
       +----------------+-------+--------+----------------+
                                 |
                   Server-side application services
                                 |
       +----------------+-------+--------+----------------+
       |                |                |                |
   Tenant/auth     Institute ERP    AI CarryON      Notifications
   permissions     modules          integration     and jobs
       |                |                |                |
       +----------------+-------+--------+----------------+
                                 |
                    PostgreSQL + object storage
```

Suggested route groups (the exact URLs can change without changing the architecture):

- `/` — public institute website.
- `/admissions` — public enquiry and admission information.
- `/admin` — owner and authorised staff dashboard.
- `/parent` — verified guardian portal.
- `/student` — student portal with age-appropriate access.
- `/api/*` — server endpoints; never expose private data through public routes.

These are not four disconnected websites. They are role-specific experiences backed by the same application and data model. A user may have more than one role, but the server must authorise every request independently.

## 32.3 Repository and code organisation

Use a single GitHub repository initially. Keep module boundaries clear so that later extraction is possible.

```text
institute-os/
  apps/
    web/                         # Next.js application
  packages/
    db/                          # Prisma schema, migrations, seed scripts
    auth/                        # Authentication and session helpers
    permissions/                 # Tenant-aware authorisation policies
    validation/                  # Shared Zod schemas
    ui/                          # Shared UI components (when useful)
  docs/
    product/                     # PRD, scope, user journeys
    architecture/                # Architecture, ERD, threat model
    decisions/                   # Architecture Decision Records (ADRs)
    operations/                  # Deployment, backup, recovery runbooks
    phases/                      # Phase plans and acceptance checklists
  scripts/
  .github/
    workflows/                   # CI checks and deployment workflows
  .env.example
  README.md
  CONTRIBUTING.md
```

If a monorepo tool is unnecessary at the beginning, keep the same logical boundaries inside the Next.js project and introduce workspace tooling only when there is a clear benefit. Avoid creating empty packages just for appearance.

## 32.4 Suggested application modules

```text
src/
  app/                           # Next.js routes and layouts
  components/                    # Reusable UI
  modules/
    tenants/
    auth/
    users/
    branches/
    programs/
    admissions/
    students/
    guardians/
    enrollments/
    academics/
    attendance/
    finance/
    receipts/
    notifications/
    staff/
    timetable/
    examinations/
    homework/
    learning-resources/
    tasks/
    approvals/
    analytics/
    ai-assistant/
    ai-carryon/
  server/
    db/
    auth/
    permissions/
    services/
    jobs/
    audit/
  lib/
  types/
```

Keep business rules in server-side services, not React components or client-side code. Route handlers should validate input, authenticate the user, authorise the action, call a service, and return a safe response. A client-supplied `tenant_id`, `role`, `branch_id` or `student_id` is never proof of permission.

## 32.5 Database and tenancy rules

- PostgreSQL is the source of truth for institute and finance records.
- Every tenant-owned record must be tenant-scoped. Use `tenant_id` directly or enforce scope through a clearly documented parent relationship and database constraints.
- Add composite uniqueness and foreign-key constraints where they prevent cross-tenant references.
- Derive tenant membership from the authenticated session and server-side membership records, not from untrusted browser input.
- Apply permission checks in the service layer on every read and write. Use PostgreSQL row-level security as an additional safeguard where the selected database connection strategy supports it safely.
- Use migrations for every schema change. Never edit production schema manually as the normal workflow.
- Use synthetic/demo data in development. Do not put real student or parent data in public repositories, screenshots, prompts, logs or free-tier test environments.
- Keep finance records append-only where practical; use reversals and adjustments instead of destructive edits.

## 32.6 API and security conventions

- Prefer same-origin Next.js server endpoints for the first release.
- Validate all external input with Zod on the server.
- Use secure, HTTP-only, same-site cookies for sessions; protect state-changing requests against CSRF as appropriate to the auth setup.
- Rate-limit login, password reset, admission enquiry and public endpoints.
- Store secrets only in hosting environment variables or a secret manager; never commit `.env` files.
- Use signed, short-lived links for private files. Verify the user's permission before creating a signed URL.
- Log actor, tenant, action, resource, timestamp and outcome for sensitive operations. Do not log passwords, tokens, full payment credentials or unnecessary child data.
- Use idempotency keys for payment callbacks, receipt creation, scheduled jobs and YouTube publishing.
- Add automated tenant-isolation and role-permission tests before onboarding a second tenant.

## 32.7 Real-time updates and background work

The first release does not need WebSockets. Use ordinary request/response flows, page refresh/revalidation, and short polling for status views where necessary. Add a hosted real-time service or a VPS-based WebSocket server only when a concrete workflow requires it.

For the first pilot, keep background work modest: create durable job records in PostgreSQL and trigger bounded jobs through a supported scheduler/cron mechanism. The job record should include tenant, job type, payload reference, status, attempt count, next run time, timestamps and error summary. Do not keep important jobs only in in-memory timers.

Move heavy or continuous work to a separate worker environment later: WhatsApp delivery, video rendering, transcription, live-chat polling, YouTube uploads, AI generation and bulk reports. These jobs need retries, idempotency, timeouts, dead-letter handling, usage limits and a manual stop/retry control.

## 32.8 AI CarryON integration boundary

AI CarryON should remain a logically separate subsystem even if its first settings and status pages are displayed inside the same admin dashboard. Its YouTube credentials, AI budgets, prompts, content, RAG collections, job queues and publishing permissions must be tenant-scoped. Public YouTube comment/live-chat agents must never query private ERP student, parent, fee, attendance or marks data.

The ERP's permission, payment and academic rules must remain deterministic application code. Use AI for summarisation, content generation and assisted workflows, not as the authority for fees, payments, marks, access control or student promotion.

# 33. Proposed data model

This is a conceptual inventory, not a final migration script. Exact columns, indexes, constraints, and relationships should be finalised during detailed database design.

## 33.1 Tenant and configuration

- `tenants`
- `tenant_settings`
- `branches`
- `programs`
- `branch_programs`
- `academic_years`
- `tenant_branding`
- `notification_settings`
- `approval_policies`

## 33.2 Identity and access

- `users`
- `tenant_memberships`
- `roles`
- `permissions`
- `role_permissions`
- `user_role_assignments`
- `branch_permissions`
- `sessions`
- `audit_logs`

## 33.3 Students and admissions

- `students`
- `guardians`
- `student_guardians`
- `admission_enquiries`
- `admission_applications`
- `admission_documents`
- `student_enrollments`
- `enrollment_history`

## 33.4 Academic structure

- `school_classes`
- `school_sections`
- `subjects`
- `coaching_courses`
- `coaching_batches`
- `enrollment_batch_assignments`
- `classrooms`
- `timetable_slots`
- `timetable_sessions`

## 33.5 Staff

- `staff`
- `staff_assignments`
- `teacher_assignments`
- `staff_attendance`
- `leave_requests`
- `substitute_assignments`
- `payroll_records`

## 33.6 Attendance

- `attendance_sessions`
- `attendance_records`
- `attendance_corrections`
- `attendance_notification_jobs`

## 33.7 Finance

- `fee_structures`
- `fee_accounts`
- `fee_invoices`
- `fee_invoice_items`
- `payments`
- `payment_allocations`
- `receipts`
- `refunds`
- `concessions`
- `expenses`
- `expense_categories`
- `reconciliation_records`

## 33.8 Academics

- `examinations`
- `examination_subjects`
- `marks`
- `grades`
- `report_cards`
- `homework`
- `homework_submissions`
- `syllabus_units`
- `lesson_progress`

## 33.9 Communication

- `notices`
- `notification_jobs`
- `notification_deliveries`
- `message_templates`
- `complaints`
- `complaint_updates`

## 33.10 Tasks and approvals

- `tasks`
- `task_assignments`
- `approval_requests`
- `approval_actions`

## 33.11 Learning resources

- `learning_resources`
- `resource_access_rules`
- `assignments`
- `quizzes`
- `quiz_questions`
- `quiz_attempts`

## 33.12 AI CarryON

- `youtube_channels`
- `youtube_oauth_credentials`
- `content_projects`
- `live_broadcasts`
- `videos`
- `shorts`
- `video_assets`
- `thumbnail_versions`
- `transcripts`
- `video_chapters`
- `content_calendars`
- `youtube_comments`
- `live_chat_messages`
- `reply_drafts`
- `published_replies`
- `ai_jobs`
- `approval_records`
- `analytics_snapshots`
- `provider_usage_logs`
- `autopilot_settings`

## 33.13 Important data rules

- Tenant-owned records must be tenant-scoped.
- Branch-specific records must reference a branch where applicable.
- Enrollment records connect a student to a program and branch.
- School class/section and coaching batch assignments should not be conflated.
- Fee accounts should be associated with the relevant enrollment.
- Payments and allocations must be separate entities.
- External YouTube objects must retain their external IDs.
- Every background job must have a stable ID, status, retry information, timestamps, and error information.
- Use database constraints for critical invariants.
- Use soft deletion or archival where appropriate, but preserve financial and academic history.

---

# 34. API and integration boundaries

Potential API groups:

```text
/api/v1/auth
/api/v1/tenants
/api/v1/branches
/api/v1/users
/api/v1/roles
/api/v1/admissions
/api/v1/students
/api/v1/guardians
/api/v1/enrollments
/api/v1/academics
/api/v1/attendance
/api/v1/finance
/api/v1/receipts
/api/v1/notifications
/api/v1/staff
/api/v1/timetable
/api/v1/examinations
/api/v1/learning
/api/v1/tasks
/api/v1/approvals
/api/v1/analytics
/api/v1/ai
/api/v1/youtube
/api/v1/carryon
```

These are suggested boundaries, not final endpoint contracts.

## 34.1 WhatsApp integration

The notification module should call a provider adapter. Business modules should create notification jobs rather than directly calling WhatsApp APIs.

## 34.2 YouTube integration

Use OAuth with channel-owner authorisation and the required scopes.

Separate:

- YouTube Data API operations.
- Live Streaming API operations.
- Analytics API operations.
- Upload session management.
- Comment and live chat processing.

Verify current official API documentation, quota limits, and endpoint support before implementation.

## 34.3 Provider abstraction

Avoid embedding a single vendor throughout the code.

Examples:

- `LLMProvider`
- `ImageGenerationProvider`
- `VoiceProvider`
- `TranscriptionProvider`
- `NotificationProvider`
- `ObjectStorageProvider`

This helps manage cost and change providers later.

---

# 35. Background jobs, reliability, and idempotency

## 35.1 Job states

Use clear states such as:

- Queued.
- Processing.
- Needs review.
- Approved.
- Published.
- Failed.
- Retrying.
- Cancelled.

## 35.2 Idempotency

A retry must not accidentally:

- Create a duplicate payment.
- Send multiple receipts unnecessarily.
- Create duplicate YouTube videos.
- Mark attendance twice.
- Publish the same content twice.
- Generate multiple active admission records.

Use idempotency keys, stable external IDs, database uniqueness constraints, and provider reconciliation where appropriate.

## 35.3 Retry policy

Use bounded retries with exponential backoff for transient failures.

Do not retry permanent validation or permission errors indefinitely.

Store:

- Attempt count.
- Last error.
- Next retry time.
- Job stage.
- Correlation ID.
- Tenant and resource IDs.

## 35.4 Stop controls

Provide stop/pause controls for:

- Weekly AutoPilot.
- Live chat replies.
- Scheduled content.
- Bulk notifications.
- Other high-volume automated workflows.

A stop control should prevent future actions and define what happens to already-running jobs.

---

# 36. Deployment, hosting, and cost strategy

## 36.1 Build locally first; deploy after each stable milestone

The development environment should be inexpensive and reproducible. Build and test locally, push completed phases to GitHub, and deploy only stable milestones to a staging site. Do not use a public production database for experiments.

Use separate environments:

- Local: synthetic data, local `.env`, migrations and tests.
- Staging: separate database and storage bucket, test accounts only.
- Production: real institute data only after security, backup and recovery checks.

Keep `.env.example` in GitHub with variable names and safe placeholders. Keep `.env.local`, service-role keys, OAuth secrets, payment secrets, WhatsApp tokens, database passwords and private certificates out of Git.

## 36.2 Hostinger fit and important limitations

Hostinger currently documents support for Node.js web applications and Next.js deployments from Git repositories on its web/cloud hosting products. It also documents Git-based deployment and environment-variable configuration. This makes Hostinger a reasonable candidate for the **Next.js web application**. Confirm the exact features and resource limits of the plan actually purchased before committing to production. See the official [Hostinger Node.js deployment guide](https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/) and [Node.js hosting options](https://www.hostinger.com/support/node-js-hosting-options-at-hostinger/).

Important: Hostinger's managed Node.js web/cloud hosting documentation currently states that these apps run as a standard Node.js server, with a 120-second request timeout, no inbound WebSockets, no always-running background workers, and no ability to run Docker, Redis or Python services on that managed app environment. Hostinger recommends cron jobs instead of always-running workers on those plans. These constraints are especially important for AI CarryON. Verify the latest [Hostinger Node.js limits](https://www.hostinger.com/support/hostinger-node-js-limits-for-web-and-cloud-plans/) before deployment; limits can change.

Therefore:

- Host the Next.js application on Hostinger managed Node.js hosting if the selected plan supports the required Next.js features and resources.
- Do not assume the managed web plan can run a permanent queue worker, Redis server, Python/LangGraph service, FFmpeg rendering process or inbound WebSocket server.
- Use a managed external PostgreSQL provider for the initial database if the selected Hostinger plan does not provide PostgreSQL suitable for the application. Keep the provider portable and use encrypted connections.
- Use external object storage for private files and media; do not rely on the web app's local filesystem for durable uploads.
- Use a supported scheduler/cron mechanism for short, bounded tasks. Move continuous or heavy tasks to a separate worker/VPS when those modules are implemented.
- If the product later requires Redis, FFmpeg, LangGraph, persistent workers, custom ports or WebSockets, use a separate VPS/worker service for those jobs. The web app can remain on Hostinger if that is still economical.

Hostinger's advertised price is not the total SaaS cost. Renewal price, billing term, database, storage, backups, WhatsApp, email, AI APIs, voice, transcription and worker infrastructure must all be budgeted separately. Treat free tiers as development allowances, not a production reliability guarantee.

## 36.3 Low-cost development services

Select services only when a phase needs them. The architecture should be provider-neutral so that a free tier can be replaced without rewriting business logic.

| Need | Start small | Upgrade trigger |
|---|---|---|
| PostgreSQL | A reputable managed PostgreSQL free/developer tier with isolated dev and staging databases | Real student data, backup requirements, connection limits, storage or uptime needs |
| Authentication | Application-managed auth library or a managed auth service after a proof-of-concept | MFA, enterprise SSO, higher security or support requirements |
| Object storage | Small S3-compatible bucket with private-by-default access | More documents, media, retention or egress |
| Email | Development/test email provider | Real password resets and transactional mail |
| Queue/worker | PostgreSQL job table + scheduled trigger for bounded jobs | Continuous jobs, retries, concurrency or long-running work |
| Monitoring | Provider logs and a small error-monitoring plan | Production incidents, audit and alerting needs |
| AI | Manual invocation and strict per-tenant limits | Validated user demand and a measured return on cost |

Do not choose a provider only because it says “free”. Check whether the service sleeps, pauses, deletes inactive projects, limits backups, restricts outbound connections, or charges for egress and overages. Confirm current terms when creating the account.

## 36.4 Deployment layout by maturity

**Stage A — development:** Next.js locally + managed PostgreSQL development database + synthetic seed data.

**Stage B — pilot web application:** Next.js on Hostinger managed Node.js hosting + managed PostgreSQL + private object storage + cron-triggered short jobs. No persistent worker or WebSocket dependency.

**Stage C — operational automation:** Add a separate worker service or VPS for durable queue processing, WhatsApp, scheduled reports and AI jobs. Keep secrets and data access scoped.

**Stage D — AI CarryON media workflows:** Add isolated AI/media workers with FFmpeg and LangGraph as required. Large video files should use direct resumable browser/device-to-YouTube upload wherever supported, rather than passing the entire file through the web server.

**Stage E — multi-tenant growth:** Add stronger monitoring, tested backups, rate limits, capacity planning, tenant usage metering and optional dedicated infrastructure for larger tenants.

## 36.5 Cost and safety controls

- Use synthetic data until production controls are ready.
- Keep a monthly cost sheet for hosting, database, storage, email, WhatsApp, AI and media.
- Set per-tenant and global AI usage budgets; alert before reaching limits.
- Keep video upload traffic out of the application server where possible.
- Avoid generating/transcribing the same asset repeatedly; cache approved outputs.
- Do not enable automatic WhatsApp bulk messaging or YouTube publishing in the first pilot.
- Make backup and restore a tested procedure, not an assumption based on a provider's marketing page.
- Do not store payment card details. Use a compliant payment gateway if online payments are introduced.

# 37. Testing and quality assurance

## 37.1 Tenant isolation tests

- Tenant A cannot read Tenant B students.
- Tenant A cannot read Tenant B finance.
- Tenant A cannot access Tenant B files.
- AI retrieval cannot cross tenant boundaries.
- Background jobs preserve tenant context.
- YouTube credentials remain tenant-scoped.

## 37.2 Role and permission tests

- Teacher sees only assigned classes/batches.
- Parent sees only linked child records.
- Accountant sees permitted finance data.
- Branch staff cannot access unauthorised branches.
- Owner can access their own institute's records.
- Revoked temporary access stops working.

## 37.3 Finance tests

- Payment allocation totals are correct.
- Partial payments work.
- Combined payment can settle separate enrollment invoices.
- Receipt number uniqueness.
- WhatsApp failure does not reverse payment.
- Duplicate callbacks do not duplicate payments.
- Refunds and adjustments preserve history.
- Reconciliation identifies unmatched transactions.

## 37.4 Academic tests

- School sections and coaching batches remain distinct.
- Attendance records cannot be duplicated.
- Marks require correct permissions.
- Published results preserve history.
- Student transfers preserve prior records.

## 37.5 YouTube tests

- OAuth connection and refresh.
- Broadcast-to-stream association.
- Live state detection.
- Live chat polling and quota handling.
- Direct resumable upload.
- Upload interruption and resume.
- Duplicate upload prevention.
- Processing-state tracking.
- Thumbnail capability checks.
- Comment classification and reply limits.
- AutoPilot disable/stop behaviour.

## 37.6 Usability tests

Test with users who have:

- Basic smartphone familiarity.
- Limited digital literacy.
- Hindi as their preferred language.
- Slow or interrupted internet.
- Older Android devices.

The owner should be able to complete common actions without navigating complicated menus.

---

# 38. Claude-assisted, GitHub-first implementation roadmap

## 38.1 How to use this roadmap

This roadmap deliberately breaks the ecosystem into small, independently testable phases. Each phase should be small enough to complete in a few focused coding sessions and to review within one Claude usage window where possible. No plan can guarantee how much code fits in a Claude free-tier allowance; if the allowance ends, stop at the phase checkpoint, commit the working state, and resume later. Never ask Claude to generate the entire platform in one prompt.

**One phase = one small deliverable = one tested GitHub checkpoint.** Do not begin the next phase until the current phase passes its acceptance checklist.

Recommended loop for every phase:

1. Read the relevant section of this README and the phase brief in `docs/phases/`.
2. Ask Claude to inspect the existing repository and explain the files it intends to change before coding.
3. Ask Claude to implement only the current phase. Explicitly prohibit unrelated refactors and future-phase features.
4. Run formatting, lint, type-check, unit tests and the production build as applicable.
5. Manually test the acceptance criteria in the browser and API.
6. Review the diff. Check for secrets, insecure access, tenant leakage, unvalidated input and accidental generated files.
7. Update documentation and the phase checklist.
8. Commit and push the completed phase to GitHub. Never push broken code merely to claim a phase is complete.
9. Tag important milestones and record any deferred work.

Suggested Git workflow:

```bash
git checkout -b phase/01-project-foundation
# implement and test the phase
git status
git diff --check
git add .
git commit -m "feat: establish project foundation"
git push -u origin phase/01-project-foundation
# open a pull request, review it, then merge to main
```

Use short-lived branches such as `phase/01-project-foundation`, `phase/02-public-shell`, and `fix/...`. Keep `main` deployable. Use pull requests even when working alone so the diff and checklist are reviewed. Add a GitHub Actions workflow for install, lint, type-check, tests and build before the first feature-heavy phase. Use GitHub Issues or Projects to track each phase and bug.

## 38.2 Rules for Claude-assisted implementation

- Give Claude one phase brief at a time, not the entire roadmap as a coding request.
- Ask it to read `README.md`, `docs/architecture/` and the current phase brief before editing.
- Require a short plan, file list and risk list before implementation.
- Require tests for every business rule and permission boundary introduced.
- Ask Claude to explain any schema migration and data-loss risk before applying it.
- Never paste production credentials, student data, parent phone numbers, payment records or private YouTube tokens into prompts.
- Do not accept a “complete” claim without running the commands and checking the result yourself.
- Ask Claude to update docs and add a `Phase N` completion note with what changed, tests run, known issues and next phase.
- If a task exceeds the current phase, write it into a later-phase issue rather than expanding scope.

Suggested reusable Claude instruction:

```text
You are implementing one phase of Institute OS. First read the root README and the
specified phase brief. Inspect the current repository. Do not implement later phases.
Before editing, provide a concise plan, files to change, schema/API impact and risks.
Implement only the acceptance criteria for this phase. Follow the existing architecture,
TypeScript conventions, tenant isolation and server-side permission rules. Add or update
appropriate tests and documentation. Do not invent environment variables or commit secrets.
At the end, report changed files, commands actually run, test results, known limitations,
and a suggested Git commit message. Do not claim tests passed unless you ran them.
```

## 38.3 Phase roadmap — small increments

The phases below are intentionally narrow. Typical effort is a few focused sessions per phase, not a promise of a fixed duration. Some phases can be split again if Claude usage, debugging or review takes longer.

### Foundation and public experience

**Phase 00 — Product discovery and pilot validation**
- Confirm current branches, branch names, services, fee rules, admissions, staff roles and parent communication with Mukesh Sir.
- Mark unknown items as `TBD`; do not invent operational facts.
- Deliver: validated pilot configuration, user journeys, glossary and open-question register.
- Done when: Sir has reviewed the key operating assumptions.

**Phase 01 — GitHub repository and local development**
- Create the private GitHub repository, Next.js TypeScript application, package scripts, formatting, linting and environment example.
- Add `.gitignore`, contribution rules and basic CI.
- Deliver: application runs locally and CI passes on an empty starter app.

**Phase 02 — Design system and application shell**
- Add responsive layout, navigation, typography, accessible components and mobile breakpoints.
- Add empty shells for public, admin, parent and student experiences; no private business data yet.
- Done when: all four shells render and navigation is role-appropriate.

**Phase 03 — Database connection and migration workflow**
- Connect PostgreSQL, configure ORM, create first migration and safe seed script.
- Use synthetic development data only.
- Done when: clean database can be created from migrations and seeded reproducibly.

**Phase 04 — Tenant and institute foundation**
- Create tenant, tenant settings, branding and institute configuration models.
- Seed Amit Coaching Institute Hansi as a development tenant.
- Done when: application can load tenant configuration without hardcoding institute-specific values in UI components.

**Phase 05 — Authentication**
- Implement sign-in, sign-out, password hashing/session handling and password reset path using selected auth approach.
- Add initial owner account via secure setup script, not a hardcoded password.
- Done when: unauthenticated users cannot access protected routes.

**Phase 06 — Membership, roles and permission checks**
- Add tenant memberships, roles, permission definitions and server-side permission helper.
- Add tests for unauthenticated access and cross-tenant denial.
- Done when: all protected server actions require authenticated tenant membership and permission.

**Phase 07 — Branches and programs configuration**
- Add branch, program and branch-program mapping screens and APIs.
- Configure pilot Branch A = School and Branch B = Coaching as editable seed/config data.
- Done when: a second test tenant can have a different branch/program arrangement without code changes.

**Phase 08 — Public institute website**
- Add home, about, school/coaching information, contact, branch details and configurable content.
- Use only approved public information; no student records.
- Done when: public pages work on mobile and disclose no private records.

**Phase 09 — Admission enquiry**
- Add public enquiry form, validation, spam/rate controls and owner-side enquiry list.
- Do not create a student automatically from an unverified public enquiry.
- Done when: enquiry is recorded and visible only to authorised staff.

### Student, guardian and academic foundation

**Phase 10 — Student identity and guardian links**
- Add student profiles, guardian profiles, verified student-guardian relationship and access status.
- Support multiple guardians and multiple children.
- Done when: parent access is based on verified relationship, not merely a shared phone number.

**Phase 11 — Admissions and enrollment workflow**
- Add application review, duplicate-check support, admission number and enrollment activation.
- Allow one student identity to have separate school and coaching enrollments.
- Done when: the same student can hold two independent enrollments without merging their fee or attendance ledgers.

**Phase 12 — School academic structure**
- Add academic year, classes 1–10, sections, subjects and teacher assignment placeholders.
- Keep classes/sections configurable per tenant.
- Done when: school enrollment can be assigned to an academic year, class and section.

**Phase 13 — Coaching courses and batches**
- Add courses, subjects, batches, schedules and enrollment-to-batch assignments.
- Keep coaching separate from school class/section logic.
- Done when: coaching-only students can be enrolled without a school enrollment.

**Phase 14 — Staff and teacher profiles**
- Add staff profiles, branch/program assignments, subject expertise and employment status.
- Keep payroll and sensitive HR data out of the first staff profile screen.
- Done when: a teacher can be assigned to multiple authorised classes or batches.

### Finance and parent value

**Phase 15 — Fee structures and fee accounts**
- Add fee heads, fee structures, frequency rules and separate fee account per enrollment.
- Configure monthly fees for the pilot only after Sir confirms the actual fee rules.
- Done when: school and coaching fee accounts remain separate for a student with two enrollments.

**Phase 16 — Invoices and outstanding balance**
- Generate invoices, due dates, partial-payment support and balance calculations.
- Add tests for rounding, due dates and duplicate invoice prevention.
- Done when: invoice and outstanding totals match independently calculated test cases.

**Phase 17 — Payment recording and allocation**
- Add cash/manual payment recording, payment references and allocation to invoices.
- Add idempotency and audit trail; never accept a browser success message as proof of online payment.
- Done when: duplicate requests cannot create duplicate payments and a payment can be allocated across eligible invoices.

**Phase 18 — Receipts and finance reports**
- Generate receipt numbers and PDF receipts; add collection and outstanding reports.
- Keep receipt access private and auditable.
- Done when: a confirmed payment creates one receipt and authorised staff can retrieve it.

**Phase 19 — Parent portal: safe read-only MVP**
- Add parent login, child switcher and read-only view of authorised child profile, enrollment and fee status.
- Add receipt download with permission checks.
- Done when: guardian A cannot access an unrelated student's data by changing a URL or request ID.

**Phase 20 — Attendance MVP**
- Add attendance sessions and present/absent/late/leave records for school classes and coaching batches.
- Add correction reason and audit history.
- Done when: duplicates are prevented and teacher scope is enforced.

**Phase 21 — Parent attendance view and notices**
- Show attendance history and authorised institute notices in parent portal.
- Add notification preferences before sending messages.
- Done when: parents see only their linked child's authorised attendance.

### Academic workflows and communication

**Phase 22 — Examinations and marks**
- Add school exams, coaching tests, marks entry, draft/submitted/review/published states and audit history.
- Done when: only authorised roles can enter, approve and publish results.

**Phase 23 — Homework and learning resources**
- Add homework, due dates, attachments and controlled learning-resource access.
- Keep file uploads private and validate file type/size.
- Done when: assigned class/batch students and their guardians can view permitted items.

**Phase 24 — Timetable and syllabus progress**
- Add timetable slots, teacher/room conflict checks and lesson progress.
- Done when: conflicting assignments are detected before publication.

**Phase 25 — WhatsApp receipt delivery**
- Connect an official WhatsApp Business provider only after business setup and consent review.
- Queue a receipt message after payment confirmation; track pending/sent/delivered/failed and retry safely.
- Done when: a WhatsApp failure does not reverse a confirmed payment and staff can resend securely.

**Phase 26 — Notification centre and preferences**
- Add email/WhatsApp notification preferences, templates, quiet-hour rules and delivery history.
- Add fee reminders only after owner approval of message policy.
- Done when: retries, opt-outs and delivery failures are visible to authorised staff.

**Phase 27 — Task delegation and approvals**
- Add owner-created tasks, assignees, due dates, statuses and approval requests.
- Add permanent and temporary permission assignments with expiry.
- Done when: revoked/expired access is denied and sensitive actions are auditable.

**Phase 28 — Owner dashboard and reports**
- Add branch/program filters, student counts, attendance summaries, collection totals, outstanding balances and pending approvals.
- Every metric must be computed from authorised database records and show its date range.
- Done when: dashboard totals reconcile with underlying reports.

### AI CarryON — separate rollout after ERP pilot stability

**Phase 29 — AI CarryON settings and provider adapters**
- Add tenant-scoped content workspace, channel settings, language, brand and AI budget.
- Add provider interface and usage logs; no auto-publishing.
- Done when: two test tenants have isolated channel settings and usage.

**Phase 30 — YouTube OAuth and channel connection**
- Add secure OAuth flow, encrypted credential storage, token refresh and disconnect/revoke.
- Done when: one authorised channel can be connected and safely disconnected.

**Phase 31 — Video metadata assistant**
- Generate title, description, tags, hashtags and playlist suggestions from supplied content context.
- Keep approval before saving/publishing.
- Done when: generated metadata is editable and no video is published automatically.

**Phase 32 — Manual media upload and publishing status**
- Add direct resumable browser/device-to-YouTube upload where supported, upload progress and processing status.
- Avoid routing large video files through the app server.
- Done when: interrupted upload can resume or fail safely without duplicate publishing.

**Phase 33 — Thumbnail workflow**
- Add design brief, manual/template image upload, version history and approval.
- Do not assume the text LLM creates an actual image.
- Done when: selected thumbnail version and approval state are recorded.

**Phase 34 — Live broadcast scheduling support**
- Add broadcast metadata and YouTube scheduling/association where API access permits.
- Document that Sir starts the existing OBS/camera/mic workflow manually; the website does not control his hardware.
- Done when: a test broadcast is scheduled and the association is verified with the actual streaming setup.

**Phase 35 — Live chat draft assistant**
- Add bounded polling, deduplication, question classification and draft replies.
- Start in human-approval mode; never reveal ERP data in public chat.
- Done when: replies are drafted for approved academic questions and sensitive/unclear messages are escalated.

**Phase 36 — Transcripts, notes and quiz generation**
- Add post-stream transcript, chapter/timestamp, notes and quiz drafts.
- Teacher reviews generated learning materials before parent/student publication.
- Done when: generated material has source references and an approval state.

**Phase 37 — Shorts candidate workflow**
- Identify candidate segments from approved transcripts, show timestamps and allow manual selection.
- Add rendering only on a separate worker environment.
- Done when: selected clips are previewed and approved before upload.

**Phase 38 — Weekly AutoPilot (opt-in, approval-first)**
- Add weekly topic planning, generation queue, budget cap, pause/disable and owner approval.
- Keep auto-publishing disabled by default.
- Done when: disabling AutoPilot prevents future jobs and does not alter already published videos.

## 38.4 What counts as a completed phase

A phase is complete only when all applicable checks pass:

- [ ] Acceptance criteria are met in a local test environment.
- [ ] Lint, type-check, tests and production build pass.
- [ ] Database migrations apply from a clean database.
- [ ] Access-control and tenant-isolation tests pass for changed modules.
- [ ] UI is checked on mobile and desktop.
- [ ] No secret, real student data or private credential is committed.
- [ ] README/docs and phase status are updated.
- [ ] Git diff is reviewed and the phase is committed and pushed to GitHub.
- [ ] Staging deployment is tested if the phase changes deployed functionality.
- [ ] Known limitations and next steps are recorded.

## 38.5 Recommended first pilot release boundary

Do not wait for all AI CarryON features before validating the institute system. A useful first pilot release is: tenant foundation, owner login, branch/program configuration, public site, admission enquiry, student/guardian records, enrollment, fee invoices, payment recording, receipts, parent read-only portal and basic attendance. Add WhatsApp after provider setup and consent are confirmed. Add examinations, homework and timetable next. AI CarryON should be a later rollout after the ERP's permissions, data model and daily workflows are stable.

# 39. MVP acceptance criteria

The first production-ready pilot should not be considered complete until the following workflows work reliably.

## 39.1 Institute foundation

- Owner can sign in.
- Owner can configure the institute.
- Owner can manage two branches.
- Tenant data is isolated.
- Owner can create and revoke staff access.

## 39.2 Admissions and student records

- Central office can create an enquiry and admission.
- A student receives one unique identity.
- Student can have an appropriate enrollment.
- School and coaching structures remain distinct.
- Guardian access is linked and verified.

## 39.3 Finance

- Authorised user can generate an invoice.
- Payment can be recorded and allocated.
- Separate enrollment ledgers remain separate.
- Receipt is generated.
- Payment history is auditable.

## 39.4 WhatsApp receipt

- Confirmed payment triggers receipt generation.
- Receipt is sent to the verified guardian number when enabled.
- Delivery status is stored.
- Failed delivery can be retried.
- Failed messaging does not change payment status.
- Parent can access the receipt through the portal.

## 39.5 Academic operations

- Teacher can mark attendance for assigned class/batch.
- Owner can view attendance.
- Corrections are audited.
- Timetable conflicts can be identified.
- Marks and results are access-controlled.

## 39.6 AI CarryON

- Creator can connect an authorised YouTube channel.
- Creator can choose Shorts, Long-form, or Live.
- Metadata can be generated and reviewed.
- Long-form upload can use direct resumable upload.
- Live broadcast association is tested with the existing streaming setup.
- AI chat replies do not respond to generic greetings.
- Weekly AutoPilot is off by default and can be disabled.

---

# 40. Open decisions and discovery questions

The following details are intentionally not treated as confirmed.

## 40.1 Institute operations

- Exact names and addresses of Branch A and Branch B.
- Current number of students and staff.
- Exact class, section, course, and batch configuration.
- Whether teachers currently work across the two branches.
- Whether any administrative staff have recurring responsibilities.
- Current admission documents and approval steps.
- Current fee rules and refund policy.
- Current expense and payroll processes.
- Current parent communication channels.

## 40.2 Finance and messaging

- Official WhatsApp Business account availability.
- Guardian consent collection process.
- Receipt design and numbering convention.
- UPI/bank reconciliation method.
- Whether payments are currently collected only centrally.
- Whether combined receipts or separate receipts are preferred for multiple program payments.

## 40.3 YouTube and AI CarryON

- Exact channel ownership and OAuth access.
- Existing OBS/YouTube Studio setup.
- Existing reusable stream configuration.
- Preferred languages and voice.
- Content categories and target audience.
- Preferred weekly publishing day and time.
- Whether weekly automation should produce one Short, one long-form video, or allow either.
- Whether full auto-publishing should ever be enabled.
- Budget for voice, AI, video rendering, and messaging.
- Thumbnail image-generation provider selection.

## 40.4 SaaS business model

- Free trial or paid onboarding.
- Subscription tiers.
- Per-student or per-branch pricing.
- Usage limits.
- Data export policy.
- Customer support model.
- Dedicated deployment options for larger institutes.

Do not build these assumptions into the database before product discovery.

## 40.5 Partnership business model and Partnership Finance

**Status:** phases 85 to 90 are built (ADR-0097, which lists what differs from this plan). This section replaces the helper/commission model (ADR-0095, helper parts) as the business
model. Where it differs from docs/ROADMAP.md Phase 84, this section wins. 40.4 stays true for other pricing ideas.

### Partnership

The two partners are Amit Kumar and Parveen Kumar. Below, "Amit" means Amit Kumar and "business partner" means
Parveen Kumar.

| Topic | Amit Kumar | Parveen Kumar (business partner) |
|---|---|---|
| Ownership, profit, expenses, losses | 50% | 50% |
| Work | Software, servers, database, backups, security, bug fixes, super admin, finance records | Finding and visiting institutes, demos, onboarding, staff training, relationships, first-line support |

Major decisions need both partners. Amit is a student: no 24/7 support is promised. The partner handles routine business
work alone; technical support hours are agreed between the partners. A written partnership agreement, checked by a CA,
is still needed (including what happens if a partner leaves).

Starting prices: one-time setup 3,000 rupees, maintenance 2,000 rupees a month.

### What exists today (checked in the code)

- Super admin site under `/super` on `SUPER_ADMIN_HOST`: own accounts, required two-step sign-in (ADR-0092), server
  actions; only `/api/super/auth` is an API route. Pages: institutes, helpers, support, reports, activity, security.
- `provider_audit_logs`: append-only (triggers). `auditedAction()` in `src/modules/super-admin/audit.ts`.
- `maintenance_recharges` (in each institute's database): 2,000 rupees a month, paid or free, cancel with a reason,
  paid-till dates; online payment in `maintenance_orders`.
- `provider_institutes` (control database): fee of 3,000 to 5,000, one payment date and reference.
- `provider_costs`, reports of income and cost per month (ADR-0096). A cost can be deleted.
- Helper tables, pages and helper payments (ADR-0095).
- `src/modules/finance` is the institute's student fees. It is **not** the provider's ledger and must stay separate.

**Missing:** partners, roles between provider accounts (all are equal today), double-entry ledger, investments,
withdrawals, partly paid fees, payment method, approvals.

### Reuse, change, create

| Action | Items |
|---|---|
| Reuse | super admin host, sign-in, `requireProvider()`, audit log, money helpers, institute list, recharge service |
| Change | reports read the ledger; costs post to it and are reversed, not deleted; setup fee allows part payments |
| Create | partners, ledger, institute payments, approvals, Partnership Finance pages |
| Retire | helper pages and new helper dues. Keep old rows as history; post past helper payments as expenses once |

### Money rules

- An investment is not revenue. A withdrawal is not an expense.
- A business expense paid from a partner's own pocket is a debt the business owes that partner, not an investment.
- Profit distribution is a separate, approved step, not a withdrawal.
- Amounts are integer paise. Cash basis: unpaid fees are shown as pending but are not revenue.
- Nothing is edited or deleted. A mistake gets a reversal that points to the original.

| Event | Debit | Credit |
|---|---|---|
| Partner invests | Business cash | Partner capital |
| Partner withdraws | Partner drawings | Business cash |
| Institute pays setup or maintenance | Business cash | Revenue |
| Business pays an expense | Expense | Business cash |
| Partner pays an expense personally | Expense | Owed to partner |
| Business reimburses the partner | Owed to partner | Business cash |
| Approved profit share (loss: reverse) | Retained earnings | Partner current account |
| Approved profit is paid out | Partner current account | Business cash |

- Business cash = balance of the cash account, never the sum of the two investments. It may not go below zero.
- Net profit or loss = revenue − expenses.
- Net contribution = invested − withdrawn.
- Partner ledger balance = capital + current account − drawings. "Owed to partner" is shown separately.
- Expenses and losses are shared 50/50 through the profit or loss. Unequal cash put in stays visible on each account.

### Proposed schema (control database only, next free migration)

| Table | Main columns |
|---|---|
| `partners` | id, provider_user_id (unique), name, share_bps (5000; active total 10000), active |
| `ledger_accounts` | id, code (unique), type (asset, liability, equity, income, expense), partner_id |
| `ledger_transactions` | id, number (unique, shown as TXN-000001), type, effective_on, created_at (timestamptz), created_by, partner_id, institute_slug, purpose, description, reference, method, source_type, source_id, reverses_id (unique), idempotency_key (unique) |
| `ledger_entries` | id, transaction_id, account_id, debit_paise, credit_paise, balance_before_paise, balance_after_paise |
| `institute_payments` | id, institute_slug, kind (setup, maintenance), amount_paise, paid_on, method, reference, transaction_id |
| `finance_approvals` | id, action, payload, requested_by, decided_by, status, decided_at |

- Database triggers refuse update and delete on transactions and entries, and check debits equal credits.
- `(source_type, source_id)` is unique, so one recharge or cost is posted once.
- Lock the account rows while posting, so previous and new balances are correct.
- `decided_by` must differ from `requested_by`.
- Store times in UTC; show India time.

**Two databases:** recharges live in the institute's database and the ledger in the control database, so one
transaction cannot cover both. A repeatable sync posts each paid recharge by its source id, posts a reversal for a
cancelled one, and a reconciliation view lists anything missing. It never posts twice.

### Server actions and pages

Follow the existing pattern (server actions, each starting with `requireProvider()` plus a new `requirePartner()`).

| Page | Actions |
|---|---|
| `/super/finance` | read dashboard |
| `/super/finance/transactions` | `recordInvestment`, `recordWithdrawal`, `recordExpense`, `recordReimbursement`, `requestReversal` |
| `/super/finance/institutes` | `recordInstitutePayment` |
| `/super/finance/approvals` | `proposeProfitShare`, `payDistribution`, `decideApproval` |

UI:

- Dashboard: revenue, expenses, profit or loss, cash balance, then two partner cards (invested, withdrawn, net
  contribution, ledger balance, owed to partner).
- Form: partner, type, amount, date, purpose, optional description and reference; confirm before saving.
- History, newest first: transaction number, partner, type, amount, previous and new balance, purpose, description,
  date and time, created by, reference. Filters: partner, investments, withdrawals, date range.
- Institutes: name, setup fee, monthly fee, received, pending, payment dates, method, next due date, payment history.

### Permissions

- Only signed-in provider accounts linked to an active partner see finance pages. Others get "not found".
- Both partners see the whole ledger. A partner records their own investment, withdrawal and personal expense;
  `created_by` is always kept.
- Both must approve: reversals, profit share, distributions, price or ownership changes.
- Institute owners, teachers, students and parents have no access. Every write goes through `auditedAction()`.

### Phases

Each phase: ADR first (next: supersede the helper parts of ADR-0095), new migrations only, tests, STATUS.md.

- [x] 85: retire the helper model (hide pages, stop new dues, keep history).
- [x] 86: partners, `requirePartner()`, ledger tables and triggers. Tests: balance, immutability, access, concurrency.
- [x] 87: investment, withdrawal, expense, reimbursement, history and filters.
- [x] 88: institute payments (setup part payments, method), recharge sync, backfill of old payments and costs, reconciliation.
- [x] 89: dashboard and reports from the ledger.
- [x] 90: approvals, reversals, profit share and distributions.

### Confirmed on 2026-12-25

- The setup fee is 3,000 to 5,000 rupees and includes the first month.
- A shortage of cash is funded by equal investments from both.

### Still to decide

- How often is profit shared, and how much cash is kept back?

---

# 41. Glossary

| Term | Meaning |
|---|---|
| Tenant | One institute/customer workspace in the SaaS platform |
| Branch | A physical or operational location belonging to an institute |
| Program | School, coaching, or another educational offering |
| Enrollment | A student's participation in a program at a branch for a period |
| Guardian | An authorised parent or responsible adult linked to a student |
| Fee account | Financial ledger associated with an enrollment |
| Payment allocation | The part of a payment applied to one or more invoices |
| RBAC | Role-Based Access Control |
| RLS | PostgreSQL Row-Level Security |
| Idempotency | Repeating an operation safely without duplicating its effect |
| Resumable upload | Upload protocol that can recover from interruption |
| LangGraph | Framework for orchestrating stateful AI workflows |
| RAG | Retrieval-Augmented Generation |
| AutoPilot | Optional scheduled AI content-production workflow |
| AI CarryON | Creator/content automation platform integrated with the institute |

---

# 42. Final product principles

These are the principles that should guide implementation decisions.

1. Build a reusable SaaS product, not a one-institute codebase.
2. Amit Coaching Institute Hansi is the first pilot tenant.
3. Store the pilot's two-branch arrangement as configuration.
4. Keep one student identity with multiple separate enrollments.
5. Keep academic structures distinct where school and coaching workflows differ.
6. Keep fee ledgers separate by enrollment while supporting central accounting.
7. Send WhatsApp receipts after confirmed payments, without coupling delivery success to payment success.
8. Design for an owner who can operate the institute alone.
9. Support temporary and recurring delegation without sharing owner credentials.
10. Keep sensitive actions permission-controlled and auditable.
11. Make the product Hindi-friendly, mobile-first, and resilient to weak connectivity.
12. Keep AI recommendations separate from authoritative student, financial, and academic records.
13. Keep AI CarryON non-invasive and independent of existing recording/streaming hardware.
14. Upload large recorded videos directly to YouTube where supported, rather than proxying them through our server.
15. Make weekly AI AutoPilot optional, disabled by default, and controllable by the owner.
16. Start public AI replies in draft/approval mode.
17. Keep tenant data, AI memory, files, OAuth credentials, and background jobs isolated.
18. Prefer a modular monolith initially; extract services only when justified.
19. Track provider usage and costs. Do not promise that third-party services are free.
20. Validate actual institute workflows with Mukesh Sir before production deployment.

---

## Closing statement

The goal is not to make Amit Coaching Institute Hansi adapt to complicated software.

The goal is to build software that adapts to the institute, reduces repetitive work, gives the owner visibility, helps staff perform assigned tasks, gives parents clear information, and supports the institute's educational content.

Amit Coaching Institute Hansi will be the first practical implementation. The underlying platform should remain configurable and reusable for many institutes in the future.

**Build once as a configurable platform. Validate with the pilot. Improve from real usage. Scale without creating a separate codebase for every customer.**


# 43. Architecture handoff: what Claude must produce first

## 43.1 Purpose of this handoff

This README is the product and requirements source of truth. The first task for Claude is **not to start coding the application**. Claude must first read this entire README and produce a coherent, reviewable architecture for the complete Institute OS ecosystem.

The architecture must cover the complete product, even though implementation will happen gradually. It must show how the public website, owner/staff dashboard, parent portal, student portal, Institute ERP, AI Institute Assistant, and AI CarryON fit together, what they share, what must remain isolated, and how the system can start cheaply and grow safely.

The first architecture should be understandable by:

- The product owner and institute owner.
- A developer joining the project later.
- A technical reviewer or mentor.
- A potential institute customer evaluating the platform.
- Claude or another coding assistant in future sessions.

Do not omit a subsystem simply because it will be implemented in a later phase. Show it in the target architecture and clearly label it as **MVP**, **later phase**, or **future/optional**.

## 43.2 Primary instruction to Claude

Copy this instruction when uploading this README to Claude:

> You are acting as a principal software architect. Read the complete README before proposing anything. Treat it as the authoritative product requirements and decision record for Institute OS. Your first deliverable is an architecture and technical design package for the entire ecosystem, not an implementation of the application.
>
> The product is a reusable multi-tenant Institute Management SaaS. Amit Coaching Institute Hansi is the first pilot tenant, not the only customer and not a hardcoded special case. The system includes a public institute website, owner/staff dashboard, parent portal, student portal, shared Institute ERP, AI Institute Assistant, and the separately permissioned AI CarryON YouTube/content subsystem.
>
> Use the confirmed decisions in the README. Do not silently turn unknown details into facts. Put unresolved items in an assumptions/open-decisions register. If a decision is essential to architecture, state a conservative recommendation and explain its trade-offs.
>
> Recommended initial stack: Next.js + TypeScript for the web application, Node.js/TypeScript for server-side application services, PostgreSQL as the primary relational database, Prisma as ORM, Zod for input validation, Tailwind CSS for UI, and a modular monolith. Keep provider adapters so external services can be changed. Do not add FastAPI, microservices, Kubernetes, Redis, Qdrant, or a permanent worker to the first deployment unless a specific requirement justifies it. Python/LangGraph and dedicated media workers may be introduced in later phases for AI CarryON workflows.
>
> Hosting target: Hostinger for the Next.js application, subject to the exact plan's current runtime limits. Do not assume managed Node.js hosting supports permanent background workers, inbound WebSockets, Docker, Redis, Python, FFmpeg, or long-running jobs. Design the first release so the web application can work without those capabilities. Use a managed PostgreSQL database and private object storage where appropriate. Show a separate worker/VPS or external service as a later deployment option for jobs that need it. Verify current provider capabilities before treating them as guaranteed.
>
> Produce the architecture documentation listed in Section 45. Include Mermaid diagrams in the Markdown documentation, a clear explanation of every major subsystem, trust boundaries, tenant isolation, role/permission model, core data relationships, key workflows, deployment topology, API boundaries, job lifecycle, security controls, failure handling, testing strategy, and a staged infrastructure plan. The diagrams must be syntactically valid Mermaid and should render in GitHub.
>
> Preserve the complete target architecture while separating it from the first MVP. Map every module to the 39 implementation phases in Section 38. Identify dependencies and phase exit criteria. Break phases into small, independently testable GitHub checkpoints that can be completed in short Claude usage sessions. Do not promise that a phase fits a particular free-tier time window or token allowance; instead make each phase resumable and checkpointed.
>
> Do not generate application code yet. First inspect the requirements, identify contradictions or missing information, create the architecture package, cross-check it against this README, and report what is confirmed, recommended, assumed, and still needs validation with the institute. Ask for approval before beginning Phase 00 or Phase 01 implementation.

## 43.3 Required behaviour from Claude

Claude must:

1. Read all sections, including appendices and phase descriptions; do not rely only on the table of contents or executive summary.
2. Preserve confirmed requirements and distinguish them from recommendations.
3. Never assume current staffing, exact fee policies, exact student counts, exact branch addresses, or current institute workflows without validation.
4. Keep the school and coaching academic models distinct while allowing one student identity to have multiple enrollments.
5. Model the pilot's two branches as configuration, not global product logic.
6. Design parent access around verified guardian relationships and authorised enrollments, not merely a shared phone number.
7. Treat payment confirmation, fee ledger updates, receipt generation, and WhatsApp delivery as separate states.
8. Keep AI outputs advisory or draft-based unless an authorised human approves a consequential action.
9. Keep AI CarryON public YouTube interactions isolated from private ERP records.
10. Explain what can run on the initial Hostinger deployment and what must wait for a separate worker.
11. Avoid overengineering. Start with a modular monolith and introduce infrastructure only when a real phase requires it.
12. Include diagrams and explanatory prose; diagrams alone are insufficient.

## 43.4 Expected architecture review outcome

At the end of the architecture stage, the project owner should be able to explain:

- Who uses the system and which interface each person sees.
- How a tenant, branch, program, student, guardian, enrollment and fee account relate.
- How permissions are checked on every protected request.
- How school and coaching operations coexist without being forced into one academic model.
- How payment and receipt workflows work, including WhatsApp failures.
- How AI CarryON works without controlling the teacher's existing streaming hardware.
- Which services are required for the MVP and which are later additions.
- How a low-cost pilot can evolve into a reliable multi-tenant SaaS.
- What each development phase delivers and how it is tested and committed to GitHub.

---

# 44. Canonical system architecture and boundaries

## 44.1 Logical ecosystem

The platform is one product with multiple user experiences and bounded modules. These are not separate disconnected websites with separate databases.

```mermaid
flowchart TB
    Visitor[Public visitor] --> Public[Public Institute Website]
    Owner[Institute owner] --> Admin[Owner and Staff Dashboard]
    Staff[Authorised staff and teachers] --> Admin
    Parent[Verified parent or guardian] --> ParentPortal[Parent Portal]
    Student[Authorised student] --> StudentPortal[Student Portal]

    Public --> WebApp[Next.js Web Application]
    Admin --> WebApp
    ParentPortal --> WebApp
    StudentPortal --> WebApp

    WebApp --> Auth[Authentication and Tenant Access]
    Auth --> App[Modular Institute OS Application]
    App --> ERP[Institute ERP Modules]
    App --> Assistant[AI Institute Assistant]
    App --> CarryON[AI CarryON Module]

    ERP --> DB[(PostgreSQL)]
    Assistant --> DB
    CarryON --> ContentDB[(Content and workflow records)]
    App --> Storage[(Private Object Storage)]
    App --> Providers[External Providers]
    CarryON --> YouTube[YouTube APIs]
    Providers --> WhatsApp[WhatsApp Business API]
    Providers --> Email[Email and notification provider]
    CarryON --> AI[LLM, voice, transcription and image providers]
```

The diagram is logical, not a demand to deploy every box as an independent service. Initially, the web application, authentication integration, domain services and API routes can live in one modular Next.js application. Database, storage and third-party APIs remain external dependencies.

## 44.2 User-facing applications

Use one responsive web application and a consistent design system. Route users to the correct experience after authentication and authorise every server-side operation.

| Experience | Example route | Access |
|---|---|---|
| Public website | `/` | Public, with published content only |
| Admission enquiry | `/admissions/enquiry` | Public form with abuse protection |
| Owner/staff dashboard | `/admin` | Authenticated tenant membership and permissions |
| Parent portal | `/parent` | Verified guardian and child/enrollment scope |
| Student portal | `/student` | Authenticated student identity and age-appropriate permissions |
| Account/authentication | `/login`, `/forgot-password` | Authentication flow |

Routes are illustrative. Claude may propose a better route convention, but the four user experiences and their access boundaries must remain.

## 44.3 Modular monolith boundaries

The first implementation should be a modular monolith with explicit module ownership. A module owns its domain rules, validation, database access patterns and application services. Other modules should call its public service interface rather than reaching into internal implementation details.

Suggested modules:

- `identity-access`: users, sessions, tenant memberships, roles, permissions, guardian/student identity linking.
- `tenancy`: tenants, institute settings, branches, programs, tenant configuration.
- `public-site`: published pages, contact details, admission enquiries, announcements and SEO metadata.
- `admissions`: enquiries, applications, documents, duplicate review and admission activation.
- `students`: student master records, guardian links and enrollment history.
- `academics-school`: academic years, classes, sections, subjects, exams and report cards.
- `academics-coaching`: courses, batches, sessions, tests and batch assignments.
- `staff`: staff profiles, teacher assignments, leave and payroll access.
- `attendance`: attendance sessions, attendance records and corrections.
- `finance`: fee structures, invoices, payments, allocations, receipts, refunds, concessions and expenses.
- `communications`: notices, WhatsApp/email delivery, templates and notification preferences.
- `parent-student-portals`: read models and portal-specific use cases, always protected by identity/access services.
- `timetable-learning`: schedules, homework, learning resources and syllabus progress.
- `tasks-approvals`: delegation, task assignments, approvals and audit history.
- `reporting`: dashboards, reports and exports.
- `ai-institute-assistant`: permission-aware retrieval, answer generation and proposed actions.
- `ai-carryon`: YouTube channels, content projects, metadata, live workflows, comments, transcripts and AutoPilot.
- `integrations`: provider adapters and webhooks.
- `audit`: security and business audit events.

Do not create a separate deployable service for each module at the start. Module boundaries are code and data ownership boundaries first. Extract a module only when scale, security, team ownership or runtime requirements justify it.

## 44.4 Tenant context and request lifecycle

Every protected request must establish trusted identity and tenant context on the server:

1. Validate the session/token using the chosen authentication mechanism.
2. Resolve the active tenant membership from server-controlled records.
3. Verify that the membership is active and the user is allowed to use the requested tenant.
4. Resolve role and fine-grained permissions, including branch/program/resource scope.
5. Validate the requested resource belongs to the resolved tenant.
6. Execute the domain operation through the owning module.
7. Record audit events for sensitive changes.
8. Return only fields the caller is allowed to see.

Never trust a browser-supplied `tenant_id`, `branch_id`, `student_id`, `guardian_id`, or role as proof of access. These identifiers are selectors only; the server must verify membership and scope. Consider PostgreSQL Row-Level Security as defence-in-depth after the application-level model is tested. If RLS is used with connection pooling, document how tenant context is set and reset safely for each transaction.

## 44.5 Data and integration boundaries

- PostgreSQL is the system of record for tenants, identities, enrollments, attendance, finance, academic records, approvals and workflow state.
- Object storage holds private documents, generated receipts, approved learning materials and media assets. Database rows store metadata and object keys, not public permanent file URLs.
- External providers own delivery or processing status at their boundary. Store provider IDs and reconcile callbacks rather than assuming a request succeeded.
- YouTube owns published video/broadcast state. Store external IDs and periodically reconcile when needed.
- AI model responses are untrusted suggestions. Validate outputs and pass consequential actions through normal domain services and permissions.
- Vector indexes, if introduced, are derived search indexes, not authoritative records. Every retrieval must be tenant- and permission-scoped.

## 44.6 School and coaching model separation

Do not model every educational activity as `class + section`. School and coaching have different concepts. Share only genuinely common concepts such as student identity, staff identity, subject catalogue where appropriate, calendar infrastructure and file storage. Keep school class/section/academic-year workflows separate from coaching course/batch/session/test workflows.

A student can have more than one enrollment. An enrollment determines its branch, program, academic context and fee account. The parent portal must present only the enrollments authorised for that verified guardian.

## 44.7 Finance boundary

Finance is a high-integrity module. Use immutable or append-only transaction history for confirmed financial events. Correct errors with reversals, refunds or adjustments rather than deleting or silently editing confirmed transactions. Payment provider callbacks must be authenticated and idempotent. Cash confirmation must be performed by an authorised person. A WhatsApp or email delivery failure must never reverse a confirmed payment.

## 44.8 AI CarryON boundary

AI CarryON shares the platform's tenant identity and billing/usage controls where appropriate, but its content records, YouTube OAuth credentials, prompts, retrieval sources and workflow state must be separately permissioned. Public YouTube comments/live chat must never be used as a path into private ERP data. A channel's public identity is not proof that a commenter is a student or parent.

The first version must not control OBS, the teacher's phone, camera, microphone, encoder or YouTube Studio interface. It can prepare/schedule YouTube resources through authorised APIs and support the teacher's existing manual streaming workflow.

---

# 45. Architecture diagrams and documentation deliverables

Claude must create these files under a top-level `docs/architecture/` directory. Use Markdown and Mermaid so the documentation can be reviewed directly on GitHub. Keep diagrams readable and split very large diagrams into smaller views.

| File | Required contents |
|---|---|
| `00-architecture-overview.md` | Executive architecture, design principles, system context and scope |
| `01-system-context.md` | C4-style context diagram, user groups, external systems and trust boundaries |
| `02-container-architecture.md` | Next.js app, application modules, PostgreSQL, object storage, providers, later workers |
| `03-module-boundaries.md` | Module responsibilities, ownership, dependencies and forbidden dependencies |
| `04-deployment-architecture.md` | Local, staging, initial Hostinger pilot and later worker/VPS deployment diagrams |
| `05-tenant-isolation.md` | Tenant context lifecycle, tenant-scoped data, files, queues, AI retrieval and OAuth isolation |
| `06-identity-and-permissions.md` | Authentication, RBAC/ABAC scope, role matrix, guardian/student access and approval policy |
| `07-domain-model-and-erd.md` | ERD, entity descriptions, cardinalities, tenant ownership and important constraints |
| `08-admissions-and-enrollment-flows.md` | Enquiry-to-admission, duplicate review, enrollment and multi-program student flows |
| `09-academic-workflows.md` | School and coaching structure, attendance, exams, homework, timetable and publication workflows |
| `10-finance-and-receipts.md` | Fee invoice/payment/allocation/receipt/refund/reconciliation sequence diagrams |
| `11-notification-architecture.md` | WhatsApp/email templates, consent, outbox, retries, delivery webhooks and failure states |
| `12-ai-institute-assistant.md` | Permission-aware retrieval, read/propose/confirm/execute flow and audit |
| `13-ai-carryon-architecture.md` | YouTube integration, content projects, Live, long-form, Shorts, AutoPilot and AI agents |
| `14-api-and-webhook-contracts.md` | API conventions, validation, errors, pagination, idempotency and provider webhook security |
| `15-background-jobs-and-reliability.md` | Job lifecycle, scheduler, outbox, retry, dead-letter/manual recovery and later worker topology |
| `16-security-privacy-and-child-safety.md` | Threat model, data classification, access controls, file access, audit, retention and incident response |
| `17-testing-and-quality-strategy.md` | Unit, integration, end-to-end, tenant-isolation, finance and provider contract tests |
| `18-phase-dependency-map.md` | All 39 phases, dependencies, deliverables, acceptance criteria and deployment gates |
| `19-assumptions-and-open-decisions.md` | Confirmed facts, recommendations, assumptions, questions for Mukesh Sir and product owner |
| `20-architecture-decisions.md` | Architecture Decision Records (ADRs), alternatives, trade-offs and status |

Also create:

- `docs/architecture/README.md`: navigation index and how to read the architecture pack.
- `docs/architecture/glossary.md`: shared domain and technical terms.
- `docs/architecture/diagrams/`: optional standalone Mermaid diagrams if useful.
- `docs/architecture/adr/`: one ADR per important technical decision.

## 45.1 Diagram requirements

At minimum include:

1. Ecosystem/system context diagram.
2. Container/deployment diagram for the initial pilot and target future architecture.
3. Module dependency diagram.
4. Tenant-aware request authorization sequence.
5. Entity relationship diagram covering the core entities and their tenant ownership.
6. Admission and multi-enrollment sequence.
7. Payment -> allocation -> receipt -> WhatsApp notification sequence, including failure paths.
8. Parent access authorization sequence.
9. Attendance submission and correction sequence.
10. Examination marks approval/publication sequence.
11. AI assistant read-only and consequential-action sequences.
12. AI CarryON YouTube Live workflow sequence.
13. Long-form resumable upload sequence.
14. Shorts production and approval sequence.
15. Background job lifecycle and retry sequence.
16. Phase/dependency roadmap diagram.

Use Mermaid `flowchart`, `sequenceDiagram`, `erDiagram` and `stateDiagram-v2` as appropriate. Ensure every diagram renders in GitHub. Do not create a single unreadable mega-diagram.

## 45.2 ERD quality requirements

The ERD must show, at minimum:

- Tenant -> branches -> programs/branch-program configuration.
- Tenant memberships -> users -> roles/permissions.
- Student -> guardian links -> enrollments.
- Enrollment -> branch/program/academic context/fee account.
- School classes/sections and coaching courses/batches as distinct structures.
- Staff -> teacher assignments -> classes/batches/sessions.
- Attendance session -> attendance records.
- Fee account -> invoices -> payments -> payment allocations -> receipts/refunds.
- Exams -> subjects -> marks -> report cards.
- Notices/tasks/approvals/audit events.
- YouTube channels -> content projects -> assets -> publishing records -> analytics.

For every entity, specify whether it is tenant-owned, global/platform-owned, or a derived/read-model record. Specify primary keys, tenant-scoped uniqueness, foreign keys, soft-delete/archive rules and audit requirements. Do not put sensitive personal data into logs or vector indexes without a justified need.

## 45.3 Role and permission matrix

Include at least these actors: Platform Admin, Institute Owner/Super Admin, Principal/Academic Head, Central Accountant, Admission Assistant, Branch Coordinator, Teacher, Parent/Guardian and Student.

For each module, show read/create/update/approve/export/manage permissions and applicable scope: tenant, branch, program, assigned class/batch, linked child, own record. Mark owner-only and approval-required actions. The matrix is a starting point and must remain configurable per tenant.

---

# 46. Recommended repository structure

Use a single GitHub repository initially. The structure should support a modular monolith and future worker extraction without prematurely creating a monorepo of separately deployed services.

```text
institute-os/
├── README.md
├── package.json
├── pnpm-lock.yaml
├── pnpm-workspace.yaml              # only if workspace packages are genuinely needed
├── next.config.ts
├── tsconfig.json
├── eslint.config.*
├── .gitignore
├── .env.example
├── prisma/
│   ├── schema.prisma
│   ├── migrations/
│   └── seed.ts
├── public/
│   ├── branding/
│   └── assets/
├── src/
│   ├── app/
│   │   ├── (public)/
│   │   ├── (auth)/
│   │   ├── admin/
│   │   ├── parent/
│   │   ├── student/
│   │   └── api/
│   ├── modules/
│   │   ├── identity-access/
│   │   ├── tenancy/
│   │   ├── public-site/
│   │   ├── admissions/
│   │   ├── students/
│   │   ├── academics-school/
│   │   ├── academics-coaching/
│   │   ├── staff/
│   │   ├── attendance/
│   │   ├── finance/
│   │   ├── communications/
│   │   ├── timetable-learning/
│   │   ├── tasks-approvals/
│   │   ├── reporting/
│   │   ├── ai-institute-assistant/
│   │   ├── ai-carryon/
│   │   └── audit/
│   ├── components/
│   │   ├── ui/
│   │   └── shared/
│   ├── lib/
│   │   ├── auth/
│   │   ├── db/
│   │   ├── env/
│   │   ├── logging/
│   │   ├── security/
│   │   └── validation/
│   ├── integrations/
│   │   ├── storage/
│   │   ├── whatsapp/
│   │   ├── email/
│   │   ├── youtube/
│   │   └── ai-providers/
│   ├── jobs/
│   ├── styles/
│   └── types/
├── tests/
│   ├── unit/
│   ├── integration/
│   ├── e2e/
│   └── security/
├── scripts/
├── docs/
│   ├── architecture/
│   ├── development/
│   ├── operations/
│   └── decisions/
└── .github/
    ├── workflows/
    ├── ISSUE_TEMPLATE/
    └── pull_request_template.md
```

This is a proposed structure, not a requirement to create empty folders in the first phase. Claude should refine it and explain any changes. Avoid one giant `utils` folder and avoid putting business logic directly into page components or route handlers.

## 46.1 Module internal structure

A typical module may use:

```text
src/modules/finance/
├── domain/
│   ├── entities/
│   ├── value-objects/
│   ├── policies/
│   └── errors/
├── application/
│   ├── commands/
│   ├── queries/
│   ├── services/
│   └── dto/
├── infrastructure/
│   ├── repositories/
│   └── providers/
├── presentation/
│   └── validators/
└── index.ts
```

Use the level of separation that improves clarity. Do not generate boilerplate layers that contain no meaningful logic. Domain rules must not depend on React components or external AI providers.

---

# 47. Phase execution protocol and free-tier working cadence

## 47.1 The phase is the unit of delivery

The 39 phases in Section 38 describe the product implementation order. Each phase must be small enough to pause safely, resume in a later Claude session, test locally and push to GitHub. A phase may be split into multiple checkpoints when its scope is still too large.

Do not design phases around a promised number of hours, messages, tokens or a specific free-tier reset schedule. Free-tier allowances and product limits can change. Instead, design work so that a usage limit or interruption never leaves the repository in an unknown state.

## 47.2 Required phase card

Before coding a phase, create or update a short phase card in `docs/implementation/phase-XX.md` containing:

- Phase number and name.
- Goal and user value.
- Included scope.
- Explicitly excluded scope.
- Prerequisites and dependencies.
- Files/modules expected to change.
- Database changes and migration plan, if any.
- API/UI changes, if any.
- Security and tenant-isolation implications.
- Test plan.
- Acceptance criteria.
- Rollback/recovery notes.
- Git branch and intended commit message.
- Known questions or blockers.

## 47.3 Small checkpoint pattern

Split work into the following checkpoints where applicable:

1. **Inspect:** inspect current repository and relevant architecture docs; report the plan without editing.
2. **Plan:** define the smallest implementation slice and list files to change.
3. **Implement:** change only the agreed scope.
4. **Verify:** run formatting/lint, TypeScript checks, unit/integration tests and build as applicable.
5. **Review:** inspect diff, security, tenant scoping, migrations, responsive UI and error states.
6. **Document:** update README, module docs, phase card and ADRs if decisions changed.
7. **Commit:** commit a coherent working slice.
8. **Push:** push the branch and open/merge a pull request according to the repository workflow.
9. **Checkpoint:** update `docs/implementation/STATUS.md` with completed work, commit hash, tests, remaining work and the exact next step.

If a phase is too large for one Claude session, create multiple commits under the same phase branch. Do not mark the phase complete until all acceptance criteria pass.

## 47.4 GitHub workflow

Recommended branch model:

- `main`: stable, reviewed and deployable code.
- `phase/00-discovery`, `phase/01-foundation`, etc.: active phase work.
- `fix/<short-description>`: focused bug fixes.
- `docs/<short-description>`: documentation-only changes.

Use pull requests even if the developer is working alone. The PR description should contain purpose, screenshots where relevant, tests run, migration notes, security impact and known limitations. Protect `main` from accidental direct pushes when practical.

Suggested commit prefixes:

- `docs:` documentation and diagrams.
- `feat:` user-visible capability.
- `fix:` bug fix.
- `test:` tests.
- `refactor:` internal restructuring without behaviour change.
- `chore:` tooling and maintenance.
- `security:` security-specific change.

Never commit `.env` files, API keys, OAuth client secrets, database passwords, private certificates, real student records, parent phone numbers, payment details or production exports. If a secret is committed, rotate it; deleting it from the latest commit is not sufficient.

## 47.5 Session-end handoff note

At the end of every Claude session, update a concise handoff note with:

```text
Current phase:
Current branch:
Latest commit:
Completed in this session:
Files changed:
Commands/tests run and results:
Known bugs or incomplete work:
Database migration status:
Security/tenant-isolation checks:
Next smallest task:
Do not do yet:
```

Store the durable status in `docs/implementation/STATUS.md`, not only in the chat transcript. This allows work to resume even if the chat context is lost or the free-tier allowance resets.

## 47.6 Completion definition

A phase is complete only when its acceptance criteria are met, tests pass, documentation is updated, the diff is reviewed, no secrets or real personal data are committed, migrations are reproducible, and the work is pushed to GitHub. A successful local demo alone is not phase completion.

---

# 48. Claude collaboration and implementation rules

Use the following rules in every implementation session:

1. Read `README.md`, the architecture docs and `docs/implementation/STATUS.md` before making changes.
2. Inspect the existing repository before proposing file creation or replacing code.
3. Do not rewrite working modules merely to match personal style preferences.
4. Work only on the current approved phase and its explicit scope.
5. Do not silently change architecture decisions. Propose an ADR and explain the trade-off first.
6. Do not add a dependency without explaining why it is needed and checking whether an existing dependency can do the job.
7. Do not expose secrets to client components or browser bundles. Keep privileged operations server-side.
8. Validate all external inputs with schemas and perform authorization in server-side domain/application services.
9. Use tenant context derived from authenticated membership, not a client-supplied tenant ID.
10. Every tenant-owned query must be tenant-scoped. Add negative tests proving cross-tenant access is denied.
11. Use database transactions for multi-record financial and enrollment operations.
12. Use idempotency and unique constraints for payment callbacks, receipt creation, notification jobs and publishing actions.
13. Do not trust AI output as executable business logic. Validate it and route actions through normal permission checks.
14. Keep user-facing error messages understandable and avoid leaking stack traces, secrets or private records.
15. Make pages responsive and usable on low-cost Android phones; provide Hindi-friendly copy and accessible controls where required.
16. Include loading, empty, success, validation and failure states in UI work.
17. Do not create fake production data or claim an integration works without testing it against a sandbox or clearly labelling it as mocked.
18. Do not claim a phase is complete if lint, type-check, tests or build fail. Report failures honestly.
19. Do not automatically push or merge changes unless the user has authorised the action and the available GitHub workflow supports it. Otherwise provide the exact commands and commit summary.
20. At session end, update the status/handoff note and identify the next smallest task.

## 48.1 Reusable prompt for one implementation phase

> Read the complete root README, `docs/architecture/README.md`, the relevant architecture documents, and `docs/implementation/STATUS.md`. We are implementing Phase [XX] only. First inspect the repository and summarise the current state, prerequisites, scope, files likely to change, security/tenant implications and test plan. Do not edit files until you present a small plan. After approval, implement the smallest coherent checkpoint. Run the relevant checks, review the diff, update documentation and phase status, and report exact commands and results. Do not start another phase. Do not invent completed tests or integrations. Keep all secrets and real institute data out of Git.

## 48.2 Reusable prompt for an architecture change

> The current implementation or new requirement may affect the approved architecture. Do not silently refactor. Explain the current decision, the new requirement, options, trade-offs, migration impact, security/tenant impact and recommendation. Draft an ADR. Wait for approval before implementing a breaking or cross-module change.

---

# 49. Architecture decision register

The following decisions are the starting baseline. Claude should record each as an ADR and revise only with an explicit reason and review.

| ID | Decision | Status | Rationale / condition |
|---|---|---|---|
| ADR-001 | Build a reusable multi-tenant SaaS | Confirmed | Pilot is not the only customer |
| ADR-002 | One student identity, multiple enrollments | Confirmed | Supports school and coaching participation |
| ADR-003 | Separate school and coaching academic models | Confirmed | Their operational workflows differ |
| ADR-004 | One platform with public, admin, parent and student experiences | Confirmed | Shared backend with separate access controls |
| ADR-005 | Owner-first; staff delegation optional | Confirmed | Do not force complex staffing setup |
| ADR-006 | Modular monolith initially | Recommended baseline | Lower operational complexity and cost |
| ADR-007 | Next.js + TypeScript + Node.js | Recommended baseline | One primary application runtime |
| ADR-008 | PostgreSQL as system of record | Recommended baseline | Relational integrity for finance and enrollments |
| ADR-009 | Prisma ORM and Zod validation | Recommended baseline | Type-safe data access and validation; verify fit during Phase 01 |
| ADR-010 | Hostinger for initial web hosting | Candidate, plan-dependent | Verify Next.js/runtime limits for purchased plan |
| ADR-011 | Managed PostgreSQL and private object storage | Recommended baseline | Keep database and file durability independent of web hosting |
| ADR-012 | No permanent worker requirement in initial deployment | Confirmed constraint for managed Hostinger target | Use bounded scheduled jobs until worker infrastructure exists |
| ADR-013 | Separate worker/VPS for heavy or continuous jobs later | Future | Needed for FFmpeg, continuous polling and long-running AI workflows |
| ADR-014 | LangGraph introduced only when AI workflows justify it | Future | Do not add orchestration complexity to the ERP core |
| ADR-015 | AI CarryON isolated from private ERP data | Confirmed | Public content interactions cannot disclose student/finance records |
| ADR-016 | WhatsApp receipt delivery is independent of payment confirmation | Confirmed | Provider failure cannot undo a confirmed payment |
| ADR-017 | AutoPilot disabled by default and approval-first | Confirmed | Owner control and quality assurance |
| ADR-018 | GitHub is the source of truth; phase-based pull requests | Confirmed | Reviewable, resumable development |
| ADR-019 | Use free/developer tiers for development only | Recommended baseline | Production data needs dependable backups and service commitments |
| ADR-020 | No microservices/Kubernetes in the first release | Recommended baseline | Extract services only when justified |

For each ADR include: context, decision, alternatives considered, positive/negative consequences, security impact, cost/operational impact, date, status and superseded decision if applicable.

---

# 50. Architecture review and sign-off checklist

Claude's architecture package is ready for review only when the following are true:

## Product completeness

- [ ] Public website, owner/staff dashboard, parent portal and student portal are all represented.
- [ ] All ERP modules in this README are represented, including later-phase modules.
- [ ] AI Institute Assistant is represented with permission-aware access.
- [ ] AI CarryON is represented as a connected but separately permissioned subsystem.
- [ ] Pilot configuration is distinguished from reusable SaaS capabilities.

## Domain and data correctness

- [ ] Tenant, branch, program, branch-program configuration and academic year relationships are clear.
- [ ] One student can have multiple enrollments without duplicating student identity.
- [ ] School and coaching structures are separate where their workflows differ.
- [ ] Guardian links and authorised enrollment scope are explicit.
- [ ] Fee account, invoice, payment, allocation, receipt, refund and reconciliation relationships are explicit.
- [ ] Financial history is auditable and correction mechanisms are defined.

## Security and privacy

- [ ] Tenant context is established server-side.
- [ ] Cross-tenant access is denied by design and covered by tests.
- [ ] Role permissions include branch/program/assignment/guardian scope.
- [ ] Parent/student access is restricted to authorised records.
- [ ] Private files use protected access and short-lived signed URLs where appropriate.
- [ ] Secrets are never stored in Git or exposed to browser code.
- [ ] AI retrieval and AI CarryON public interactions cannot cross privacy boundaries.
- [ ] Audit events cover sensitive actions.
- [ ] Child safety, consent, retention and incident response are considered.

## Operations and deployment

- [ ] Initial Hostinger deployment assumptions are verified against the selected plan.
- [ ] The MVP does not depend on unavailable permanent workers or inbound WebSockets.
- [ ] Database, object storage, backups and environment separation are documented.
- [ ] Heavy AI/video jobs have a later worker topology.
- [ ] Retry, idempotency, reconciliation and manual recovery are documented.
- [ ] Cost drivers and upgrade triggers are visible.

## Implementation readiness

- [ ] Every module maps to one or more of the 39 phases.
- [ ] Dependencies and acceptance criteria are stated.
- [ ] Repository structure is proposed and justified.
- [ ] GitHub workflow and session handoff are documented.
- [ ] Open questions are not presented as confirmed facts.
- [ ] Mermaid diagrams render correctly on GitHub.
- [ ] The architecture pack has been checked against the root README for omissions and contradictions.
- [ ] No application implementation begins until the architecture is reviewed and approved.

**Architecture sign-off rule:** The architecture is a reviewed baseline, not an irreversible contract. Changes are allowed through documented ADRs. The goal is to avoid accidental inconsistency, not to prevent sensible evolution.
