"use client";

import { ErrorState } from "@/components/ui/states";

export default function GlobalError({
  reset,
}: {
  error: Error;
  reset: () => void;
}) {
  return (
    <main className="mx-auto max-w-2xl p-6">
      <ErrorState onRetry={reset} />
    </main>
  );
}
