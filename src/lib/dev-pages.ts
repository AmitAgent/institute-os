/**
 * Whether the developer pages under /dev may be opened (Phase 100): only when APP_ENV is local or test. An unset
 * APP_ENV means local, as in src/lib/env.ts; any other value, even a misspelt one, closes them. A production build
 * keeps them closed as well, whatever APP_ENV says. Reads process.env itself: the middleware cannot load env.ts.
 */
export function devPagesAllowed(): boolean {
  return (
    process.env.NODE_ENV !== "production" &&
    ["local", "test"].includes(process.env.APP_ENV ?? "local")
  );
}
