"use client";
import { useRef, useState } from "react";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";
import { shrinkPhoto } from "@/lib/shrink-photo";

const m = messages.superAdmin.website;
const MAX_BYTES = 400 * 1024;

const STEPS = [
  [1600, 0.82],
  [1600, 0.7],
  [1280, 0.7],
  [1024, 0.6],
  [800, 0.5],
] as const;

/** Chooses a photo and makes it small in the browser; the server checks and cleans it again. */
export function PhotoInput({
  error,
  name = "photo",
  label = m.file,
  hint = m.fileHint,
  required = true,
  onPicked,
}: {
  error?: string;
  name?: string;
  label?: string;
  hint?: string;
  required?: boolean;
  /** The small file once it is ready, or null. */
  onPicked?: (file: File | null) => void;
}) {
  const [problem, setProblem] = useState<string>();
  const latest = useRef(0);
  return (
    <FormField
      label={label}
      hint={hint}
      name={name}
      type="file"
      accept="image/*"
      required={required}
      error={problem ?? error}
      onChange={async (e) => {
        const input = e.currentTarget;
        const file = input.files?.[0];
        const turn = ++latest.current;
        setProblem(undefined);
        onPicked?.(null);
        if (!file) return;
        input.setCustomValidity(m.working);
        try {
          const small = await shrinkPhoto(file, MAX_BYTES, STEPS);
          if (turn !== latest.current) return;
          const list = new DataTransfer();
          list.items.add(small);
          input.files = list.files;
          onPicked?.(small);
        } catch {
          if (turn !== latest.current) return;
          input.value = "";
          setProblem(m.unreadable);
        }
        input.setCustomValidity("");
      }}
    />
  );
}
