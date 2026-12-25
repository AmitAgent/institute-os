"use client";
import { useRef, useState } from "react";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";

const m = messages.superAdmin.website;
const MAX_BYTES = 400 * 1024;

/** Draws the photo smaller until it fits. Drawing also turns it upright and leaves the camera's data behind. */
async function shrink(file: File): Promise<File> {
  const picture = await createImageBitmap(file, {
    imageOrientation: "from-image",
  });
  try {
    for (const [side, quality] of [
      [1600, 0.82],
      [1600, 0.7],
      [1280, 0.7],
      [1024, 0.6],
      [800, 0.5],
    ] as const) {
      const scale = Math.min(1, side / Math.max(picture.width, picture.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(picture.width * scale));
      canvas.height = Math.max(1, Math.round(picture.height * scale));
      const context = canvas.getContext("2d")!;
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(picture, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((done) =>
        canvas.toBlob(done, "image/jpeg", quality),
      );
      if (blob && blob.size <= MAX_BYTES)
        return new File([blob], "photo.jpg", { type: "image/jpeg" });
    }
  } finally {
    picture.close();
  }
  throw new Error("too large");
}

/** Chooses a photo and makes it small in the browser; the server checks and cleans it again. */
export function PhotoInput({ error }: { error?: string }) {
  const [problem, setProblem] = useState<string>();
  const latest = useRef(0);
  return (
    <FormField
      label={m.file}
      hint={m.fileHint}
      name="photo"
      type="file"
      accept="image/*"
      required
      error={problem ?? error}
      onChange={async (e) => {
        const input = e.currentTarget;
        const file = input.files?.[0];
        const turn = ++latest.current;
        setProblem(undefined);
        if (!file) return;
        input.setCustomValidity(m.working);
        try {
          const small = await shrink(file);
          if (turn !== latest.current) return;
          const list = new DataTransfer();
          list.items.add(small);
          input.files = list.files;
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
