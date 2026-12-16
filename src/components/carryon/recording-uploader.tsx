"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { messages } from "@/lib/messages";

type Reply =
  | { ok: true; recordingId: string; uploadUrl: string }
  | { ok: true; state: string }
  | { ok: false; message: string };

/**
 * Sends the lecture recording straight from the browser to private storage through a signed link (Phase 37). The
 * file never passes through the app. Shows progress; the app checks the stored size before marking it ready.
 */
export function RecordingUploader({
  projectId,
  actions,
}: {
  projectId: string;
  actions: {
    start: (
      projectId: string,
      file: { fileName: string; sizeBytes: number; contentType: string },
    ) => Promise<Reply>;
    confirm: (projectId: string, recordingId: string) => Promise<Reply>;
  };
}) {
  const s = messages.carryon.shortClips;
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [percent, setPercent] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function upload() {
    if (!file) return;
    setMessage(null);
    const started = await actions.start(projectId, {
      fileName: file.name,
      sizeBytes: file.size,
      contentType: file.type || "video/mp4",
    });
    if (!started.ok || !("uploadUrl" in started)) {
      setMessage(started.ok ? s.recordingFailed : started.message);
      return;
    }
    setPercent(0);
    const sent = await new Promise<boolean>((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open("PUT", started.uploadUrl);
      xhr.setRequestHeader("Content-Type", file.type || "video/mp4");
      xhr.upload.onprogress = (e) =>
        e.lengthComputable &&
        setPercent(Math.floor((e.loaded / e.total) * 100));
      xhr.onload = () => resolve(xhr.status >= 200 && xhr.status < 300);
      xhr.onerror = () => resolve(false);
      xhr.send(file);
    });
    const confirmed = sent
      ? await actions.confirm(projectId, started.recordingId)
      : null;
    setPercent(null);
    if (confirmed?.ok && "state" in confirmed && confirmed.state === "ready")
      setMessage(s.recordingDone);
    else
      setMessage(
        confirmed && !confirmed.ok ? confirmed.message : s.recordingFailed,
      );
    router.refresh();
  }

  return (
    <div className="flex max-w-xl flex-col gap-2">
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium text-slate-900">
          {s.chooseRecording}
        </span>
        <input
          type="file"
          accept="video/mp4,video/quicktime,video/webm,video/x-matroska"
          className="min-h-11"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          disabled={percent !== null}
        />
      </label>
      <Button
        type="button"
        onClick={upload}
        disabled={!file || percent !== null}
      >
        {percent !== null
          ? s.uploadingRecording.replace("{percent}", String(percent))
          : s.uploadRecording}
      </Button>
      {percent !== null ? (
        <progress max={100} value={percent} className="w-full" />
      ) : null}
      {message ? (
        <p role="status" className="text-sm">
          {message}
        </p>
      ) : null}
    </div>
  );
}
