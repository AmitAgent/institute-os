import { messages } from "@/lib/messages";

/**
 * The consent wording shown beside the form and stored with each enquiry. The SERVER builds it at submit time;
 * the browser never sends the text, so nobody can record different wording from what we show. The words are
 * a draft until the institute approves them (see the phase brief's open questions).
 */
export function buildConsentNotice(instituteName: string): string {
  const name = instituteName.trim().slice(0, 200) || "the institute";
  return messages.admissions.consentNotice.replace("{institute}", name);
}
