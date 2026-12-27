// Public surface of Sir's personal assistant (Phase 48 ADR-0056, Phase 52 ADR-0060). Kept apart from AI CarryON.
export {
  askAssistant,
  pickAssistant,
  AssistantQuestionError,
  type AskOptions,
} from "./ask";
export {
  parseChoice,
  callSchema,
  MAX_CALLS,
  type Choice,
  type ToolCall,
} from "./choice";
export {
  languageOf,
  QUESTION_MAX,
  SYSTEM_PROMPT,
  assistantRequest,
} from "./prompt";
export { normaliseGroupName } from "./groups";
export { matchScreen, SCREENS, screenByKey, type Screen } from "./screens";
export { validConversation } from "./memory";
export type {
  AssistantAnswer,
  AssistantLink,
  AssistantPart,
  AssistantProposal,
  Cell,
} from "./answer";
export {
  AssistantError,
  getAssistantUsage,
  setAssistantBudget,
  type AssistantUsageSummary,
} from "./usage";
export {
  clearMyRecentQuestions,
  clearQuestionRequests,
  listMyRecentQuestions,
  listQuestionRequests,
  loadAssistantSettings,
  loadRoleSettings,
  QuestionRequestsOffError,
  requestQuestion,
  setAssistantSettings,
  setRoleSettings,
  type AssistantSettingsView,
  type RoleSettingsView,
} from "./settings";
export {
  askRoleAssistant,
  hasRoleAssistant,
  RoleQuestionError,
  type RoleAnswer,
} from "./role";
export { assistantReadiness, type AssistantReadiness } from "./ready";
