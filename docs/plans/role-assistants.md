# Phase 91: role assistants for teachers and students — plan

Decision: [ADR-0100](../decisions/0100-role-assistants.md).

## Steps

1. **Database.** Migration 0102: two switches and the daily limit on `assistant_settings`; `audience`, `step` and
   `screen_keys` on `assistant_usage`. Down script.
2. **Usage.** `runAssistantModel` takes the audience, step and daily limit, and checks the limit under the budget lock.
3. **Tools** in `src/modules/assistant/role/`: teaching scope, field picking and cleaning, name matching, one tool for
   each admin screen and each student portal screen.
4. **Asking.** Prompts, strict parsing of the choice, up to three tools, the answer.
5. **Screens.** Panel in the admin layout (teachers) and the student layout; owner's switches and limit on the
   Assistant page.
6. **Tests.** Unit: every screen has a tool, parsing, cleaning. Integration: attack questions, own classes, own
   records, switches, daily limit, budget, tenants.
7. **Docs.** Consent note, developer guide, help article, roadmap, status.

## Not in this phase

A parent assistant, saved conversations, actions or prepared forms, voice, file or photo questions.
