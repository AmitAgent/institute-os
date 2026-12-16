import { describe, expect, it } from "vitest";
import {
  buildCandidates,
  clipCaptions,
  clipOf,
} from "@/modules/ai-carryon/shorts-rules";
import { buildAss, parseSrt, renderArgs } from "../../worker/ffmpeg";

const segments = Array.from({ length: 20 }, (_, i) => ({
  s: i * 10_000,
  e: i * 10_000 + 9_000,
  t: `line ${i} about sine and cosine`,
}));

describe("Shorts candidates", () => {
  it("accepts clips of 5 s to 3 min inside the transcript", () => {
    expect(clipOf(segments, 2, 4)).toEqual({
      startMs: 20000,
      endMs: 49000,
      sources: [2, 3, 4],
    });
    expect(clipOf(segments, 0, 0)).toEqual({
      startMs: 0,
      endMs: 9000,
      sources: [0],
    });
    expect(clipOf(segments, 0, 19)).toBeNull(); // 199 s: longer than a Short
    expect(clipOf(segments, 4, 2)).toBeNull();
    expect(clipOf(segments, 0, 25)).toBeNull();
    expect(clipOf([{ s: 0, e: 2000, t: "x" }], 0, 0)).toBeNull(); // 2 s: too short
  });

  it("drops overlapping, out-of-range and untitled suggestions", () => {
    const { candidates, dropped } = buildCandidates(
      JSON.stringify({
        candidates: [
          { start: 1, end: 3, title: "Sine trick", reason: "Clear example" },
          { start: 2, end: 5, title: "Overlaps" },
          { start: 6, end: 30, title: "Out of range" },
          { start: 8, end: 9 },
          { start: 10, end: 12, title: "Cos <b>trick</b>" },
        ],
      }),
      segments,
      19,
    );
    expect(candidates.map((c) => [c.title, c.startMs, c.endMs])).toEqual([
      ["Sine trick", 10000, 39000],
      ["Cos btrick/b", 100000, 129000],
    ]);
    expect(dropped).toBe(3);
  });

  it("makes captions shifted to the clip start", () => {
    const srt = clipCaptions(segments, 15_000, 35_000);
    expect(
      srt.startsWith(
        "1\n00:00:00,000 --> 00:00:04,000\nline 1 about sine and cosine\n",
      ),
    ).toBe(true);
    expect(parseSrt(srt).map((c) => [c.start, c.end])).toEqual([
      [0, 4000],
      [5000, 14000],
      [15000, 20000],
    ]);
  });
});

describe("render worker", () => {
  it("crops to 1080 x 1920 and burns in only when it can", () => {
    const args = renderArgs({
      source: "https://storage.example/rec?sig=1",
      startMs: 12_500,
      endMs: 42_500,
      assPath: "/tmp/x/captions.ass",
      fontsDir: "/app/assets/fonts",
      output: "/tmp/x/short.mp4",
    });
    expect(args.slice(args.indexOf("-ss"), args.indexOf("-ss") + 4)).toEqual([
      "-ss",
      "12.500",
      "-t",
      "30.000",
    ]);
    const vf = args[args.indexOf("-vf") + 1]!;
    expect(vf).toContain(
      "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920",
    );
    expect(vf).toContain(
      "subtitles='/tmp/x/captions.ass':fontsdir='/app/assets/fonts'",
    );
    const plain = renderArgs({
      source: "a",
      startMs: 0,
      endMs: 10_000,
      assPath: null,
      fontsDir: "f",
      output: "o",
    });
    expect(plain[plain.indexOf("-vf") + 1]).not.toContain("subtitles");
  });

  it("writes ASS with the brand on top and no override codes from text", () => {
    const ass = buildAss(
      "1\n00:00:01,000 --> 00:00:02,500\nsin {\\b1}90\nline two\n",
      "Sharma Classes",
      30_000,
    );
    expect(ass).toContain("PlayResX: 1080");
    expect(ass).toContain(
      "Dialogue: 1,0:00:00.00,0:00:30.00,Brand,,0,0,0,,Sharma Classes",
    );
    expect(ass).toContain(
      "Dialogue: 0,0:00:01.00,0:00:02.50,Caption,,0,0,0,,sin b190\\Nline two",
    );
  });
});
