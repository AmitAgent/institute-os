import { messages } from "@/lib/messages";

export type SalaryProblem = keyof typeof messages.salary.errors;

/** A salary rule that was not met. The message never holds an amount. */
export class SalaryError extends Error {
  constructor(readonly reason: SalaryProblem) {
    super(messages.salary.errors[reason]);
    this.name = "SalaryError";
  }
}
