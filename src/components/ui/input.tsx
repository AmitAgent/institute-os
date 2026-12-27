import type { InputHTMLAttributes, SelectHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

const control = (invalid: boolean | undefined, className?: string) =>
  cn(
    "min-h-11 rounded-control border bg-surface px-3 text-base text-ink",
    invalid ? "border-danger-line" : "border-line-strong",
    className,
  );

export function Input({
  invalid,
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  return (
    <input
      aria-invalid={invalid || undefined}
      className={control(
        invalid,
        cn("w-full", props.type === "file" && "py-2", className),
      )}
      {...props}
    />
  );
}

export function Select({
  invalid,
  className,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }) {
  return (
    <select
      aria-invalid={invalid || undefined}
      className={control(invalid, className)}
      {...props}
    />
  );
}
