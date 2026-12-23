import { describe, expect, it } from "vitest";
import { DEFAULT_NOTIFICATION_PREFERENCES } from "@/modules/communications/preferences";
import {
  EVENT_CHANNEL_DEFAULTS,
  resolveDelivery,
  type ResolverFacts,
} from "@/modules/notifications/resolver";

const NOON_IST = new Date("2026-12-10T06:30:00Z");
const LATE_IST = new Date("2026-12-10T17:00:00Z"); // 22:30 in India
const EARLY_IST = new Date("2026-12-10T00:30:00Z"); // 06:00 in India

const base = (over: Partial<ResolverFacts> = {}): ResolverFacts => ({
  event: "receipt",
  channel: "whatsapp",
  at: NOON_IST,
  timeZone: "Asia/Kolkata",
  institute: {
    channelEnabled: true,
    remindersApproved: false,
    quietHoursStart: "21:00",
    quietHoursEnd: "07:00",
  },
  link: {
    verified: true,
    active: true,
    consent: true,
    areas: ["fees", "notices", "attendance"],
  },
  guardian: {
    ...DEFAULT_NOTIFICATION_PREFERENCES,
    whatsappOptIn: true,
    emailOptIn: true,
    saved: true,
  },
  optOuts: [],
  ...over,
});
const reason = (f: ResolverFacts) => {
  const d = resolveDelivery(f);
  return d.kind === "skip" ? d.reason : d.kind;
};

