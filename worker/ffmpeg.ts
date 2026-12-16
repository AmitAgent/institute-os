import { execFile } from "node:child_process";
import { promisify } from "node:util";

/**
 * ffmpeg pieces of the Shorts render worker (Phase 37, ADR-0044). Self-contained: the worker runs on its own host and
 * imports nothing from the app. Output: 1080 x 1920 H.264/AAC MP4, centre-cropped from the source, with captions
 * and the channel name burned in when this ffmpeg has the `subtitles` filter (libass).
 */
const run = promisify(execFile);

export const OUT_WIDTH = 1080;
export const OUT_HEIGHT = 1920;

export async function hasSubtitlesFilter(ffmpeg = "ffmpeg"): Promise<boolean> {
  try {
    const { stdout } = await run(ffmpeg, ["-hide_banner", "-filters"], {
      maxBuffer: 4 * 1024 * 1024,
    });
    return /^\s*\S+\s+subtitles\s/m.test(stdout);
  } catch {
    return false;
  }
}

type Cue = { start: number; end: number; text: string };

/** Reads the SRT the app made (times in ms). */
export function parseSrt(srt: string): Cue[] {
  const cues: Cue[] = [];
  const time =
    /(\d{2}):(\d{2}):(\d{2}),(\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2}),(\d{3})/;
  for (const block of srt.replace(/\r\n?/g, "\n").split(/\n{2,}/)) {
    const lines = block.split("\n");
    const at = lines.findIndex((l) => time.test(l));
    if (at < 0) continue;
    const m = lines[at]!.match(time)!.slice(1).map(Number);
    const ms = (h: number, mi: number, s: number, f: number) =>
      ((h * 60 + mi) * 60 + s) * 1000 + f;
    const text = lines
      .slice(at + 1)
      .join("\n")
      .trim();
    if (text)
      cues.push({
        start: ms(m[0]!, m[1]!, m[2]!, m[3]!),
        end: ms(m[4]!, m[5]!, m[6]!, m[7]!),
        text,
      });
  }
  return cues;
}

const assTime = (ms: number) => {
  const cs = Math.max(0, Math.round(ms / 10));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${h}:${p(m)}:${p(s)}.${p(cs % 100)}`;
};

/** ASS text: braces and backslashes would be read as override codes, so they are replaced. */
const assText = (text: string) =>
  text.replace(/[{}\\]/g, "").replace(/\n/g, "\\N");

/**
 * An ASS subtitle file for a 1080 x 1920 frame: captions in the lower third, the channel name at the top for the
 * whole clip. Noto Sans covers Latin; Noto Sans Devanagari covers Hindi (both in assets/fonts).
 */
export function buildAss(
  srt: string,
  brandText: string | null,
  durationMs: number,
): string {
  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${OUT_WIDTH}`,
    `PlayResY: ${OUT_HEIGHT}`,
    "WrapStyle: 0",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    "Style: Caption,Noto Sans,64,&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,1,0,0,0,100,100,0,0,3,4,0,2,60,60,420,1",
    "Style: Brand,Noto Sans,48,&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,1,0,0,0,100,100,0,0,3,3,0,8,60,60,120,1",
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
  const events = parseSrt(srt).map(
    (c) =>
      `Dialogue: 0,${assTime(c.start)},${assTime(c.end)},Caption,,0,0,0,,${assText(c.text)}`,
  );
  if (brandText)
    events.unshift(
      `Dialogue: 1,${assTime(0)},${assTime(durationMs)},Brand,,0,0,0,,${assText(brandText)}`,
    );
  return [...header, ...events, ""].join("\n");
}

/** The ffmpeg arguments for one clip. `assPath` null: no burn-in (this ffmpeg lacks libass). */
export function renderArgs(input: {
  source: string;
  startMs: number;
  endMs: number;
  assPath: string | null;
  fontsDir: string;
  output: string;
}): string[] {
  const filters = [
    `scale=${OUT_WIDTH}:${OUT_HEIGHT}:force_original_aspect_ratio=increase`,
    `crop=${OUT_WIDTH}:${OUT_HEIGHT}`,
    "setsar=1",
  ];
  if (input.assPath) {
    const esc = (p: string) =>
      p.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
    filters.push(
      `subtitles='${esc(input.assPath)}':fontsdir='${esc(input.fontsDir)}'`,
    );
  }
  return [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-ss",
    (input.startMs / 1000).toFixed(3),
    "-t",
    ((input.endMs - input.startMs) / 1000).toFixed(3),
    "-i",
    input.source,
    "-vf",
    filters.join(","),
    "-r",
    "30",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "23",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-ac",
    "2",
    "-movflags",
    "+faststart",
    input.output,
  ];
}

export async function renderClip(
  input: Parameters<typeof renderArgs>[0],
  ffmpeg = "ffmpeg",
): Promise<void> {
  await run(ffmpeg, renderArgs(input), {
    maxBuffer: 16 * 1024 * 1024,
    timeout: 20 * 60_000,
  });
}

/** Width, height and duration of a rendered file, read with ffprobe. */
export async function probe(
  file: string,
  ffprobe = "ffprobe",
): Promise<{ width: number; height: number; durationMs: number }> {
  const { stdout } = await run(ffprobe, [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=width,height:format=duration",
    "-of",
    "json",
    file,
  ]);
  const json = JSON.parse(stdout) as {
    streams?: { width?: number; height?: number }[];
    format?: { duration?: string };
  };
  return {
    width: Number(json.streams?.[0]?.width ?? 0),
    height: Number(json.streams?.[0]?.height ?? 0),
    durationMs: Math.round(Number(json.format?.duration ?? 0) * 1000),
  };
}
