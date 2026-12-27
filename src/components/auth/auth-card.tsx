import type { ReactNode } from "react";

export function AuthCard({
  title,
  intro,
  children,
}: {
  title: string;
  intro?: string;
  children: ReactNode;
}) {
  return (
    <section className="mx-auto flex w-full max-w-md flex-col gap-4 py-6">
      <h1 className="text-2xl font-semibold text-ink">{title}</h1>
      {intro ? <p className="text-ink-muted">{intro}</p> : null}
      {children}
    </section>
  );
}
