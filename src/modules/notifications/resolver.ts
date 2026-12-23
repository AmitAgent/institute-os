import type {
  NotificationChannel,
  NotificationEvent,
  OptOutChannel,
} from "@/lib/db/schema/notifications";
import type { GuardianAccessArea } from "@/lib/db/schema/students";
import type { NotificationPreferences } from "@/modules/communications/preferences";
import { quietUntil } from "./quiet-hours";

/**
 * The precedence resolver (Phase 26A, ADR-0033): the ONLY place that decides whether one guardian gets one event on one
 * channel now, later, or not at all. Pure: callers load the facts, this decides.
 *
 * Order, first match wins:
 *  1. An opt-out (this channel or all) always wins.
 *  2. Fee reminders need the owner's approval of the wording.
 *  3. The institute's switch for this event on this channel.
 *  4. The guardian link: verified, active, the institute recorded consent, and the area the event belongs to.
 *  5. The guardian's own choices: the channel, then the kind of message.
 *  6. Quiet hours: the institute's AND the guardian's both apply. The institute's are a floor nobody overrides; a
 *     guardian can only add quiet time. Inside either, the message is deferred until both are over, never dropped.
 */

/** The parent-portal area each event belongs to: a link without it gets no such message. */
export const EVENT_AREA: Record<NotificationEvent, GuardianAccessArea> = {
  receipt: "fees",
  reminder: "fees",
  notice: "notices",
  absence: "attendance",
  absence_corrected: "attendance",
  result: "results",
  result_corrected: "results",
  class_cover: "notices",
  // Phase 64: what was taught this week belongs with homework and learning.
  learning_note: "homework",
  // Phase 73: a teacher-confirmed update about the child's learning.
  parent_update: "homework",
};

/**
 * The institute's switches when it has saved nothing. Receipts and notices are on for WhatsApp (a guardian still has
 * to opt in). Email starts off until the institute has a provider and turns it on. Absence messages and fee reminders
 * are off until the institute chooses (README §9.2: never assume).
 */
export const EVENT_CHANNEL_DEFAULTS: Record<
  NotificationEvent,
  Record<NotificationChannel, boolean>
> = {
  receipt: { whatsapp: true, email: false },
  notice: { whatsapp: true, email: false },
  absence: { whatsapp: false, email: false },
  absence_corrected: { whatsapp: false, email: false },
  reminder: { whatsapp: false, email: false },
  // Phase 40: a result message is only ever sent after a member distributes it (or turns automatic sending on).
  result: { whatsapp: true, email: false },
  result_corrected: { whatsapp: true, email: false },
  // Phase 50: off until the institute chooses, and only ever sent when a member presses the button.
  class_cover: { whatsapp: false, email: false },
  // Phase 64: the owner's switch (education.parent_notes, off by default) decides; then WhatsApp like notices.
  learning_note: { whatsapp: true, email: false },
  // Phase 73: the owner's switch (education.parent_updates) and each type's setting decide; then WhatsApp.
  parent_update: { whatsapp: true, email: false },
};

export type SkipReason =
  | "opted_out"
  | "reminders_not_approved"
  | "institute_off"
  | "unverified"
  | "revoked"
  | "no_consent"
  | "no_fee_access"
  | "no_notice_access"
  | "no_attendance_access"
  | "no_results_access"
  | "no_homework_access"
  | "whatsapp_off"
  | "email_off"
  | "fees_off"
  | "notices_off"
  | "attendance_off";

export type Decision =
  | { kind: "send" }
  | { kind: "skip"; reason: SkipReason }
  | { kind: "defer"; until: Date };

export type ResolverFacts = {
  event: NotificationEvent;
  channel: NotificationChannel;
  at: Date;
  timeZone: string;
  institute: {
    channelEnabled: boolean;
    remindersApproved: boolean;
    quietHoursStart: string;
    quietHoursEnd: string;
  };
  link: {
    verified: boolean;
    active: boolean;
    consent: boolean;
    areas: readonly string[];
  };
  guardian: NotificationPreferences & { saved: boolean };
  optOuts: readonly OptOutChannel[];
};

const AREA_REASON: Record<GuardianAccessArea, SkipReason> = {
  fees: "no_fee_access",
  notices: "no_notice_access",
  attendance: "no_attendance_access",
  results: "no_results_access",
  // Phase 64: the weekly learning note.
  homework: "no_homework_access",
};

export function resolveDelivery(f: ResolverFacts): Decision {
  const skip = (reason: SkipReason): Decision => ({ kind: "skip", reason });
  if (f.optOuts.includes("all") || f.optOuts.includes(f.channel))
    return skip("opted_out");
  if (f.event === "reminder" && !f.institute.remindersApproved)
    return skip("reminders_not_approved");
  if (!f.institute.channelEnabled) return skip("institute_off");

  if (!f.link.verified) return skip("unverified");
  if (!f.link.active) return skip("revoked");
  if (!f.link.consent) return skip("no_consent");
  const area = EVENT_AREA[f.event];
  if (!f.link.areas.includes(area)) return skip(AREA_REASON[area]);

  const g = f.guardian;
  if (f.channel === "whatsapp" && !g.whatsappOptIn) return skip("whatsapp_off");
  if (f.channel === "email" && !g.emailOptIn) return skip("email_off");
  if (area === "fees" && !g.feesEnabled) return skip("fees_off");
  if (area === "notices" && !g.noticesEnabled) return skip("notices_off");
  if (area === "attendance" && !g.attendanceEnabled)
    return skip("attendance_off");

  // Step past each window in turn: leaving one may land inside the other. Three hops cover two windows.
  let t = f.at;
  for (let hop = 0; hop < 3; hop += 1) {
    const next =
      quietUntil(
        t,
        f.timeZone,
        f.institute.quietHoursStart,
        f.institute.quietHoursEnd,
      ) ?? quietUntil(t, f.timeZone, g.quietHoursStart, g.quietHoursEnd);
    if (!next) break;
    t = next;
  }
  if (t.getTime() !== f.at.getTime()) return { kind: "defer", until: t };
  return { kind: "send" };
}
