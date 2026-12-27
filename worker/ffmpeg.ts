import { execFile } from "node:child_process";
import { promisify } from "node:util";

/**
 * ffmpeg pieces of the promo Short render worker (Phase 92, ADR-0101). Self-contained: the worker runs on its own host
 * and imports nothing from the app. Output: 1080 x 1920, 30 frames a second, H.264/AAC MP4. Each scene is one still
 * picture (a photo over its own blurred copy, or a card in the brand colour) with slow zoom; the text is burned in with
 * libass; music plays underneath.
 */
const run = promisify(execFile);

export const OUT_WIDTH = 1080;
export const OUT_HEIGHT = 1920;
export const FPS = 30;
/** Stills are made twice as large, so the slow zoom moves in half pixels and does not shake. */
const STILL = 2;

/** Where the text stands. The lowest 380 pixels stay free: YouTube draws its own title and buttons there. */
const PANEL = { top: 1070, height: 470 };
const NAME_SIZE = 62;

export type Scene = {
  kind: "photo" | "topper" | "closing";
  heading: string;
  caption: string;
  durationMs: number;
};
export type Brand = { name: string; primaryColor: string; accentColor: string };

export async function hasTextFilter(ffmpeg = "ffmpeg"): Promise<boolean> {
  try {
    const { stdout } = await run(ffmpeg, ["-hide_banner", "-filters"], {
      maxBuffer: 4 * 1024 * 1024,
    });
    return /^\s*\S+\s+ass\s/m.test(stdout);
  } catch {
    return false;
  }
}

/** "#rrggbb" or the fallback: a colour goes into a filter line, so nothing else may pass. */
export const safeColor = (value: string, fallback: string) =>
  /^#[0-9a-fA-F]{6}$/.test(value) ? value : fallback;

