# ADR-0103: The institute's app on the home screen

- **Status:** Accepted
- **Date:** 2026-12-28
- **Phase:** 102
- **Builds on:** ADR-0003 (tenant), ADR-0093 (branding), ADR-0102 (themes)

## Context

Parents, students and teachers open the same address every day on a phone. An app in the stores would need two store
accounts, reviews and updates per institute. Phones can put a website on the home screen as an app, if the site says how.

## Decision

1. **A manifest per institute** at `/app.webmanifest`: its name, short name, main colour, language and icons. It is
   chosen by the host, like everything else, and holds only what the public website shows.
2. **Icons are drawn from the logo** on the server (`next/og`, part of Next.js; no new package): 192 and 512 pixels as it
   is, the same two on white with room at the edge for phones that cut a shape ("maskable"), and 180 for iPhone with the same
   room, so the logo is equally big on both phones. Without
   a logo, or when it cannot be drawn: up to two letters of the name on the main colour. The address holds a key made from
   logo, colour and letters. Any other key is a 404 and each icon is drawn once, so the public address cannot be used to
   keep the server busy.
3. **The service worker keeps only program files** (`/_next/static`, the same for everyone), at most 200. It never keeps
   a page, an API answer, a photo or a PDF, so on a shared phone nothing about a person is left in it. Forms and other
   sites are not touched. It is registered by the signed-in screens only.
4. **Without internet** a page shows "No internet connection". Old data is not shown: fees and attendance that look
   current but are not would do harm.
5. **"Install app"** is in the account menu of staff, parents and students, with steps for Android and iPhone, and
   Chrome's own install button when the browser offers one. The steps are in Hindi when the phone or the institute is set
   to Hindi, else in English, with a button for the other language (people have no language setting of their own). It is hidden inside the installed app. Chrome's own banner is
   held back, so there is one place to install from.
6. **The app opens `/sign-in`**, which sends a signed-in person to their own portal. Sign-in, sessions and permissions do
   not change.

## Not in this decision

Push notifications, working offline, and store apps. Each needs its own decision.

## Consequences

- An iPhone keeps the app's sign-in apart from Safari's, so people sign in once more. The steps say so.
- A phone may keep showing an old icon for days after the logo changes. That is the phone's choice.
- The provider's own site (`/super`) cannot be installed: there is no manifest and no service worker on its address.
- To switch the service worker off later, serve one that unregisters itself; deleting the file (404) also ends it at the
  browser's next check.