describe("precedence resolver (26A)", () => {
  it("sends when everything allows it", () => {
    expect(resolveDelivery(base())).toEqual({ kind: "send" });
  });

  it("an opt-out wins over everything, on its channel or on all", () => {
    expect(reason(base({ optOuts: ["all"] }))).toBe("opted_out");
    expect(reason(base({ optOuts: ["whatsapp"] }))).toBe("opted_out");
    expect(reason(base({ optOuts: ["email"] }))).toBe("send");
    expect(reason(base({ channel: "email", optOuts: ["email"] }))).toBe(
      "opted_out",
    );
    // Even when every other fact would also refuse, or the event is approved.
    for (const channel of ["whatsapp", "email"] as const)
      for (const event of ["receipt", "notice", "absence", "reminder"] as const)
        expect(
          reason(
            base({
              event,
              channel,
              optOuts: ["all"],
              institute: { ...base().institute, remindersApproved: true },
            }),
          ),
        ).toBe("opted_out");
  });

  it("reminders need approval, then the institute switch", () => {
    expect(reason(base({ event: "reminder" }))).toBe("reminders_not_approved");
    const approved = { ...base().institute, remindersApproved: true };
    expect(reason(base({ event: "reminder", institute: approved }))).toBe(
      "send",
    );
    expect(
      reason(
        base({
          event: "reminder",
          institute: { ...approved, channelEnabled: false },
        }),
      ),
    ).toBe("institute_off");
  });

  it("a guardian cannot turn on what the institute turned off", () => {
    expect(
      reason(
        base({ institute: { ...base().institute, channelEnabled: false } }),
      ),
    ).toBe("institute_off");
  });

  it("checks the link, then the area each event belongs to", () => {
    const link = base().link;
    expect(reason(base({ link: { ...link, verified: false } }))).toBe(
      "unverified",
    );
    expect(reason(base({ link: { ...link, active: false } }))).toBe("revoked");
    expect(reason(base({ link: { ...link, consent: false } }))).toBe(
      "no_consent",
    );
    const none = { ...link, areas: [] };
    expect(reason(base({ link: none }))).toBe("no_fee_access");
    expect(reason(base({ event: "notice", link: none }))).toBe(
      "no_notice_access",
    );
    expect(reason(base({ event: "absence", link: none }))).toBe(
      "no_attendance_access",
    );
  });

  it("then the guardian's channel and kind of message", () => {
    const g = base().guardian;
    expect(reason(base({ guardian: { ...g, whatsappOptIn: false } }))).toBe(
      "whatsapp_off",
    );
    expect(
      reason(base({ channel: "email", guardian: { ...g, emailOptIn: false } })),
    ).toBe("email_off");
    expect(reason(base({ guardian: { ...g, feesEnabled: false } }))).toBe(
      "fees_off",
    );
    expect(
      reason(
        base({ event: "notice", guardian: { ...g, noticesEnabled: false } }),
      ),
    ).toBe("notices_off");
    expect(
      reason(
        base({
          event: "absence",
          guardian: { ...g, attendanceEnabled: false },
        }),
      ),
    ).toBe("attendance_off");
    // Defaults never assume consent to a channel.
    expect(
      reason(
        base({
          guardian: { ...DEFAULT_NOTIFICATION_PREFERENCES, saved: false },
        }),
      ),
    ).toBe("whatsapp_off");
  });

  it("quiet hours defer until both the institute's and the guardian's are over, never drop", () => {
    // Both 21:00-07:00: 22:30 waits until 07:00.
    expect(resolveDelivery(base({ at: LATE_IST }))).toEqual({
      kind: "defer",
      until: new Date("2026-12-11T01:30:00Z"),
    });
    const institute = {
      ...base().institute,
      quietHoursStart: "22:00",
      quietHoursEnd: "06:30",
    };
    const g = base().guardian;
    // A guardian cannot shorten the institute's quiet hours: 23:00-06:00 still waits for 06:30.
    expect(
      resolveDelivery(
        base({
          at: LATE_IST,
          institute,
          guardian: { ...g, quietHoursStart: "23:00", quietHoursEnd: "06:00" },
        }),
      ),
    ).toEqual({ kind: "defer", until: new Date("2026-12-11T01:00:00Z") });
    // A guardian can add quiet time: 21:00-08:00 waits past the institute's 06:30 until 08:00.
    const longer = { ...g, quietHoursStart: "21:00", quietHoursEnd: "08:00" };
    expect(
      resolveDelivery(base({ at: LATE_IST, institute, guardian: longer })),
    ).toEqual({ kind: "defer", until: new Date("2026-12-11T02:30:00Z") });
    // 06:00: inside both; the later end wins, the same morning.
    expect(
      resolveDelivery(base({ at: EARLY_IST, institute, guardian: longer })),
    ).toEqual({ kind: "defer", until: new Date("2026-12-10T02:30:00Z") });
    // Outside both: send.
    expect(resolveDelivery(base({ institute, guardian: longer }))).toEqual({
      kind: "send",
    });
  });

  it("absence and reminders are off by default; receipts, notices and results on for WhatsApp only", () => {
    expect(EVENT_CHANNEL_DEFAULTS).toEqual({
      receipt: { whatsapp: true, email: false },
      notice: { whatsapp: true, email: false },
      absence: { whatsapp: false, email: false },
      absence_corrected: { whatsapp: false, email: false },
      reminder: { whatsapp: false, email: false },
      result: { whatsapp: true, email: false },
      result_corrected: { whatsapp: true, email: false },
      class_cover: { whatsapp: false, email: false },
      // Phase 64: the owner's education.parent_notes switch (off by default) is the real gate.
      learning_note: { whatsapp: true, email: false },
      parent_update: { whatsapp: true, email: false },
    });
  });

  it("the weekly learning note needs the link to share homework and learning (Phase 64)", () => {
    expect(
      resolveDelivery(
        base({
          event: "learning_note",
          link: { ...base().link, areas: ["fees"] },
        }),
      ),
    ).toEqual({ kind: "skip", reason: "no_homework_access" });
  });

  it("result messages need the link to share results (Phase 40)", () => {
    expect(
      resolveDelivery(
        base({ event: "result", link: { ...base().link, areas: ["fees"] } }),
      ),
    ).toEqual({ kind: "skip", reason: "no_results_access" });
    expect(
      resolveDelivery(
        base({ event: "result", link: { ...base().link, areas: ["results"] } }),
      ),
    ).toEqual({ kind: "send" });
  });

  it("is the only place that decides: handlers never read preferences or quiet hours themselves", async () => {
    const { readFileSync } = await import("node:fs");
    for (const file of [
      "src/modules/notifications/receipt-job.ts",
      "src/modules/notifications/consent.ts",
    ]) {
      const source = readFileSync(file, "utf8");
      expect(source, file).not.toMatch(/quietUntil|inQuietHours/);
      expect(source, file).not.toMatch(
        /\.whatsappOptIn|\.feesEnabled|mayReceiveMessages\s*[!=]/,
      );
    }
  });
});
