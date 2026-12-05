/**
 * What the public enquiry action hands back to its form. Plain data only, so the browser code can import this
 * file without pulling in a server module. It never carries an enquiry or an id.
 */
export type EnquiryFormState =
  | { status: "idle" }
  | {
      status: "error";
      message: string;
      fieldErrors: Record<string, string>;
      /** What the person typed, so the form can keep it after a failed send. */
      values: Record<string, string>;
    }
  | { status: "success" };

export const IDLE_ENQUIRY_STATE: EnquiryFormState = { status: "idle" };
