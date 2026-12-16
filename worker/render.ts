import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildAss, probe, renderClip } from "./ffmpeg";

/**
 * The Shorts render worker (Phase 37, ADR-0044). Runs on its own host (a small VPS with ffmpeg), never on the web
 * app's host. It asks the app for a job, renders it, writes the clip to the signed output link and reports back.
 * It holds no database or storage credentials: only APP_URL and WORKER_TOKEN, and per job a lease and two short-lived
 * links chosen by the app.
 *
 * Started by worker/main.ts (npm run worker:render).
 */
export type Claim = {
  jobId: string;
  lease: string;
  sourceUrl: string;
  outputUrl: string;
  startMs: number;
  endMs: number;
  captions: string;
  brandText: string | null;
  width: number;
  height: number;
};

export const appUrl = (process.env.APP_URL ?? "").replace(/\/+$/, "");
export const token = process.env.WORKER_TOKEN ?? "";
const fontsDir =
  process.env.WORKER_FONTS_DIR ?? path.join(process.cwd(), "assets", "fonts");

export async function call(
  pathname: string,
  body?: unknown,
): Promise<Response> {
  return fetch(`${appUrl}${pathname}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

/** Renders one claimed job. Never throws: failures are reported to the app with a short code. */
export async function handle(claim: Claim, burnIn: boolean): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "carryon-short-"));
  try {
    const output = path.join(dir, "short.mp4");
    let assPath: string | null = null;
    if (burnIn && (claim.captions || claim.brandText)) {
      assPath = path.join(dir, "captions.ass");
      await writeFile(
        assPath,
        buildAss(claim.captions, claim.brandText, claim.endMs - claim.startMs),
      );
    }
    try {
      await renderClip({
        source: claim.sourceUrl,
        startMs: claim.startMs,
        endMs: claim.endMs,
        assPath,
        fontsDir,
        output,
      });
    } catch {
      await call(`/api/worker/jobs/${claim.jobId}/fail`, {
        lease: claim.lease,
        code: "ffmpeg_failed",
      });
      return "ffmpeg_failed";
    }
    const info = await probe(output);
    const bytes = await readFile(output);
    const put = await fetch(claim.outputUrl, {
      method: "PUT",
      headers: { "Content-Type": "video/mp4" },
      body: new Uint8Array(bytes),
    });
    if (!put.ok) {
      await call(`/api/worker/jobs/${claim.jobId}/fail`, {
        lease: claim.lease,
        code: "output_upload_failed",
      });
      return "output_upload_failed";
    }
    const done = await call(`/api/worker/jobs/${claim.jobId}/complete`, {
      lease: claim.lease,
      ...info,
      burnedIn: assPath !== null,
    });
    const json = (await done.json().catch(() => ({}))) as { result?: string };
    return json.result ?? `status_${done.status}`;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
