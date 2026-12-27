import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  buildAss,
  cardStillArgs,
  ffmpeg,
  photoStillArgs,
  probe,
  renderArgs,
  safeColor,
  type Brand,
  type Scene,
} from "./ffmpeg";

/**
 * The promo Short render worker (ADR-0044, narrowed by ADR-0101). Runs on its own host (a small VPS with ffmpeg), never
 * on the web app's host. It asks the app for a storyboard, renders it, writes the video to the signed output link and
 * reports back. It holds no database or storage credentials: only APP_URL and WORKER_TOKEN, and per job a lease and
 * short-lived links chosen by the app.
 *
 * Started by worker/main.ts (npm run worker:render).
 */
export type Claim = {
  jobId: string;
  lease: string;
  outputUrl: string;
  width: number;
  height: number;
  scenes: (Scene & { imageUrl: string | null })[];
  brand: Brand & { logo: { base64: string; contentType: string } | null };
};

export const appUrl = (process.env.APP_URL ?? "").replace(/\/+$/, "");
export const token = process.env.WORKER_TOKEN ?? "";
const assets =
  process.env.WORKER_ASSETS_DIR ?? path.join(process.cwd(), "assets");
const MAX_PHOTO_BYTES = 6 * 1024 * 1024;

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
    signal: AbortSignal.timeout(60_000),
  });
}

/** A failure with the short code the app stores. */
class RenderFailure extends Error {}

/** Makes the video in `dir` and answers its path. Nothing here talks to the app. */
export async function render(
  claim: Pick<Claim, "scenes" | "brand">,
  dir: string,
): Promise<string> {
  const brand: Brand = {
    name: claim.brand.name,
    primaryColor: safeColor(claim.brand.primaryColor, "#1e3a8a"),
    accentColor: safeColor(claim.brand.accentColor, "#b45309"),
  };
  const stills: string[] = [];
  for (const [i, scene] of claim.scenes.entries()) {
    const still = path.join(dir, `still-${i}.png`);
    if (scene.imageUrl) {
      const response = await fetch(scene.imageUrl, {
        signal: AbortSignal.timeout(60_000),
      }).catch(() => null);
      const bytes = response?.ok
        ? new Uint8Array(await response.arrayBuffer())
        : null;
      if (!bytes?.length || bytes.length > MAX_PHOTO_BYTES)
        throw new RenderFailure("photo_download_failed");
      const photo = path.join(dir, `photo-${i}.jpg`);
      await writeFile(photo, bytes);
      await ffmpeg(photoStillArgs(photo, still));
    } else await ffmpeg(cardStillArgs(brand, still));
    stills.push(still);
  }
  let logo: string | null = null;
  if (claim.brand.logo) {
    logo = path.join(
      dir,
      claim.brand.logo.contentType === "image/png" ? "logo.png" : "logo.jpg",
    );
    await writeFile(logo, Buffer.from(claim.brand.logo.base64, "base64"));
  }
  const hasPhoto = claim.scenes.map((s) => s.imageUrl !== null);
  const assPath = path.join(dir, "words.ass");
  await writeFile(assPath, buildAss(claim.scenes, hasPhoto, brand, !logo));
  const output = path.join(dir, "short.mp4");
  await ffmpeg(
    renderArgs({
      stills,
      scenes: claim.scenes,
      hasPhoto,
      brand,
      logo,
      assPath,
      fontsDir: path.join(assets, "fonts"),
      music: path.join(assets, "music", "promo.m4a"),
      output,
    }),
  );
  return output;
}

/** Renders one claimed job. Failures are reported to the app with a short code. */
export async function handle(claim: Claim): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "promo-short-"));
  const fail = async (code: string) => {
    await call(`/api/worker/jobs/${claim.jobId}/fail`, {
      lease: claim.lease,
      code,
    }).catch(() => null);
    return code;
  };
  try {
    const output = await render(claim, dir);
    const info = await probe(output);
    const put = await fetch(claim.outputUrl, {
      method: "PUT",
      headers: { "Content-Type": "video/mp4" },
      body: new Uint8Array(await readFile(output)),
      signal: AbortSignal.timeout(5 * 60_000),
    }).catch(() => null);
    if (!put?.ok) return await fail("output_upload_failed");
    const done = await call(`/api/worker/jobs/${claim.jobId}/complete`, {
      lease: claim.lease,
      ...info,
      burnedIn: true,
    });
    const json = (await done.json().catch(() => ({}))) as { result?: string };
    return json.result ?? `status_${done.status}`;
  } catch (error) {
    return await fail(
      error instanceof RenderFailure ? error.message : "ffmpeg_failed",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
