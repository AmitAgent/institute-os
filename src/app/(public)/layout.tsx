import type { ReactNode } from "react";
import { AppShell } from "@/components/shared/app-shell";

export default function PublicLayout({ children }: { children: ReactNode }) {
  return <AppShell role="public">{children}</AppShell>;
}
