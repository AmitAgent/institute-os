import { hasTextFilter } from "./ffmpeg";
import { appUrl, call, handle, token, type Claim } from "./render";

/**
 * Entry point of the promo Short render worker (ADR-0044, ADR-0101). On the worker host, with ffmpeg installed:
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
  if (!(await hasTextFilter())) {
    console.error(
      "This ffmpeg has no `ass` filter (libass), so it cannot draw the text. Use worker/Dockerfile or Debian's ffmpeg.",
    );
    process.exit(3);
  }
  for (;;) {
    const response = await call("/api/worker/claim").catch(() => null);
    if (response?.status === 200) {
      const claim = (await response.json()) as Claim;
      console.log(`job ${claim.jobId}: ${await handle(claim)}`);
      continue;
    }
    if (response && response.status !== 204)
      console.error(`claim answered ${response.status}`);
    if (process.env.WORKER_ONCE) return;
    await new Promise((r) => setTimeout(r, pollSeconds * 1000));
  }
}

void main();
