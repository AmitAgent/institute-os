/**
 * Built-in pictures for young children's practice (ADR-0098). Each picture is a few filled paths on a 100 by 100
 * square, so the same drawing is used on the screen (SVG) and on the printed worksheet (PDF), with no image files,
 * uploads or outside requests. Pure data and functions.
 *
 * A teacher writes: `3 apples`, `red balloon`, `2 small blue stars, 1 big star`.
 */
export type PicturePath = {
  d: string;
  /** "main" takes the colour the teacher asked for. "none" is an outline only. */
  fill: string;
  stroke?: string;
  width?: number;
};

const ellipse = (cx: number, cy: number, rx: number, ry = rx) =>
  `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`;
const box = (x: number, y: number, w: number, h: number) =>
  `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
const line = (d: string, stroke = "#374151", width = 4): PicturePath => ({
  d,
  fill: "none",
  stroke,
  width,
});

type Drawing = { color: string; paths: PicturePath[] };

export const PICTURES = {
  apple: {
    color: "#dc2626",
    paths: [
      {
        d: "M50 32C35 20 12 30 12 55C12 78 32 94 50 88C68 94 88 78 88 55C88 30 65 20 50 32Z",
        fill: "main",
      },
      line("M50 32C50 22 53 14 58 9", "#78350f", 5),
      { d: "M56 20C64 8 78 9 82 12C78 23 66 27 56 20Z", fill: "#16a34a" },
    ],
  },
  banana: {
    color: "#facc15",
    paths: [
      {
        d: "M20 18C18 52 42 80 84 76C90 76 90 86 84 88C38 96 6 62 12 20Z",
        fill: "main",
        stroke: "#a16207",
        width: 2,
      },
      { d: "M11 20L13 9L20 9L21 20Z", fill: "#78350f" },
    ],
  },
  mango: {
    color: "#f59e0b",
    paths: [
      {
        d: "M58 20C84 22 94 48 82 68C70 90 36 96 20 78C6 62 18 44 34 36C44 31 46 20 58 20Z",
        fill: "main",
      },
      line("M58 20L60 9", "#78350f", 5),
      { d: "M61 14C70 4 84 6 90 12C82 21 70 22 61 14Z", fill: "#16a34a" },
    ],
  },
  ball: {
    color: "#2563eb",
    paths: [
      { d: ellipse(50, 50, 40), fill: "main" },
      { d: "M11 42Q50 60 89 42L89 58Q50 76 11 58Z", fill: "#ffffff" },
    ],
  },
  balloon: {
    color: "#db2777",
    paths: [
      line("M50 74C42 82 58 88 50 98", "#4b5563", 2),
      { d: ellipse(50, 38, 29, 34), fill: "main" },
      { d: "M43 78L50 70L57 78Z", fill: "main" },
      { d: ellipse(40, 25, 5, 8), fill: "#ffffff" },
    ],
  },
  star: {
    color: "#f59e0b",
    paths: [
      {
        d: "M50 6L63 37L96 40L71 62L79 94L50 77L21 94L29 62L4 40L37 37Z",
        fill: "main",
      },
    ],
  },
  sun: {
    color: "#f59e0b",
    paths: [
      line(
        "M50 4V18M50 82V96M4 50H18M82 50H96M17 17L27 27M73 73L83 83M17 83L27 73M73 27L83 17",
        "#f59e0b",
        6,
      ),
      { d: ellipse(50, 50, 25), fill: "main" },
    ],
  },
  moon: {
    color: "#eab308",
    paths: [{ d: "M62 8A43 43 0 1 0 92 68A36 36 0 1 1 62 8Z", fill: "main" }],
  },
  heart: {
    color: "#e11d48",
    paths: [
      {
        d: "M50 90C10 62 6 42 10 28C16 8 42 8 50 28C58 8 84 8 90 28C94 42 90 62 50 90Z",
        fill: "main",
      },
    ],
  },
  flower: {
    color: "#ec4899",
    paths: [
      line("M50 55V96", "#15803d", 5),
      { d: "M50 84C58 70 72 70 78 74C72 86 60 90 50 84Z", fill: "#16a34a" },
      { d: ellipse(50, 18, 13), fill: "main" },
      { d: ellipse(70, 32, 13), fill: "main" },
      { d: ellipse(62, 54, 13), fill: "main" },
      { d: ellipse(38, 54, 13), fill: "main" },
      { d: ellipse(30, 32, 13), fill: "main" },
      { d: ellipse(50, 38, 11), fill: "#facc15" },
    ],
  },
  leaf: {
    color: "#16a34a",
    paths: [
      { d: "M14 86C8 40 36 10 90 10C92 62 62 92 14 86Z", fill: "main" },
      line("M8 94L68 32", "#14532d", 4),
    ],
  },
  tree: {
    color: "#16a34a",
    paths: [
      { d: box(43, 60, 14, 36), fill: "#78350f" },
      { d: ellipse(32, 46, 22), fill: "main" },
      { d: ellipse(68, 46, 22), fill: "main" },
      { d: ellipse(50, 28, 24), fill: "main" },
    ],
  },
  house: {
    color: "#dc2626",
    paths: [
      { d: box(20, 46, 60, 46), fill: "#fde68a", stroke: "#92400e", width: 2 },
      { d: "M8 48L50 10L92 48Z", fill: "main" },
      { d: box(42, 64, 16, 28), fill: "#78350f" },
      { d: box(26, 56, 12, 12), fill: "#38bdf8" },
      { d: box(62, 56, 12, 12), fill: "#38bdf8" },
    ],
  },
  fish: {
    color: "#f97316",
    paths: [
      { d: "M66 50L94 26V74Z", fill: "main" },
      { d: ellipse(42, 50, 36, 25), fill: "main" },
      { d: ellipse(22, 44, 5), fill: "#ffffff" },
      { d: ellipse(22, 44, 2.5), fill: "#111827" },
      line("M42 32Q54 50 42 68", "#ffffff", 3),
    ],
  },
  cat: {
    color: "#f59e0b",
    paths: [
      { d: "M16 46L18 8L46 26Z", fill: "main" },
      { d: "M84 46L82 8L54 26Z", fill: "main" },
      { d: ellipse(50, 54, 37, 34), fill: "main" },
      { d: ellipse(36, 48, 5, 7), fill: "#111827" },
      { d: ellipse(64, 48, 5, 7), fill: "#111827" },
      { d: "M44 60H56L50 67Z", fill: "#be185d" },
      line("M50 67Q44 76 37 71M50 67Q56 76 63 71", "#111827", 3),
      line("M4 56L26 60M4 70L26 67M96 56L74 60M96 70L74 67", "#374151", 2),
    ],
  },
  dog: {
    color: "#b45309",
    paths: [
      { d: ellipse(50, 50, 32, 36), fill: "main" },
      { d: ellipse(17, 46, 11, 25), fill: "#451a03" },
      { d: ellipse(83, 46, 11, 25), fill: "#451a03" },
      { d: ellipse(50, 68, 19, 16), fill: "#fef3c7" },
      { d: ellipse(38, 42, 5, 6), fill: "#111827" },
      { d: ellipse(62, 42, 5, 6), fill: "#111827" },
      { d: ellipse(50, 60, 8, 6), fill: "#111827" },
      line("M50 66V72Q44 80 38 74M50 72Q56 80 62 74", "#111827", 3),
    ],
  },
  egg: {
    color: "#fde8c8",
    paths: [
      {
        d: "M50 8C72 8 86 42 86 62C86 82 70 94 50 94C30 94 14 82 14 62C14 42 28 8 50 8Z",
        fill: "main",
        stroke: "#92400e",
        width: 3,
      },
    ],
  },
  cup: {
    color: "#0891b2",
    paths: [
      line("M70 36C96 30 96 70 66 68", "#155e75", 8),
      { d: "M14 24H76L70 86H20Z", fill: "main" },
      { d: ellipse(45, 24, 31, 7), fill: "#e0f2fe" },
    ],
  },
  umbrella: {
    color: "#7c3aed",
    paths: [
      line("M50 50V84C50 98 32 98 32 84", "#374151", 5),
      line("M50 8V14", "#374151", 5),
      {
        d: "M6 54C6 -2 94 -2 94 54Q80 42 65 54Q50 42 35 54Q20 42 6 54Z",
        fill: "main",
      },
    ],
  },
  kite: {
    color: "#ef4444",
    paths: [
      line("M46 74C30 82 60 88 42 98", "#4b5563", 3),
      { d: "M50 4L82 38L46 76L16 34Z", fill: "main" },
      line("M50 4L46 76M16 34L82 38", "#ffffff", 3),
    ],
  },
  car: {
    color: "#dc2626",
    paths: [
      { d: "M22 48L34 24H66L80 48Z", fill: "main" },
      { d: "M4 48H90Q96 50 96 58V72H4Z", fill: "main" },
      { d: "M31 46L38 30H48V46ZM53 46V30H63L72 46Z", fill: "#e0f2fe" },
      { d: ellipse(26, 73, 12), fill: "#111827" },
      { d: ellipse(74, 73, 12), fill: "#111827" },
      { d: ellipse(26, 73, 5), fill: "#d1d5db" },
      { d: ellipse(74, 73, 5), fill: "#d1d5db" },
    ],
  },
  circle: {
    color: "#2563eb",
    paths: [{ d: ellipse(50, 50, 42), fill: "main" }],
  },
  square: {
    color: "#16a34a",
    paths: [{ d: box(10, 10, 80, 80), fill: "main" }],
  },
  triangle: {
    color: "#ea580c",
    paths: [{ d: "M50 8L94 88H6Z", fill: "main" }],
  },
  rectangle: {
    color: "#7c3aed",
    paths: [{ d: box(4, 26, 92, 48), fill: "main" }],
  },
} as const satisfies Record<string, Drawing>;

export type PictureName = keyof typeof PICTURES;
export const PICTURE_NAMES = Object.keys(PICTURES) as PictureName[];

export const PICTURE_COLORS: Record<string, string> = {
  red: "#dc2626",
  blue: "#2563eb",
  green: "#16a34a",
  yellow: "#facc15",
  orange: "#f97316",
  purple: "#7c3aed",
  pink: "#ec4899",
  brown: "#92400e",
  black: "#1f2937",
};

export type PictureItem = {
  name: PictureName;
  count: number;
  color: string;
  /** Part of the square the drawing fills, so “big” and “small” can be compared side by side. */
  scale: number;
};

export const MAX_PICTURES = 20;
const SCALES: Record<string, number> = { small: 0.5, big: 1 };
const NORMAL = 0.85;

function nameOf(word: string): PictureName | null {
  const tries = [
    word,
    word.replace(/s$/, ""),
    word.replace(/es$/, ""),
    word.replace(/ves$/, "f"),
  ];
  return PICTURE_NAMES.find((n) => tries.includes(n)) ?? null;
}

/** Reads `3 small red apples, 1 big star`. Null when a word is not known or there are too many to count. */
export function parsePicture(spec: string): PictureItem[] | null {
  const items: PictureItem[] = [];
  for (const part of spec.toLowerCase().split(",")) {
    const words = part.trim().split(/\s+/).filter(Boolean);
    const name = nameOf(words.pop() ?? "");
    if (!name) return null;
    const item: PictureItem = {
      name,
      count: 1,
      color: PICTURES[name].color,
      scale: NORMAL,
    };
    for (const word of words) {
      if (/^\d{1,2}$/.test(word)) item.count = Number(word);
      else if (Object.hasOwn(SCALES, word)) item.scale = SCALES[word]!;
      else if (Object.hasOwn(PICTURE_COLORS, word))
        item.color = PICTURE_COLORS[word]!;
      else return null;
    }
    if (item.count < 1) return null;
    items.push(item);
  }
  const total = items.reduce((n, i) => n + i.count, 0);
  return total <= MAX_PICTURES ? items : null;
}

/** One entry per drawing, in order. An unknown spec draws nothing. */
export function pictureList(spec: string | undefined): PictureItem[] {
  if (!spec) return [];
  return (parsePicture(spec) ?? []).flatMap((item) =>
    Array.from({ length: item.count }, () => item),
  );
}

/**
 * The words with every drawing named one by one: `3 red apples` is "red apple, red apple, red apple". A child reading
 * the text-only copy can still count, and is not told the number.
 */
export function pictureWords(spec: string): string {
  if (!parsePicture(spec)) return spec;
  return spec
    .toLowerCase()
    .split(",")
    .flatMap((part) => {
      const [item] = parsePicture(part)!;
      const words = part.trim().split(/\s+/).slice(0, -1);
      const one = [...words.filter((w) => !/^\d+$/.test(w)), item!.name];
      return Array.from({ length: item!.count }, () => one.join(" "));
    })
    .join(", ");
}

export const picturePaths = (item: PictureItem): readonly PicturePath[] =>
  PICTURES[item.name].paths;

export const PICTURE_HELP = `Use a number (up to ${MAX_PICTURES}), small or big, a colour (${Object.keys(PICTURE_COLORS).join(", ")}) and one of: ${PICTURE_NAMES.join(", ")}. For example “3 red apples”.`;
