import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

type Variant = "info" | "success" | "warning" | "error";

const styles: Record<Variant, string> = {
  info: "border-sky-700 bg-sky-50 text-sky-950",
  success: "border-green-700 bg-green-50 text-green-950",
  warning: "border-amber-700 bg-amber-50 text-amber-950",
  error: "border-red-700 bg-red-50 text-red-950",
};

export function Alert({
  variant = "info",
  title,
  children,
}: {
  variant?: Variant;
  title?: string;
  children: ReactNode;
}) {
  const role =
    variant === "error" || variant === "warning" ? "alert" : "status";
  return (
    <div
      role={role}
      className={cn("rounded-md border-l-4 p-4 text-sm", styles[variant])}
    >
      {title ? <p className="font-semibold">{title}</p> : null}
      <div>{children}</div>
    </div>
  );
}
