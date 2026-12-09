import { z } from "zod";
import { idSchema } from "./validators";

const optionalReason = z
  .string()
  .trim()
  .max(500)
  .optional()
  .transform((value) => (value ? value : undefined));
const requiredReason = z.string().trim().min(1).max(500);

export const assignBatchSchema = z.object({
  enrollmentId: idSchema,
  batchId: idSchema,
  reason: optionalReason,
});

export const moveAssignmentSchema = z.object({
  enrollmentId: idSchema,
  fromBatchId: idSchema,
  toBatchId: idSchema,
  reason: optionalReason,
});

export const endAssignmentSchema = z.object({
  enrollmentId: idSchema,
  batchId: idSchema,
  reason: requiredReason,
});

export type AssignBatchInput = z.input<typeof assignBatchSchema>;
export type MoveAssignmentInput = z.input<typeof moveAssignmentSchema>;
export type EndAssignmentInput = z.input<typeof endAssignmentSchema>;
