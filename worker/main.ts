import { hasSubtitlesFilter } from "./ffmpeg";
import { appUrl, call, handle, token, type Claim } from "./render";

/**
 * Entry point of the Shorts render worker (Phase 37, ADR-0044). On the worker host, with ffmpeg installed:
 *
 *   APP_URL=https://institute.example WORKER_TOKEN=... npm run worker:render     # keeps polling
 *   WORKER_ONCE=1 APP_URL=... WORKER_TOKEN=... npm run worker:render             # until the queue is empty
 */
const pollSeconds = Math.max(10, Number(process.env.WORKER_POLL_SECONDS ?? 30));

async function main() {
  if (!appUrl || token.length < 32) {
    console.error("Set APP_URL and WORKER_TOKEN (at least 32 characters).");
    process.exit(2);
  }
  const burnIn = await hasSubtitlesFilter();
  if (!burnIn)
    console.warn(
      "This ffmpeg has no subtitles filter (libass): clips are rendered without captions.",
    );
  for (;;) {
    const response = await call("/api/worker/claim").catch(() => null);
    if (response?.status === 200) {
      const claim = (await response.json()) as Claim;
      const result = await handle(claim, burnIn);
      console.log(`job ${claim.jobId}: ${result}`);
      continue;
    }
    if (response && response.status !== 204)
      console.error(`claim answered ${response.status}`);
    if (process.env.WORKER_ONCE) return;
    await new Promise((r) => setTimeout(r, pollSeconds * 1000));
  }
}

void main();
