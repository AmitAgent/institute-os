"use client";
import { useSyncExternalStore } from "react";

/**
 * The number being searched for, in this tab's memory only (Phase 111). It is in no address, cookie or browser storage,
 * and is gone after a reload or a sign-out. The address says only `?by=number`, so Back returns to the results.
 */
let current: string | null = null;
const listeners = new Set<() => void>();

/** Null is for tests: a reload or a sign-out (a full page load) forgets the number by itself. */
export function setNumberSearch(text: string | null) {
  current = text;
  for (const tell of listeners) tell();
}

export const useNumberSearch = (): string | null =>
  useSyncExternalStore(
    (tell) => {
      listeners.add(tell);
      return () => listeners.delete(tell);
    },
    () => current,
    () => null,
  );
