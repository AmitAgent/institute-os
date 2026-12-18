# Sir's personal assistant (Phase 48 ADR-0056, Phase 52 ADR-0060)

| Where                               | What                                                                   |
| ----------------------------------- | ---------------------------------------------------------------------- |
| `src/modules/assistant/prompt.ts`   | Fixed instructions (every tool, screen, topic), the request, language  |
| `src/modules/assistant/choice.ts`   | Strict JSON schema of each tool's arguments; `parseChoice` (≤ 3 calls) |
| `src/modules/assistant/ask.ts`      | `askAssistant`, `pickAssistant`: model call, running calls, AI summary |
| `src/modules/assistant/tools/`      | One file per area; `index.ts` dispatches and maps errors to refusals   |
| `src/modules/assistant/answer.ts`   | Answer and part types, tables (≤ 20 rows), `Refusal`, `PickNeeded`     |
| `src/modules/assistant/resolve.ts`  | Names, phones, admission numbers, Hindi/English matching, pick lists   |
| `src/modules/assistant/screens.ts`  | Screen registry: key, path, names, permission, help topic, filters     |
| `src/modules/assistant/help/*.md`   | Help articles, `<topic>.en.md` and `<topic>.hi.md`, written by people  |
| `src/modules/assistant/memory.ts`   | 30-minute follow-up memory (`assistant_context`)                       |
| `src/modules/assistant/settings.ts` | Owner switches, kept questions, requested questions                    |
| `src/modules/assistant/text.ts`     | Hindi and English answer text (same keys, type-checked)                |
| `src/modules/assistant/usage.ts`    | Budget, reservation and usage log                                      |
| `src/lib/prefill.ts`                | Reading prefilled form values from a page's query, safely              |
| `src/components/assistant/`         | Chat, side panel, quick chips, owner forms                             |
| `src/app/(admin)/admin/assistant/`  | The full page, server actions                                          |

## Adding a tool

1. Add its name to `ASSISTANT_TOOL_NAMES` (a migration updates the usage CHECK) and its strict argument shape to
   `callSchema` in `choice.ts`.
2. Describe it in `SYSTEM_PROMPT` with an example (a unit test checks every tool is listed).
3. Write it in the right `tools/<area>.ts`: check the screen's permission, call an existing service with the asker's
   own context, resolve names with `resolve.ts`, return `part(...)` with English and Hindi text from `text.ts`, a
   `table(...)`, the `source` screen link and numeric `facts` (for the optional AI summary). Add it to `dispatch`.
4. Add a sample to `SAMPLE` in `tests/integration/phase52.test.ts` (the test fails without one) and a test for its
   numbers and refusals.

## Adding a screen (every phase)

- Add the page to `SCREENS` in `screens.ts` with its permission and help topic; a unit test fails for a page without
  a key.
- Add or update its help articles in both languages. A new topic also goes in `HelpTopic` and `HELP_TOPICS`.
- If a form should accept prefilled values from the assistant, read them with `prefillText` / `prefillDate` /
  `prefillAmount` and pass them as the form's default values; the form's validation stays the only check.

Rules: never send institute data to the model (a test inspects every request); never let the model's text reach the
answer except the marked AI summary; actions open the existing confirm forms; tools only read. Locally,
`AI_TEXT_DRIVER=mock` answers with text that is never valid JSON, so every question gets the honest “I can't answer
that yet” reply; tests plan the model's replies with `MockTextProvider.answerNext`.
