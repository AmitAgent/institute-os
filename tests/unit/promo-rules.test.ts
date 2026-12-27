import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import {
  buildPromo,
  CAPTION_MAX,
  duePromoSlot,
  HEADING_MAX,
  inventedClaim,
  numbersIn,
  promoRequest,
  promoTextSchema,
  timeScenes,
  type PromoFacts,
} from "@/modules/ai-carryon/promo-rules";

const TZ = "Asia/Kolkata";
const facts: PromoFacts = {
  institute: {
    name: "Best Friends School",
    tagline: "Since 1998",
    city: "Jaipur",
    phone: "+91 98765 43210",
  },
  programs: [{ name: "Class 9", summary: "Small batches of 25" }],
  openings: [
    {
      id: "o1",
      program: "Class 9",
      branch: "Main",
      batch: null,
      opensOn: null,
      closesOn: "2027-01-05",
      startsOn: "2027-04-01",
    },
  ],
  fees: [{ id: "f1", text: "Class 9 from ₹1,200 a month" }],
  photos: [
    { id: "p1", subject: "campus", description: "Main gate" },
    { id: "p2", subject: "classroom", description: "Science lab" },
  ],
  toppers: [
    {
      id: "t1",
      name: "Asha Verma",
      achievement: "96% in Class 10",
      photoId: "p9",
    },
  ],
};
const answer = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    title: "Admissions open for Class 9",
    description: "Join us by 5 January 2027.",
    hashtags: ["#Admissions", "bad tag", "#Jaipur"],
    scenes: [
      {
        heading: "Class 9 admissions",
        caption: "Last date 5 January 2027",
        photo: 2,
      },
      { heading: "Small batches", caption: "25 students in a batch", photo: 2 },
      { heading: "Fees", caption: "From ₹1,200 a month", photo: null },
    ],
    ...over,
  });

describe("when a promo Short is due", () => {
  const schedule = {
    frequency: "weekly" as const,
    weekday: 1, // Monday
    time: "09:00",
    activeFrom: new Date("2026-12-01T00:00:00Z"),
  };
  const at = (utc: string) => duePromoSlot(new Date(utc), TZ, schedule);
  it("weekly: from the time in the institute's time zone, for 24 hours", () => {
    expect(at("2026-12-28T03:29:00Z")).toBeNull(); // Monday 08:59 in India
    expect(at("2026-12-28T03:30:00Z")).toBe("2026-12-28");
    expect(at("2026-12-29T03:29:00Z")).toBe("2026-12-28"); // the server was down: still made
    expect(at("2026-12-29T03:30:00Z")).toBeNull();
  });
  it("daily: the institute's date, not the server's", () => {
    const daily = { ...schedule, frequency: "daily" as const, time: "00:30" };
    // 00:45 on the 29th in India is still the 28th in UTC.
    expect(duePromoSlot(new Date("2026-12-28T19:15:00Z"), TZ, daily)).toBe(
      "2026-12-29",
    );
  });
  it("never makes up for a time before the settings were saved", () => {
    expect(
      duePromoSlot(new Date("2026-12-28T06:00:00Z"), TZ, {
        ...schedule,
        activeFrom: new Date("2026-12-28T05:00:00Z"),
      }),
    ).toBeNull();
  });
});

