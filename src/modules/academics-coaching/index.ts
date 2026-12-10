// Public surface of the coaching structure module (Phase 13A). Server pages and actions import from here.
export * from "./batches";
export * from "./courses";
export * from "./errors";
export * from "./format";
export {
  batchSchema,
  courseSchema,
  slotSchema,
  slotsSchema,
  updateBatchSchema,
} from "./validators";
export type { BatchInput, CourseInput, UpdateBatchInput } from "./validators";
export * from "./assignments";
export {
  assignBatchSchema,
  endAssignmentSchema,
  moveAssignmentSchema,
} from "./assignment-validators";
export type {
  AssignBatchInput,
  EndAssignmentInput,
  MoveAssignmentInput,
} from "./assignment-validators";
export { BatchFullError, getBatchSeats } from "./seats";
export type { BatchSeats } from "./seats";
