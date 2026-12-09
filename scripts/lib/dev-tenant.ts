/**
 * Development tenant seed data: the pilot institute (README §3.1).
 * Only the institute's public identity is stored. No contact details, addresses or any personal
 * data are seeded: those are unconfirmed (README §3.3) and are entered through the app later.
 * The primary domain stays NULL until the real domain is purchased and attached.
 */
export const DEV_TENANT = {
  tenant: {
    slug: "amit-coaching-hansi",
    name: "Amit Coaching Institute Hansi",
    status: "active",
    primaryDomain: null,
  },
  settings: {
    defaultLanguage: "en",
    timezone: "Asia/Kolkata",
    currencyCode: "INR",
    countryCode: "IN",
  },
  branding: {
    brandName: "आशीर्वाद बैच",
    shortName: "Amit Coaching",
    tagline: "School · Coaching · Competitive Prep",
    logoPath: "/tenants/amit-coaching-hansi/logo.png",
    primaryColor: "#0f2347",
    accentColor: "#e8a917",
  },
} as const;

/**
 * The pilot's branch and program arrangement (README §3.2): one branch offers School, the other Coaching.
 * This is SEED DATA ONLY. The application never reads this file; at runtime the arrangement is whatever is in
 * the database, and an owner can change it on the Branches and Programs screens. Names are placeholders until
 * Phase 00 confirms the real ones with the institute, and no address or phone number is seeded (README §3.3).
 */
export const DEV_ORGANISATION = {
  programs: [
    { code: "school", name: "School", academicModel: "school" },
    { code: "coaching", name: "Coaching", academicModel: "coaching" },
  ],
  branches: [
    { code: "branch-a", name: "Branch A", offers: ["school"] },
    { code: "branch-b", name: "Branch B", offers: ["coaching"] },
  ],
} as const;

/**
 * The pilot's school academic structure (README §3.2, §8.1), seeded ONCE per school-style program at a branch. Like
 * DEV_ORGANISATION this is SEED DATA ONLY: at runtime the structure is whatever is in the database, and an owner can
 * rename, add and archive any of it. These are the safe defaults from docs/phases/SPLIT-PLAN.md (Classes 1 to 10,
 * sections A to C, year starting in April, five common subjects) until Phase 00 confirms the real list with the
 * institute. Nothing here is personal data.
 */
export const DEV_ACADEMICS = {
  /** The first academic year starts in this month of this year (2026-27 for April 2026). */
  firstYearStart: { year: 2026, month: 4 },
  classes: Array.from({ length: 10 }, (_, index) => ({
    name: `Class ${index + 1}`,
    sortOrder: index + 1,
  })),
  sections: ["A", "B", "C"],
  subjects: ["English", "Hindi", "Mathematics", "Science", "Social Science"],
};

/**
 * DUMMY coaching structure for local development only (Phase 13A). These course names, subjects, batch names,
 * seat counts and timings are made-up examples so the screens have something to show; they are NOT the institute's
 * real offering. Replace them through the Coaching screens once the institute confirms its courses (README §3.3).
 * Seeded ONCE per coaching-style program at a branch; after that it is ordinary data an owner may edit or archive.
 * Timings use the same one-line text the screens accept ("Mon, Wed 07:00-08:30 Room A").
 */
export const DEV_COACHING = {
  subjects: ["Physics", "Chemistry", "Mathematics", "Biology"],
  courses: [
    {
      name: "JEE Foundation (demo)",
      subjects: ["Physics", "Chemistry", "Mathematics"],
      batches: [
        {
          name: "Morning (demo)",
          capacity: 30,
          slots: [
            { weekday: 1, startsAt: "07:00", endsAt: "08:30", room: "Room 1" },
            { weekday: 3, startsAt: "07:00", endsAt: "08:30", room: "Room 1" },
            { weekday: 5, startsAt: "07:00", endsAt: "08:30", room: "Room 1" },
          ],
        },
        {
          name: "Evening (demo)",
          capacity: 25,
          slots: [
            { weekday: 2, startsAt: "16:00", endsAt: "17:30", room: "Room 2" },
            { weekday: 4, startsAt: "16:00", endsAt: "17:30", room: "Room 2" },
            { weekday: 6, startsAt: "10:00", endsAt: "12:00", room: "Room 2" },
          ],
        },
      ],
    },
    {
      name: "NEET Foundation (demo)",
      subjects: ["Physics", "Chemistry", "Biology"],
      batches: [
        {
          name: "Weekend (demo)",
          capacity: 40,
          slots: [
            { weekday: 6, startsAt: "09:00", endsAt: "12:00", room: "Hall" },
            { weekday: 7, startsAt: "09:00", endsAt: "12:00", room: "Hall" },
          ],
        },
      ],
    },
  ],
};
