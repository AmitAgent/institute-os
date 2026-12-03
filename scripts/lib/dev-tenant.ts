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
