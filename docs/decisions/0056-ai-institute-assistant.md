# ADR-0056: AI Institute Assistant

- **Status:** Accepted
- **Date:** 2026-12-17
- **Builds on:** ADR-0036 (AI provider and budget), ADR-0054 (Command Centre and reports)

> **Amended by [ADR-0100](0100-role-assistants.md) (2026-12-25)** for the teacher and student assistants only: there the
> model reads the asker's own scoped results. This decision still holds in full for the owner's assistant.

## Context

The owner and principal want to ask, in Hindi or English, “आज कितने बच्चे absent हैं?”, “किसकी फीस बाकी है?”,
“इस महीने कितनी फीस आई?” and get a number they can trust, with the screen it comes from. A language model is good at
understanding the question and bad at being trusted with data: it can be talked into things (prompt injection), it can
make numbers up, and anything sent to it leaves the institute.

## Decision

1. **The model only chooses.** It gets fixed instructions, today's date and the question (at most 500 characters,
   inside a data block it cannot close). It must answer with ONE strict JSON object naming one of nine fixed tools and
   bounded arguments. Unknown tools, extra keys, prose, several objects, ids, SQL, or values that fail validation all
   become “I can answer about …”. No SQL is ever written by the model and no institute data is ever sent to it.
2. **The server answers.** The chosen tool runs with the asking member's OWN access context through existing services:
   - `attendanceSummary` and `absentStudents`: a new `attendanceOnDay` service. For the whole institute it needs
     `attendance.review` (in the person's branches); for one class or batch, `attendance.review` in its branch, or a
     teacher who teaches it that day. Otherwise the answer is refused, never an empty list.
   - `pendingFees`: `overdueAccounts`. `collections`: `dailyCollections`. Both need `fees.read`.
   - `examResults`: `getExamAnalysis` for the newest published examination (or the one named).
   - `pendingApprovals`: `listApprovals` and `listLeave` for deciders.
   - `overdueTasks`: `listTasks`.
     Group names (“5A”, “Class 5 A”, “कक्षा 5 A”) are matched to a class and section or a batch in the person's branches.
     Answers are written from fixed Hindi or English templates (Hindi when the question uses Devanagari), always with
     the numbers and a link to the screen they come from.
3. **Actions are proposals.** `proposeAbsenceAlert` and `proposeTask` return a card. The card is the same form as the
   register's “send to parents” button or the new-task form, which asks before sending and runs the existing service,
   which checks permission, branch and state again. The assistant itself writes nothing but its usage row.
4. **Budget and usage, apart from CarryON.** `assistant_budgets` (one monthly limit per institute; no row means off)
   and `assistant_usage` (provider, model, status, tokens, cost, tool names; no question, no answer). Same locking and
   reservation as ADR-0036: the worst case of each call must fit under the limit or the call is recorded as blocked
   and nothing is sent. Usage is never deleted (trigger). The owner sets the limit on the assistant page (audited).
5. **Permissions.** `assistant.use` (owner and principal by default; an institute may give it to others, whose answers
   stay inside their own access) and `assistant.manage` (owner).

## Consequences

- The model cannot leak data it never sees, and an injected instruction can at most choose another read tool the person
  could already open.
- Answers are only as wide as the tools. New questions need a new tool, deliberately.
- Hinglish in Latin letters is answered in English.
