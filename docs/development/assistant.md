# AI Institute Assistant (Phase 48, ADR-0056)

| Where                              | What                                                                 |
| ---------------------------------- | -------------------------------------------------------------------- |
| `src/modules/assistant/prompt.ts`  | Fixed instructions, the request, language detection                  |
| `src/modules/assistant/choice.ts`  | The strict JSON schema of the model's tool choice (`parseChoice`)    |
| `src/modules/assistant/tools.ts`   | Runs the chosen tool through existing services; builds the answer    |
| `src/modules/assistant/text.ts`    | Hindi and English answer templates                                   |
| `src/modules/assistant/groups.ts`  | Class/section or batch from a name in the question                   |
| `src/modules/assistant/usage.ts`   | Budget, reservation and usage log (`assistant_budgets`, `_usage`)    |
| `src/modules/attendance/daily.ts`  | `attendanceOnDay`: one day's submitted attendance, with access rules |
| `src/app/(admin)/admin/assistant/` | The chat, proposal cards and the owner's budget                      |

## Adding a tool

1. Add its name to `ASSISTANT_TOOL_NAMES` (schema; a migration updates the CHECK) and its strict shape to
   `choiceSchema`.
2. Describe it in `SYSTEM_PROMPT` (a unit test checks every tool is listed).
3. Run it in `runTool` through an existing service with the person's own context; add Hindi and English templates.
4. Test a refusal for someone without the permission.

Rules: never send institute data to the model; never let the model's text reach the answer; actions are proposals that
use the existing confirm forms. Locally, `AI_TEXT_DRIVER=mock` answers with text that is never valid JSON, so every
question gets the “I can answer about …” reply; tests plan the model's replies with `MockTextProvider.answerNext`.
