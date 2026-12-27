# ADR-0060: Sir's personal assistant — ask, open, explain, prepare, from every page

- **Status:** Accepted
- **Date:** 2026-12-18
- **Builds on:** ADR-0056 (AI Institute Assistant), ADR-0036 (AI provider and budget), ADR-0005 (permissions)

> **Amended by [ADR-0100](0100-role-assistants.md) (2026-12-25)** for the teacher and student assistants only: there the
> model reads the asker's own scoped results. This decision still holds in full for the owner's assistant.

## Context

Phase 48 answered seven kinds of question on one page. Sir wants to run the institute by asking, from any screen, in
Hindi, English or Hinglish: “इस महीने की फीस रिपोर्ट दो”, “कल सुबह 10 बजे Physics की live class schedule करनी है”,
“ये page कैसे काम करता है?”, “अभी कौन सी setting करनी चाहिए?”. That needs many more tools, follow-up questions,
names said the way people say them, and a way to “do” things — without giving up ADR-0056's safety design.

## Decision

1. **ADR-0056 stays.** The model only picks fixed tools as strict JSON; the server answers with the asker's own
   access; the model never sees institute data; nothing is saved without the person confirming on the normal form.
2. **Up to three tools a question, one model call.** The model may return `{"calls":[…]}` with one to three tool
   choices (`MAX_CALLS`). The server runs them in order and shows one combined answer, a part per tool. The usage
   log's tool list allows three names (CHECK). The budget is reserved once for the question; the optional AI summary
   (below) is a second, separately budgeted call.
3. **58 tools** (`ASSISTANT_TOOL_NAMES`, `callSchema`): the nine of Phase 48; `openScreen`, `explainFeature`,
   `suggestSettings`, `whatCanYouDo`, `runReport`, `prepareAction`; and 43 data tools for students and families,
   admissions, fees and money, attendance, exams, staff, timetable, parents and messages, and the owner's day and
   month. Each calls an existing service (or a read-only query scoped to the tenant and the asker's branches) and
   checks the same permission as the screen it mirrors. Every tool has a fixed argument shape; free text is bounded,
   single-line and has no markup.
4. **Screens are a registry** (`src/modules/assistant/screens.ts`): key, path, English and Hindi name, permission,
   help topic, which record a `[param]` holds, and the filters its link accepts. A unit test fails when an admin page
   has no key. The panel sends the page's path; the server turns it into a key, and only the **key** goes to the
   model. A record on screen (a student, enrollment, fee account, batch, exam…) becomes “current” on the server.
5. **Opening screens.** `openScreen` takes a key (never a URL) and filters; the server checks the screen's
   permission and builds the link. A “Go” button opens it; the owner's _open directly_ switch opens it at once.
6. **Help is written by people.** `explainFeature` returns an article from `src/modules/assistant/help/<topic>.<hi|en>.md`
   (title, sections, steps, `[[screen-key]]` links). The model only picks a topic. A unit test checks both languages
   exist and every link names a real screen. **Every new phase adds or updates its help articles.**
7. **Suggestions come from real setup.** `suggestSettings` checks the budget, message templates against switched-on
   events, message settings, absence messages, reminders, registers after 11:00, marks and results waiting, YouTube,
   live classes this week; backups are not tracked by the app and are listed as “check yourself”.
8. **Reports.** `runReport` gives a short answer (totals, top 10) and the existing report screen with its filters,
   plus the existing CSV export where there is one. No new report logic.
9. **Prepared actions write nothing.** `prepareAction` opens the existing form with fields filled in through query
   parameters (`src/lib/prefill.ts`: trimmed, length-capped, shape-checked; the form's own validation still runs).
   Missing details are listed, never guessed; past dates are refused. Money, results and messages to parents never
   open directly, even with the switch on. Nothing is deleted from the assistant. A task and an absence alert keep the
   Phase 48 inline confirm cards.
10. **Names.** Students by name, admission number or a guardian's phone; guardians by name or phone; staff, classes,
    batches and exams by name. Devanagari is romanised and compared by a phonetic key, so “राहुल” finds “Rahul”.
    Several matches give a pick list (≤ 8) of random tokens kept on the server; tapping one re-runs the same calls for
    that record with no new model call.
11. **Follow-up memory** (`assistant_context`): per member and conversation id (a UUID the browser makes per panel),
    the last student, guardian, staff member, group, exam and period, plus pending pick tokens, for **30 minutes**,
    on the server only. The model learns only which slots are filled and may send `"previous"`; with nothing stored
    the assistant asks again. Rows expire, are capped at 16 KB and never cross members or institutes.
12. **Contacts.** Phone numbers appear (with tap-to-call) only for holders of the new `assistant.contacts` permission,
    owner only by default; others see “hidden”.
13. **Owner switches** (`assistant_settings`, all off by default, audited): open directly; AI summary; keep each
    person's last 20 questions (text only; turning it off deletes them; a trigger caps 20); show “request this
    question” for unanswered questions (`assistant_question_requests`, text only, owner can clear).
14. **AI summary, numbers only.** When on, the server sends fixed-name counts and totals (`tool.key: number`, money in
    rupees) and nothing else; the text is shown below the server's answer, marked “AI summary”, never replacing it.
15. **Everywhere.** The admin layout renders an “Ask Assistant” header button and a floating phone button for
    `assistant.use` holders, opening a side panel (full screen on phones) that stays mounted across pages. Quick
    chips change with the screen; tables scroll sideways; voice uses the browser's own speech recognition, so audio
    never reaches the institute or the model.
16. **Hidden without working AI (Phase 99, 2026-12-27).** While the server's AI driver is off or the mock, the institute
    has no AI account that is switched on, or no monthly budget above 0 is set, the "Ask Assistant" button and menu item
    are hidden for everyone, the teacher and student assistants (ADR-0100) too. They appear by themselves once AI is
    connected and on. The owner reaches the settings from Features and sees a "Connect AI" note there. This only hides
    the assistant: permissions are unchanged. A used-up budget does not hide it; the assistant says so itself.

## Consequences

- One question costs one model call regardless of how many tools it uses (two with AI summary on).
- Adding a screen means adding a registry entry and, if new, a help topic in both languages; tests enforce both.
- Prefill parameters are visible in the address bar; they hold only what Sir said (a title, a date, an amount), never
  data the server looked up beyond record ids already in the app's own URLs.
- `src/modules/assistant` gains three writers: usage (budget), memory and settings; tools stay read-only (unit test).

## Alternatives considered

- **Letting the model write the answer from data.** Rejected again (ADR-0056): data would leave the institute and
  numbers could be invented.
- **Client-side memory.** Rejected: the browser could forge “previous” ids; the server would have to re-check anyway.
- **Model-written help.** Rejected: it would describe features that do not exist.
