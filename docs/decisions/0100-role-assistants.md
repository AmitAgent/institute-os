# ADR-0100: Role assistants for teachers and students

- **Status:** Accepted
- **Date:** 2026-12-25
- **Amends:** ADR-0056 (AI Institute Assistant) and ADR-0060 (assistant everywhere), for these two assistants only
- **Builds on:** ADR-0005 (permissions), ADR-0016 (teacher scope), ADR-0055 (student portal), ADR-0091 (own AI key)

## Context

ADR-0056 and ADR-0060 say that institute data never goes to the model: the model picks a tool and the server writes the
answer. That suits the owner's questions about totals. Teachers and students ask open questions (“which of my 5A
children were absent this week, and what should I revise with them?”), which need an answer written from their records
together with general teaching or study knowledge.

**The rule:** the assistant may answer any question whose data the asker could see by opening their own screens, and
nothing else.

## Decision

1. **What is amended.** For the teacher and student assistants, the model may read the results of the tools the server
   ran for this question, and writes the answer from them. The owner's and principal's assistant (`assistant.use`) is
   unchanged: ADR-0056 and ADR-0060 still hold there in full.
2. **Every screen is a tool.** Each entry of the screens registry (`screens.ts`), and each student portal screen
   (`role/student-screens.ts`), has a read tool with the same key. The tool calls the same services as the page, with
   the asker's own `AccessContext`, after checking the screen's permission. A unit test fails when a screen has no tool.
   A screen the person cannot open is not offered to the model, and is refused again on the server if it is named.
   A screen that is only a blank form has a tool that says so. For its own seven screens, the staff tools read AI
   CarryON's read services, in one file only; CarryON's budget and code stay separate (ADR-0036).
3. **Privacy is data scoping, not instructions.** Nothing in the prompt is relied on to keep data private. The model
   can only choose tool names and short text arguments; it never supplies an id, an institute or a person to act as.
   Records are found by name among those the asker can already list. The second call has no tools at all, so text inside
   a record (“ignore your rules…”) cannot fetch anything.
4. **Teachers: own classes and batches only.** Some staff screens list the whole branch (`students.read`). For anyone
   without `homework.review`, the assistant narrows every student-level answer to all the groups they are assigned to now, on any weekday and with or without a
   period in the timetable
   (`canTeachGroup`), the rule ADR-0074 already uses, and to
   families who booked a meeting with them. This is stricter than those screens, on purpose. Totals without
   names, such as the dashboard's, stay as the screen shows them.
5. **Students: own records only.** Every student tool starts from `whoAmI`. No tool takes a student as an argument.
6. **Fields are listed, not copied.** A service may return more than its page shows. Each tool names the fields it
   passes on. A last filter then removes ids, phone numbers, email and postal addresses, by field name and by pattern in
   free text. Phone numbers and addresses pass only for tools marked as a screen that shows them to this person. Email
   addresses and staff-only internal notes never pass.
7. **Two model calls a question.** The first picks up to three tools, or says the question is general or off topic. The
   second answers. An off-topic question gets a fixed refusal and no second call. A reply that is not valid JSON looks
   up nothing. The answer is shown as plain text, marked as written by AI, with links to the screens it came from.
8. **Homework: hints, not answers.** The student's own open homework is given to the answering call, so it can
   recognise a pasted homework question and give hints and steps instead. This is a teaching rule and depends on the
   model; it is not a privacy control.
9. **Who gets one.** Teachers: staff who teach a class or batch today and do not hold `assistant.use`. It follows real
   assignments, so no permission is added and existing roles need no change. Students: a sign-in linked to a student.
   **Parents: none.**
10. **Off by default.** The owner has one switch for teachers and one for students (`assistant.manage`, audited), and a
    limit of questions per person per day (1 to 200, 20 at first). Both assistants share the assistant's monthly budget
    and provider key. The daily count is checked under the same lock as the budget, so two tabs cannot pass it.
11. **What is kept.** Only the usage row: who, when, cost, which assistant and which screen keys. Never the question,
    the records or the answer. The previous question comes back from the browser for follow-ups; it is the asker's own
    text and gives no access.

## Consequences

- Children's names, attendance and marks can now reach the AI provider when a teacher or student asks about them. The
  owner must tell staff, students and families first: `docs/operations/role-assistant-consent.md`.
- The model writes the numbers, so it can misread one. Answers link to the screen, which stays the record.
- The owner's and the role assistants share one budget, so heavy student use can use it up. The daily limit bounds it.
- A new screen needs a registry entry and a tool; tests enforce both.
- The app holds no salaries, so a question about them finds nothing for anybody.

## Alternatives considered

- **Reusing the 58 tools of ADR-0060.** Rejected: they check branch-wide permissions, not a teacher's own classes.
- **Reading the rendered page.** Rejected: pages hold forms, option lists and hidden fields that the person never asked
  about.
- **Passing service results through a filter only.** Rejected as the main control: a new field would leak by default.
- **Letting the model call tools in a loop.** Rejected: cost has no fixed bound, and text in a record could steer it.
- **A new permission for teachers.** Rejected: existing institutes' roles are never changed by a release (ADR-0005), so
  no teacher would have it.
