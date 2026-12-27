// Public surface of the teacher and student assistants (Phase 91, ADR-0100).
export {
  askRoleAssistant,
  hasRoleAssistant,
  RoleQuestionError,
  type RoleAnswer,
} from "./ask";
export { assistantReadiness, type AssistantReadiness } from "../ready";
