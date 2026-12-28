/**
 * Text that must not be in a page address (Phase 111): with a digit in it, a search can be a parent's phone or an
 * admission number, and an address stays in the browser history of a shared office computer and in server logs.
 */
export const isPrivateSearch = (text: string | null | undefined): boolean =>
  /\p{Nd}/u.test(text ?? "");
