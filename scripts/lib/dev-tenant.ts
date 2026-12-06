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
