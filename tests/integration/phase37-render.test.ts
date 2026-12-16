import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  buildAss,
  hasSubtitlesFilter,
  probe,
  renderClip,
} from "../../worker/ffmpeg";

/**
 * 37B.1: a tiny fixture video renders to the right size with real ffmpeg. Needs ffmpeg and ffprobe on the machine;
 * skipped (and reported as skipped) when they are missing. Burn-in is tried only when this ffmpeg has libass.
 */
const ffmpeg = (() => {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    execFileSync("ffprobe", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const dir = mkdtempSync(path.join(tmpdir(), "carryon-render-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe.skipIf(!ffmpeg)("37B.1 render with ffmpeg", () => {
  it("cuts the segment and crops a 16:9 lecture to a 1080 x 1920 Short", async () => {
    const source = path.join(dir, "lecture.mp4");
    execFileSync("ffmpeg", [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc=size=1280x720:rate=30:duration=8",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=8",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-shortest",
      source,
    ]);
    const output = path.join(dir, "short.mp4");
    const burnIn = await hasSubtitlesFilter();
    const assPath = burnIn ? path.join(dir, "c.ass") : null;
    if (assPath) {
      const { writeFileSync } = await import("node:fs");
      writeFileSync(
        assPath,
        buildAss(
          "1\n00:00:00,000 --> 00:00:02,000\nसाइन 90 = 1\n",
          "Test Classes",
          5000,
        ),
      );
    }
    await renderClip({
      source,
      startMs: 2000,
      endMs: 7000,
      assPath,
      fontsDir: path.join(process.cwd(), "assets", "fonts"),
      output,
    });
    const info = await probe(output);
    expect(info.width).toBe(1080);
    expect(info.height).toBe(1920);
    expect(Math.abs(info.durationMs - 5000)).toBeLessThanOrEqual(150);
    expect(statSync(output).size).toBeGreaterThan(1000);
  }, 120_000);
});
