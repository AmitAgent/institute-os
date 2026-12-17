# ADR-0053: Enquiry follow-ups, family requests and website announcements

- **Status:** Accepted
- **Date:** 2026-12-17
- **Builds on:** ADR-0007 (public website), ADR-0008 (admission enquiries), ADR-0010 (people records), ADR-0028 (notices)

## Context

Enquiries arrive but nobody owns the call-back, so families wait and are forgotten. Parents' complaints arrive by
phone, at the gate or on WhatsApp, with no record of who answered or whether it was solved. The public website has
no way to post news.

## Decision

1. **Enquiry follow-ups** (`enquiry_followups`, `enquiry_activities`). One follow-up row per enquiry: an owner (a
   staff member who works in the enquiry's branch) and a due date. Each call, WhatsApp message, visit or note is an
   activity with an optional outcome and next date; a next date moves the due date; a first contact moves a new
   enquiry to "contacted". `admissions.manage` changes them, `admissions.read` sees them. An open enquiry (new or
   contacted) past its due date is **overdue**. Activities are history: never changed or deleted (trigger). The
   enquiry table's own guard is untouched.
2. **Family requests** (`family_requests`, `family_request_messages`): a complaint, query or meeting request, with a
   category, priority, status (`open → in_progress → resolved → closed`; a parent reply to a resolved one reopens it),
   assigned staff, conversation and resolution.
   - A parent raises one from the portal (`/parent/requests`) about themselves or one of THEIR children (checked
     against verified links on the server). They see only their own requests, and never staff's internal notes (not
     even read for them).
   - Staff with `complaints.manage` (owner, principal, branch coordinator) can raise one for a family, assign,
     prioritise, answer, add internal notes, resolve and close. `complaints.read` (plus accountant and admission
     assistant) can see them. The branch is the child's; a request with no child is seen only with all-branch scope.
   - Priority sets a due time (urgent 24 h, high 48 h, normal 72 h, low 7 days; a portal complaint starts high).
     Past it and unresolved, the request is **overdue**.
   - What the family wrote never changes; messages are history; a closed request is final; nothing is deleted.
3. **Escalation.** Overdue follow-ups and overdue requests are queries (`listDueFollowups({overdueOnly})`,
   `listOverdueRequests`) that the owner's Command Centre (Phase 45) shows. No message is sent: escalation is a list
   Sir sees every day, not a notification to set up.
4. **Communication history** per family (`/admin/requests/family/<guardian>`): the family's requests (with
   `complaints.read`) and the notifications sent to them (event, channel, status, time; with `messages.read`).
   Message text and phone numbers are not repeated. Like guardian records, it needs all-branch scope.
5. **Website announcements** (`public_announcements`), managed with `public_site.manage` and all-branch scope like
   the rest of the public site: draft → published → archived, an optional last day. Shown on `/` (newest three) and
   `/announcements`. Saving and publishing refuse a title or body containing the full name (two words or more,
   ignoring case and spacing) of any student of the institute. A published announcement's text never changes. The
   public read selects only title, body and date (no ids), and the public-files unit test now allows this one table.
   This is a separate table rather than a notice audience `public`: notices are guardian-facing, frozen with
   audiences, and read through the portal; mixing the public internet into that path would widen what the notice
   queries may return.

## Consequences

- New permissions `complaints.read` and `complaints.manage` (module `complaints`); navigation gains Requests for
  staff and parents, and Announcements on the public site.
- The student-name check catches full names only; a first name alone is not caught. Staff are told not to name
  students.
- Parents are not yet notified of staff replies by WhatsApp (needs a registered template); they see replies in the
  portal.
