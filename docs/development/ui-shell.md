# UI system and application shell (Phase 02)

## What exists

- Components in `src/components/ui`: Button, Input, FormField, Table, Dialog, Alert, and the Loading, Empty and Error states.
- Shell in `src/components/shared`: `AppShell` (skip link, header, navigation, main area), `NavLinks`, `PortalSwitcher`.
- Four experiences, each in its own route group: public `/`, `/admin`, `/parent`, `/student`.
- Each experience has empty placeholder sections (for example `/parent/fees`). Unknown sections return 404.
- Root `error.tsx` and `not-found.tsx`. (The root `loading.tsx` was removed in Phase 04: it makes Next.js stream responses, turning not-found pages into HTTP 200. See ADR-0003.)
- The shell shows the current tenant's name, logo, colours and footer from tenant configuration; nothing institute-specific is written in components.
- Navigation is built by `navForRole(role)` in `src/lib/navigation.ts`.

## Portal switcher and navigation (Phase 06)

The temporary amber development role switch was removed in Phase 06.

- `PortalSwitcher` lists the other portals the signed-in person may open, and renders nothing when there are none.
- `AppShell` takes `nav` (the links the person may open) and `portals`. The portal layouts compute both from the access
  context (`visibleNav`, `otherPortals`). Hiding a link is a courtesy: every page checks access itself.
- `/dev/components` (component showcase) returns 404 unless `APP_ENV` is `local` or `test`, and always in a production build, through
  `src/middleware.ts`.

## Rules for new UI

- Use the components in `src/components/ui`. Do not copy styles between pages.
- Controls are at least 44px tall (`min-h-11`) for touch use.
- Keep user-facing text in `src/lib/messages.ts` so it is easy to translate. Hindi is not added yet.
- Do not hardcode institute names or other institute-specific text in components. Phase 04 supplies it.
- Keep keyboard focus visible. Do not remove the `:focus-visible` style in `globals.css`.
- Do not fetch private data inside a shell or layout.

## Decisions made in this phase

- Light theme only (`color-scheme: light`). Dark mode is not supported yet, so colours stay predictable.
- System font stack. No web fonts, to keep pages light on low-bandwidth connections.
- Native `<dialog>` for the Dialog component (built-in focus handling and Escape key).
- Navigation is a horizontally scrollable top bar on all screen sizes. A sidebar can be added later if needed.

## How to check by hand

1. `npm run dev`, then open http://localhost:3000.
2. Sign in as the owner and use the "Switch to" bar to visit the portals. Check the navigation items differ.
3. Open `/dev/components` to see every component.
4. Mobile: open browser developer tools, switch on the device toolbar, and test a 360px wide phone. Nothing should scroll sideways except the navigation bar and tables.
5. Keyboard: press Tab from the top of each page. A focus outline must always be visible, the "Skip to main content" link must appear first, and the Dialog must close with Escape.
