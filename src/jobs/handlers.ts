import "server-only";
import { getEmail } from "@/integrations/email";
import { getWhatsApp } from "@/integrations/whatsapp";
import { receiptHandler } from "@/modules/notifications/receipt-job";
import { reminderHandler } from "@/modules/notifications/reminders";
import type { JobHandlers } from "./runner";

/**
 * Which handler runs each `event.channel` (Phases 25 and 26). A job with no handler here gives up as
 * `no_handler` rather than looping.
 */
export function jobHandlers(): JobHandlers {
  const providers = { whatsapp: getWhatsApp(), email: getEmail() };
  return {
    "receipt.whatsapp": receiptHandler(providers),
    "receipt.email": receiptHandler(providers),
    "reminder.whatsapp": reminderHandler(providers),
    "reminder.email": reminderHandler(providers),
  };
}
