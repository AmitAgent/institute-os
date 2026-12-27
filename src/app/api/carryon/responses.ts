import type { CarryonError } from "@/modules/ai-carryon";
import { messages } from "@/lib/messages";

/** A redirect to a short-lived link. The link may be relative (the development storage), so no `Response.redirect`. */
export const redirectTo = (location: string) =>
  new Response(null, {
    status: 303,
    headers: { Location: location, "Cache-Control": "no-store" },
  });

/** A refusal in words: the person followed a plain link, so they read this in the browser. */
export const refusal = (error: CarryonError) =>
  new Response(messages.carryon.errors[error.reason], {
    status: error.reason.endsWith("_not_found") ? 404 : 409,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
