"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { messages } from "@/lib/messages";

const m = messages.carryon.upload;

/** YouTube wants chunks in multiples of 256 KiB; 8 MiB keeps a slow connection's retries small. */
export const CHUNK_BYTES = 32 * 256 * 1024;
const MAX_FAILURES = 6;

type Session = {
  uploadId: string;
  sessionUri: string;
  sizeBytes: number;
  received: number;
};
type Check =
  | { state: "uploading"; session: Session }
  | { state: "processing" | "ready"; youtubeVideoId: string }
  | { state: "failed" | "cancelled" };
type Reply = { ok: true; check: Check } | { ok: false; message: string };

export type UploaderActions = {
  start: (
    projectId: string,
    file: { fileName: string; sizeBytes: number; contentType: string },
  ) => Promise<Reply>;
  check: (uploadId: string) => Promise<Reply>;
  progress: (uploadId: string, bytes: number) => Promise<void>;
  cancel: (uploadId: string) => Promise<Reply>;
};

/** Where to carry on from a YouTube answer to a chunk: the next byte, "done", or null when it must be asked. */
export function nextOffsetFrom(
  status: number,
  rangeHeader: string | null,
): number | "done" | null {
  if (status === 200 || status === 201) return "done";
  if (status !== 308) return null;
  if (!rangeHeader) return null;
  const match = rangeHeader.match(/bytes=0-(\d+)/);
  return match ? Number(match[1]) + 1 : null;
}

const percent = (done: number, total: number) =>
  total > 0 ? Math.floor((done / total) * 100) : 0;
const megabytes = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The browser side of a direct upload (Phase 32B.1, ADR-0039): the file goes from this device straight to YouTube in
 * 8 MiB chunks; the app server sees only the session it opened and the progress. After a dropped connection or a
 * reload it asks the server (which asks YouTube) how much arrived and carries on from there. The video exists only
 * when the server has confirmed it with YouTube.
 */
export function VideoUploader({
  projectId,
  active,
  actions,
}: {
  projectId: string;
  active: {
    uploadId: string;
    fileName: string;
    sizeBytes: number;
    bytesReceived: number;
  } | null;
  actions: UploaderActions;
}) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(active?.bytesReceived ?? 0);
  const [total, setTotal] = useState(active?.sizeBytes ?? 0);
  const [message, setMessage] = useState<{
    kind: "error" | "info" | "success";
    text: string;
  } | null>(null);
  const stop = useRef(false);

  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  async function finish(check: Check) {
    if (check.state === "processing" || check.state === "ready") {
      setMessage({ kind: "success", text: m.done });
      router.refresh();
      return true;
    }
    if (check.state !== "uploading") {
      setMessage({ kind: "info", text: m.stopped });
      router.refresh();
      return true;
    }
    return false;
  }

  async function send(chosen: File, first: Session) {
    let session = first;
    let offset = session.received;
    let failures = 0;
    let lastReport = 0;
    setTotal(session.sizeBytes);
    while (true) {
      if (stop.current) {
        void actions.progress(session.uploadId, offset);
        setMessage({ kind: "info", text: m.paused });
        router.refresh();
        return;
      }
      if (offset >= session.sizeBytes) {
        // Every byte was sent: the server checks with YouTube that the video exists.
        const reply = await actions.check(session.uploadId);
        if (!reply.ok)
          return setMessage({ kind: "error", text: reply.message });
        if (await finish(reply.check)) return;
        session = (reply.check as { session: Session }).session;
        offset = session.received;
        continue;
      }
      const end = Math.min(offset + CHUNK_BYTES, session.sizeBytes);
      let next: number | "done" | null = null;
      try {
        const response = await fetch(session.sessionUri, {
          method: "PUT",
          headers: {
            "Content-Range": `bytes ${offset}-${end - 1}/${session.sizeBytes}`,
          },
          body: chosen.slice(offset, end),
        });
        next = nextOffsetFrom(response.status, response.headers.get("range"));
        if (next === null && response.status !== 308) throw new Error("http");
      } catch {
        failures += 1;
        if (failures > MAX_FAILURES)
          return setMessage({ kind: "error", text: m.gaveUp });
        setMessage({ kind: "info", text: m.retrying });
        await wait(Math.min(2 ** failures * 1000, 30_000));
      }
      if (next === "done") offset = session.sizeBytes;
      else if (typeof next === "number") {
        offset = next;
        failures = 0;
        setMessage(null);
      } else {
        // No readable answer: ask the server where YouTube stands (and get a new session if the old one expired).
        const reply = await actions.check(session.uploadId);
        if (!reply.ok) {
          failures += 1;
          if (failures > MAX_FAILURES)
            return setMessage({ kind: "error", text: reply.message });
          await wait(Math.min(2 ** failures * 1000, 30_000));
          continue;
        }
        if (await finish(reply.check)) return;
        session = (reply.check as { session: Session }).session;
        offset = session.received;
      }
      setSent(offset);
      if (Date.now() - lastReport > 5000) {
        lastReport = Date.now();
        void actions.progress(session.uploadId, offset);
      }
    }
  }

  async function go() {
    if (!file) return;
    stop.current = false;
    setBusy(true);
    setMessage(null);
    try {
      let reply: Reply;
      if (active) {
        if (file.size !== active.sizeBytes || file.name !== active.fileName) {
          setMessage({ kind: "error", text: m.sameFile });
          return;
        }
        reply = await actions.check(active.uploadId);
      } else {
        reply = await actions.start(projectId, {
          fileName: file.name,
          sizeBytes: file.size,
          contentType: file.type || "video/mp4",
        });
      }
      if (!reply.ok) return setMessage({ kind: "error", text: reply.message });
      if (await finish(reply.check)) return;
      await send(file, (reply.check as { session: Session }).session);
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    if (!active) return;
    stop.current = true;
    const reply = await actions.cancel(active.uploadId);
    if (!reply.ok) setMessage({ kind: "error", text: reply.message });
    else await finish(reply.check);
  }

  return (
    <div className="flex max-w-xl flex-col gap-3">
      {message ? <Alert variant={message.kind}>{message.text}</Alert> : null}
      {active ? <p className="text-sm text-slate-700">{m.resumeHint}</p> : null}
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium text-slate-900">
          {active ? m.chooseSame : m.choose}
        </span>
        <input
          type="file"
          accept="video/*"
          disabled={busy}
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="min-h-11"
        />
      </label>
      {total > 0 ? (
        <div className="flex flex-col gap-1">
          <progress
            max={total}
            value={sent}
            className="h-4 w-full"
            aria-label={m.progressLabel}
          />
          <span className="text-sm text-slate-700">
            {m.progress
              .replace("{percent}", String(percent(sent, total)))
              .replace("{sent}", megabytes(sent))
              .replace("{total}", megabytes(total))}
          </span>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button type="button" onClick={go} disabled={!file || busy}>
          {busy ? m.uploading : active ? m.resume : m.start}
        </Button>
        {busy ? (
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              stop.current = true;
            }}
          >
            {m.pause}
          </Button>
        ) : null}
        {active && !busy ? (
          <Button type="button" variant="danger" onClick={cancel}>
            {m.cancel}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
