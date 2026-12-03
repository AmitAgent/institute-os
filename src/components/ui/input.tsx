import type { InputHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export function Input({
  invalid,
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  return (
    <input
      aria-invalid={invalid || undefined}
      className={cn(
        "min-h-11 w-full rounded-md border bg-white px-3 text-base text-slate-900",
        invalid ? "border-red-700" : "border-slate-500",
        className,
      )}
      {...props}
    />
  );
}
