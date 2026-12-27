# ADR-0042: Live chat draft assistant

- **Status:** Accepted
- **Date:** 2026-12-16
- **Phase:** 35 (35A.1, 35A.2, 35B)

> **Retired by [ADR-0101](0101-promo-shorts-only.md) (2026-12-27).** The feature is gone; its data is kept read-only and can be exported. Messages already read are still deleted after 7 days.

## Context

README §23.4-23.6, §28.2-28.3: during a live class, genuine questions should get draft answers for the teacher to
approve, and nothing sensitive may ever be answered in the public chat. The phase brief asks to choose between a small
worker and a coarse cron for polling, and to limit modes to ignore, draft only and human approval (no auto-reply).

## Decision

1. **Coarse cron, no worker.** The existing `POST /api/cron/carryon` (CRON_SECRET, called every minute by the host,
   ADR-0039) also polls due chat sessions: at most 5 sessions a run, at most 3 pages (200 messages each) per session.
   A session is polled only when `next_poll_at` has passed, which is set from YouTube's `pollingIntervalMillis`
   (at least 5 s); with a one-minute cron this means about one read a minute, so questions reach the inbox up to a
   minute late. "Check chat now" on the inbox does the same poll, still only when due. A 90-second lease on
   `next_poll_at` stops two runs polling one session together. Quota: `liveChatMessages.list` is 5 units, so a
   two-hour class is about 600 units of the default 10,000 a day. A worker can replace the cron later without schema
   changes if a minute's delay proves too slow.
2. **Bounded and stoppable.** Errors back off exponentially (from the interval, at least 30 s, at most 10 minutes);
   8 failures in a row stop the session (`too_many_failures`). A chat YouTube reports as ended ends it. A session stops
   by itself after 12 hours, and when the CarryON workspace is paused. The **stop switch** (owner) stops it for good: a
   stopped session never runs again (database trigger); start a new one.
3. **Tables (migration 0049).** `carryon_chat_sessions` (broadcast, chat id, mode, teacher's lesson context, limits,
   page token, interval, counts, last error); `carryon_chat_messages` (YouTube id, viewer name as shown, text up to
   800 characters, category, reason, handled), unique per session and YouTube id, so a message is stored and drafted
   once; `carryon_reply_drafts`, unique per message. Messages and drafts are deleted after **7 days** by the cron;
   sessions keep counts only. Ignored chatter is stored as an id only (no name, no text). Messages read on a
   session's first poll (the chat's backlog) are recorded as handled and never drafted.
4. **Classification first, fixed rules (`chat-rules.ts`).** English, Hindi and Hinglish word lists after normalising
   (case, Unicode forms, zero-width characters, letters split by dots). Escalated, never sent to AI: fees and money,
   marks and results, attendance, personal or student records (my son, roll number, admission, login), contact
   details (phone, WhatsApp, email, address, links, any run of 8+ digits), abuse, instructions to the assistant
   (prompt injection), and claims that the class has a mistake. Also not drafted: technical problems (shown as an
   alert), topic requests, greetings, thanks, emojis, chatter and unclear or very short messages. Only questions and
   numerical problems go on to the AI.
5. **Drafting.** `runAiText` purpose `live_chat` (budget guard, usage log), at most 160 output tokens. The system
   prompt holds only the **lesson context the teacher typed** when starting the session; the viewer's message is a
   JSON string marked untrusted. The model must answer `NEEDS_TEACHER` if the lesson context does not cover it. Every
   draft passes `checkReply`: at most 200 characters, no markup, and the same sensitive rules; a failure becomes "needs
   you" with the reason `not_in_lesson` or `unsafe_reply`. No retrieval over transcripts (Phase 36) and no ERP data
   (the CarryON boundary makes that impossible).
6. **Limits.** Per session: a draft limit (1-200, default 40, enforced in the database) and at most 10 drafts per poll.
   A budget refusal stops drafting for that poll and is shown (`over_budget`).
7. **Modes.** `ignore` (no drafts; the "needs you" list still works), `draft_only` (drafts to copy by hand; CarryON
   cannot post) and `human_approval` (an owner approves, optionally edits, and CarryON posts with
   `liveChatMessages.insert`, 20 units). There is no auto-reply value in code or in the database check. The only call
   that posts is `approveDraft`, which needs a signed-in owner with `carryon.manage` across all branches, a running
   session in human approval mode and a pending draft; edited text passes `checkReply` too. The database refuses a
   sent draft without a person.
8. **Privacy.** Viewer names are kept as YouTube shows them, for the inbox only, and deleted with the message after 7
   days. CarryON never tries to match them to students (it cannot read student tables).
9. **Inbox** `/admin/carryon/content/[project]/chat/[session]`: needs-you list (escalations in red, with the reason),
   pending drafts with approve and edit or discard, recent decisions, mode switch, check now, stop. It refreshes every
   20 seconds while visible, but not while the teacher is typing.

## Consequences

- A minute's delay is acceptable for a draft-and-approve flow; true real-time replies would need a worker.
- Word lists miss some phrasings and catch some harmless ones. Missing one is acceptable because nothing is posted
  without a person; over-catching only sends the message to the teacher.
- Auto-reply (README §23.6) needs a later decision with validation data; adding it means a new mode value in the
  database check, which will show up in review.
