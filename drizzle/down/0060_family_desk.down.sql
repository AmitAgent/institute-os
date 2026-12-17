-- Removes enquiry follow-ups, family requests and public announcements (Phase 46, ADR-0053). DATA LOSS: every
-- follow-up, call log, complaint, query, meeting request with its messages, and announcement. Run by hand, then
-- delete the 0060 row from drizzle.__drizzle_migrations.
DROP TABLE family_request_messages;
DROP TABLE family_requests;
DROP TABLE enquiry_activities;
DROP TABLE enquiry_followups;
DROP TABLE public_announcements;
DROP FUNCTION family_desk_history_frozen();
DROP FUNCTION family_desk_no_delete();
DROP FUNCTION family_requests_guard();
DROP FUNCTION public_announcements_guard();