describe("what the AI is asked and what is accepted", () => {
  it("never sends a student, a phone number or an id", () => {
    const sent = JSON.stringify(promoRequest(facts, "hinglish"));
    expect(sent).not.toMatch(/Asha|Verma|96%|98765|"o1"|"p1"|t1/);
    expect(sent).toContain("Science lab");
  });
  it("reads Indian numbers in both scripts", () => {
    expect(numbersIn("₹१,२०० और 05 जनवरी, 1,00,000")).toEqual([
      "1200",
      "5",
      "100000",
    ]);
  });
  it("refuses numbers, promises, links and emoji that are not in the facts", () => {
    expect(
      inventedClaim("Class 9 from ₹1,200, by 5 January 2027", facts),
    ).toBeNull();
    expect(inventedClaim("Fees ₹999 only", facts)).toBe("number");
    expect(inventedClaim("100% result guaranteed", facts)).toBe("claim");
    expect(inventedClaim("शहर का सर्वश्रेष्ठ स्कूल", facts)).toBe("claim");
    expect(inventedClaim("No. 1 school", facts)).toBe("claim");
    expect(inventedClaim("Visit www.example.com", facts)).toBe("contact");
    expect(inventedClaim("Join us 🎉", facts)).toBe("contact");
    // The institute's own name may hold such a word.
    expect(inventedClaim("Best Friends School", facts)).toBeNull();
    expect(inventedClaim("The best school", facts)).toBe("claim");
  });
  it("builds the storyboard: photos once each, topper and closing card by the server", () => {
    const draft = buildPromo(
      `\`\`\`json\n${answer()}\n\`\`\``,
      facts,
      "en",
      facts.toppers[0]!,
      null,
    )!;
    expect(draft.scenes.map((s) => [s.kind, s.photoId])).toEqual([
      ["photo", "p2"],
      ["photo", "p1"],
      ["photo", null],
      ["topper", "p9"],
      ["closing", null],
    ]);
    expect(draft.scenes[3]).toMatchObject({
      heading: "Asha Verma",
      caption: "96% in Class 10",
    });
    expect(draft.scenes[4]!.heading).toBe("Best Friends School");
    expect(draft.scenes[4]!.caption).toContain("+91 98765 43210");
    expect(draft.hashtags).toEqual(["#Admissions", "#Jaipur"]);
    expect(draft.sources).toEqual({
      photos: ["p2", "p1", "p9"],
      toppers: ["t1"],
      openings: ["o1"],
      fees: ["f1"],
    });
    const total = draft.scenes.reduce((n, s) => n + s.durationMs, 0);
    expect(total).toBeGreaterThanOrEqual(15_000);
    expect(total).toBeLessThanOrEqual(30_000);
  });
  it("gives nothing for an unusable answer", () => {
    const build = (text: string) => buildPromo(text, facts, "en", null, null);
    expect(build("Sorry, I cannot")).toBeNull();
    expect(build(answer({ title: "" }))).toBeNull();
    expect(build(answer({ title: "Only ₹10" }))).toBeNull();
    expect(build(answer({ description: "x <b>" }))).toBeNull();
    expect(build(answer({ scenes: [] }))).toBeNull();
    expect(
      build(
        answer({
          scenes: Array(3).fill({ heading: "x".repeat(60), caption: "y" }),
        }),
      ),
    ).toBeNull();
  });
});

describe("the owner's words and the timing", () => {
  it("one line each, within the lengths, no tags", () => {
    const scenes = [
      { heading: " A \n b ", caption: "c" },
      { heading: "d", caption: "e" },
    ];
    expect(
      promoTextSchema.parse({ title: "T", description: "D", scenes }).scenes[0]!
        .heading,
    ).toBe("A b");
    expect(
      promoTextSchema.safeParse({ title: "<b>", description: "D", scenes })
        .success,
    ).toBe(false);
  });
  it("always 15 to 30 seconds, in whole frames", () => {
    for (const n of [2, 3, 5, 6, 8])
      for (const [h, c] of [
        [1, 1],
        [20, 60],
        [HEADING_MAX, CAPTION_MAX],
      ] as const) {
        const scenes = timeScenes(
          Array.from({ length: n }, () => ({
            heading: "h".repeat(h),
            caption: "c".repeat(c),
          })),
        );
        const total = scenes.reduce((t, s) => t + s.durationMs, 0);
        expect(total).toBeGreaterThanOrEqual(15_000);
        expect(total).toBeLessThanOrEqual(30_000);
        expect(scenes.every((s) => s.durationMs % 100 === 0)).toBe(true);
      }
  });
});