/** Black or white, whichever reads better on this colour (WCAG relative luminance). */
export function textOn(color: string): "#000000" | "#ffffff" {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(color.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.179 ? "#000000" : "#ffffff";
}

/** ASS writes colours as blue-green-red. */
const assColor = (color: string) =>
  `&H00${color.slice(5, 7)}${color.slice(3, 5)}${color.slice(1, 3)}`.toUpperCase();

const assTime = (ms: number) => {
  const cs = Math.max(0, Math.round(ms / 10));
  const p = (n: number) => String(n).padStart(2, "0");
  return `${Math.floor(cs / 360000)}:${p(Math.floor((cs % 360000) / 6000))}:${p(Math.floor((cs % 6000) / 100))}.${p(cs % 100)}`;
};

/**
 * Text with the font named for each stretch: the bundled Latin files have no Devanagari and no rupee sign, and the
 * Devanagari files have no Latin letters or digits. libass draws Devanagari smaller at the same size, so it is raised to
 * match. Braces and backslashes would be read as commands, so they go.
 */
export function assText(text: string, fontSize: number): string {
  const clean = text
    .replace(/[{}\\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return clean.replace(
    /[\u0900-\u097F\u200C\u200D\u20B9]+/g,
    (hindi) =>
      `{\\fnNoto Sans Devanagari\\fs${Math.round(fontSize * 1.3)}}${hindi}{\\fnNoto Sans\\fs${fontSize}}`,
  );
}

const size = (text: string, sizes: [number, number][], smallest: number) =>
  sizes.find(([max]) => text.length <= max)?.[1] ?? smallest;

/** Every word on the screen as one ASS file. `hasPhoto[i]`: scene i shows a photo, so its text stands in the panel. */
export function buildAss(
  scenes: Scene[],
  hasPhoto: boolean[],
  brand: Brand,
  showName: boolean,
): string {
  const color = assColor(textOn(brand.primaryColor));
  const lines = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${OUT_WIDTH}`,
    `PlayResY: ${OUT_HEIGHT}`,
    "WrapStyle: 0",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Words,Noto Sans,60,${color},${color},&H00000000,&H00000000,1,0,0,0,100,100,0,0,1,0,0,5,80,80,0,1`,
    `Style: Name,Noto Sans,${NAME_SIZE},&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,1,0,0,0,100,100,0,0,1,4,0,8,80,80,140,1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
  let at = 0;
  scenes.forEach((scene, i) => {
    const end = at + scene.durationMs;
    const span = `${assTime(at)},${assTime(end)}`;
    const small = hasPhoto[i];
    // The longest texts the app allows (48 and 110 characters) still fit the panel at the smallest sizes.
    const heading = size(
      scene.heading,
      [
        [16, small ? 130 : 150],
        [30, small ? 104 : 120],
      ],
      small ? 84 : 98,
    );
    const caption = size(
      scene.caption,
      [[50, small ? 62 : 68]],
      small ? 54 : 60,
    );
    const y = small ? PANEL.top + PANEL.height / 2 + 6 : 1080;
    lines.push(
      `Dialogue: 0,${span},Words,,0,0,0,,{\\pos(${OUT_WIDTH / 2},${y})\\fad(250,150)\\fs${heading}}${assText(scene.heading, heading)}\\N{\\fs${caption}\\b0}${assText(scene.caption, caption)}`,
    );
    // The closing card has the name as its large text already.
    if (showName && scene.kind !== "closing")
      lines.push(
        `Dialogue: 1,${span},Name,,0,0,0,,${assText(brand.name, NAME_SIZE)}`,
      );
    at = end;
  });
  return `${lines.join("\n")}\n`;
}

/** One scene's still picture: the whole photo (never cropped: a face may be at the edge) over its own blurred copy. */
export function photoStillArgs(photo: string, output: string): string[] {
  const [w, h] = [OUT_WIDTH * STILL, OUT_HEIGHT * STILL];
  // The background is blurred small and drawn large: the same look for a fraction of the work.
  const graph = [
    "[0:v]format=rgb24,split[a][b]",
    `[a]scale=270:480:force_original_aspect_ratio=increase,crop=270:480,boxblur=12:2,eq=brightness=-0.12,scale=${w}:${h}:flags=bicubic,setsar=1[bg]`,
    `[b]scale=${w}:${h}:force_original_aspect_ratio=decrease:flags=lanczos,setsar=1[fg]`,
    // A wide photo stands above the text; a tall one fills the screen.
    `[bg][fg]overlay=x=(W-w)/2:y='if(lt(h,${1500 * STILL}),max(0,${640 * STILL}-h/2),(H-h)/2)'`,
  ].join(";");
  return [
    "-y",
    "-i",
    photo,
    "-filter_complex",
    graph,
    "-frames:v",
    "1",
    output,
  ];
}

/** A plain card in the brand colour with a line in the accent colour. */
export function cardStillArgs(brand: Brand, output: string): string[] {
  const [w, h] = [OUT_WIDTH * STILL, OUT_HEIGHT * STILL];
  const color = brand.primaryColor.replace("#", "0x");
  const accent = brand.accentColor.replace("#", "0x");
  return [
    "-y",
    "-f",
    "lavfi",
    "-i",
    `color=c=${color}:s=${w}x${h}`,
    "-vf",
    `vignette=angle=PI/7,drawbox=x=0:y=${1480 * STILL}:w=iw:h=${14 * STILL}:color=${accent}:t=fill`,
    "-frames:v",
    "1",
    output,
  ];
}

const quoted = (file: string) =>
  `'${file.replace(/\\/g, "/").replace(/'/g, "'\\''").replace(/:/g, "\\:")}'`;

export function renderArgs(input: {
  stills: string[];
  scenes: Scene[];
  hasPhoto: boolean[];
  brand: Brand;
  logo: string | null;
  assPath: string;
  fontsDir: string;
  music: string;
  output: string;
}): string[] {
  const { scenes, brand } = input;
  const frames = scenes.map((s) => Math.round((s.durationMs * FPS) / 1000));
  const seconds = frames.reduce((a, b) => a + b, 0) / FPS;
  const primary = brand.primaryColor.replace("#", "0x");
  const accent = brand.accentColor.replace("#", "0x");
  const graph: string[] = [];
  scenes.forEach((_, i) => {
    const n = frames[i]!;
    // Every second scene moves out instead of in.
    const zoom = i % 2 ? `1.10-0.10*on/${n}` : `1+0.10*on/${n}`;
    const panel = input.hasPhoto[i]
      ? `,drawbox=x=0:y=${PANEL.top}:w=iw:h=${PANEL.height}:color=${primary}@0.88:t=fill,drawbox=x=0:y=${PANEL.top}:w=iw:h=12:color=${accent}:t=fill`
      : "";
    graph.push(
      `[${i}:v]zoompan=z='${zoom}':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=${n}:s=${OUT_WIDTH}x${OUT_HEIGHT}:fps=${FPS},setsar=1${panel},format=yuv420p[s${i}]`,
    );
  });
  graph.push(
    `${scenes.map((_, i) => `[s${i}]`).join("")}concat=n=${scenes.length}:v=1:a=0[video]`,
  );
  let last = "video";
  const musicAt = scenes.length;
  if (input.logo) {
    // On a white plate, so a dark or see-through logo reads on any photo. Large on the closing card.
    const start = frames.slice(0, -1).reduce((a, b) => a + b, 0) / FPS;
    const plate = (w: number, h: number) =>
      `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=iw+40:ih+40:20:20:white,format=rgb24,setsar=1`;
    graph.push(
      `[${musicAt + 1}:v]format=rgba,split[l1][l2]`,
      `color=white:s=16x16,format=rgba[w1]`,
      `color=white:s=16x16,format=rgba[w2]`,
      `[w1][l1]scale2ref[ww1][ll1]`,
      `[w2][l2]scale2ref[ww2][ll2]`,
      `[ww1][ll1]overlay=shortest=1,${plate(300, 130)}[small]`,
      `[ww2][ll2]overlay=shortest=1,${plate(640, 420)}[large]`,
      `[video][small]overlay=x=60:y=130:enable='lt(t,${start.toFixed(3)})'[v1]`,
      `[v1][large]overlay=x=(W-w)/2:y=640-h/2:enable='gte(t,${start.toFixed(3)})'[logo]`,
    );
    last = "logo";
  }
  graph.push(
    // Complex shaping joins Hindi letters; without it "कक्षा" falls apart. (The `subtitles` filter cannot be told so.)
    `[${last}]ass=filename=${quoted(input.assPath)}:fontsdir=${quoted(input.fontsDir)}:shaping=complex,format=yuv420p[out]`,
    `[${musicAt}:a]atrim=0:${seconds.toFixed(3)},afade=t=in:d=0.4,afade=t=out:st=${(seconds - 1.8).toFixed(3)}:d=1.8[music]`,
  );
  return [
    "-y",
    ...input.stills.flatMap((s) => ["-i", s]),
    "-stream_loop",
    "-1",
    "-i",
    input.music,
    ...(input.logo ? ["-i", input.logo] : []),
    "-filter_complex",
    graph.join(";"),
    "-map",
    "[out]",
    "-map",
    "[music]",
    "-t",
    seconds.toFixed(3),
    "-r",
    String(FPS),
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "21",
    "-maxrate",
    "6M",
    "-bufsize",
    "12M",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-ar",
    "44100",
    "-movflags",
    "+faststart",
    // The file says nothing about the machine that made it.
    "-map_metadata",
    "-1",
    input.output,
  ];
}

export async function ffmpeg(args: string[], binary = "ffmpeg") {
  await run(binary, ["-hide_banner", "-loglevel", "error", ...args], {
    maxBuffer: 16 * 1024 * 1024,
    timeout: 15 * 60_000,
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
