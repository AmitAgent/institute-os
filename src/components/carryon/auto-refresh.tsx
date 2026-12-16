"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * Re-renders the page every `seconds` while it is visible (Phase 35 chat inbox). Server data only; pauses in a
 * background tab and when the person is typing in a form, so an edit in progress is never lost.
 */
export function AutoRefresh({
  seconds,
  label,
}: {
  seconds: number;
  label: string;
}) {
  const router = useRouter();
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      const active = document.activeElement;
      if (active && ["TEXTAREA", "INPUT", "SELECT"].includes(active.tagName))
        return;
      router.refresh();
    }, seconds * 1000);
    return () => window.clearInterval(timer);
  }, [router, seconds]);
  return <p className="text-sm text-slate-700">{label}</p>;
}
