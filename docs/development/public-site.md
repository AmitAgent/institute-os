# Public website (Phase 08)

Decisions: `docs/decisions/0007-public-website.md`.

## What visitors see

| Route                           | Content                                                                                     |
| ------------------------------- | ------------------------------------------------------------------------------------------- |
| `/`                             | Name, logo, tagline, intro, listed programs and branches, approved contact, Admissions link |
| `/about`                        | The "About the institute" text                                                              |
| `/programs`, `/programs/<code>` | Listed programs, and the listed branches that offer each                                    |
| `/branches`, `/branches/<code>` | Listed branches, address, approved phone and email, listed programs                         |
| `/contact`                      | The institute's phone, email and address, only when approved                                |

Every page shows a friendly "coming soon" message when its content is empty. Nothing is shown until it is listed or approved.

## Publishing (owner)

1. Sign in and open **Public site**. Write the intro and about text, and fill in **Institute contact**. Leave "Show the institute's phone, email and address" off until the details are approved. Never type phone numbers or emails into the About text: that text is always public, and only the contact fields are controlled by the approval box.
2. Open each program, tick **List this on the public website**, write the public summary, save.
3. Open each branch, tick **List this**, and tick the phone and email approval only if they are approved.
4. Open `/` in a private window to see what visitors see.

## Rules for code

- Public pages call `loadPublicSite()` (`src/modules/public-site/current.ts`) and import only `public-queries.ts` and `types.ts`.
  Do not import `@/modules/public-site` (its index also exports the staff editing code), the organisation module, access or audit.
  `tests/unit/public-site/no-private-data.test.ts` enforces this.
- Add a public field by adding the column (default closed), selecting it by name in `getPublicSite`, and extending the integration test.
- Never read the contact phone, email or address from `TenantConfig` in a public component; use `site.contact`.

## Commands

`npm run db:migrate`, then `DATABASE_URL=... npm run test:db` (includes `tests/integration/public-site.test.ts`) and `npm test`.
