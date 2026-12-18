"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { messages } from "@/lib/messages";
import { AssistantChat, type AssistantChatProps } from "./assistant-chat";

const m = messages.assistant;

/**
 * “Ask Assistant” on every admin screen (Phase 52, ADR-0060): a button in the header, a floating button on phones,
 * and a side panel (full screen on phones). The panel stays mounted while Sir moves between pages, so the
 * conversation and its follow-up memory carry on; each question sends the page Sir is on.
 */
export function AssistantPanel(props: Omit<AssistantChatProps, "compact">) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();
  const lastPath = useRef(pathname);
  useEffect(() => {
    // A link or "Go" in the panel moved Sir to another page: show it.
    if (lastPath.current !== pathname) setOpen(false);
    lastPath.current = pathname;
  }, [pathname]);
  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  if (pathname === "/admin/assistant") return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-expanded={open}
        className="hidden min-h-11 items-center gap-2 rounded-md border border-current px-3 font-medium sm:inline-flex"
      >
        ✨ {m.openPanel}
      </button>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-expanded={open}
        aria-label={m.openPanel}
        className="fixed bottom-4 right-4 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-[var(--brand-primary)] text-2xl text-[var(--brand-on-primary)] shadow-lg sm:hidden"
      >
        ✨
      </button>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        hidden={!open}
        className="fixed inset-0 z-40"
      >
        <div
          className="absolute inset-0 bg-black/40"
          onClick={() => setOpen(false)}
          aria-hidden="true"
        />
        <div className="absolute inset-y-0 right-0 flex w-full flex-col bg-white text-slate-900 shadow-xl sm:w-[32rem]">
          <div className="flex items-center justify-between gap-2 border-b border-slate-300 px-4 py-3">
            <h2 id={titleId} className="text-lg font-semibold">
              {m.panelTitle}
            </h2>
            <div className="flex items-center gap-3">
              <Link
                href="/admin/assistant"
                onClick={() => setOpen(false)}
                className="inline-flex min-h-11 items-center text-sm underline"
              >
                {m.openFull}
              </Link>
              <button
                ref={closeRef}
                type="button"
                onClick={() => setOpen(false)}
                aria-label={m.closePanel}
                className="flex h-11 w-11 items-center justify-center rounded-md text-xl hover:bg-slate-100"
              >
                ✕
              </button>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto px-4 py-3">
            <AssistantChat {...props} compact />
            <p className="mt-4 text-xs text-slate-700">{m.privacy}</p>
          </div>
        </div>
      </div>
    </>
  );
}
