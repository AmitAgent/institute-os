/** Branding helpers. Inputs are validated hex colours (see validators.ts). */

function channel(hex: string, start: number): number {
  const value = parseInt(hex.slice(start, start + 2), 16) / 255;
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance of #rrggbb. */
export function relativeLuminance(hex: string): number {
  return (
    0.2126 * channel(hex, 1) +
    0.7152 * channel(hex, 3) +
    0.0722 * channel(hex, 5)
  );
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort(
    (x, y) => y - x,
  );
  return (hi + 0.05) / (lo + 0.05);
}

/** White or near-black, whichever reads better on the given background. */
export function readableTextOn(background: string): "#ffffff" | "#0f172a" {
  return contrastRatio(background, "#ffffff") >=
    contrastRatio(background, "#0f172a")
    ? "#ffffff"
    : "#0f172a";
}

/** WCAG AA for ordinary text. */
export const AA = 4.5;
/** White cards, and the page behind them in each theme (`--t-canvas` in globals.css; a test keeps them equal). */
export const BRAND_BACKGROUNDS = ["#ffffff", "#f5f7fa", "#faf8f3"] as const;

/** The main colour is text on a page and the background of white button text, so it must be dark enough for both. */
export const primaryIsReadable = (hex: string) =>
  BRAND_BACKGROUNDS.every((b) => contrastRatio(hex, b) >= AA);

/** The second colour is only ever behind text: white or dark letters on it must be readable. */
export const accentIsReadable = (hex: string) =>
  contrastRatio(hex, readableTextOn(hex)) >= AA;

/** Mixes with black until the colour passes. Only for a main colour saved before the check existed (ADR-0102). */
export function readablePrimary(hex: string): string {
  let out = hex;
  for (let keep = 0.95; !primaryIsReadable(out) && keep > 0; keep -= 0.05)
    out = `#${[1, 3, 5]
      .map((i) =>
        Math.round(parseInt(hex.slice(i, i + 2), 16) * keep)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")}`;
  return out;
}

/** CSS custom properties for the shell. Safe to inline because colours are regex-validated. */
export function brandCssVars(branding: {
  primaryColor: string;
  accentColor: string;
}): Record<`--${string}`, string> {
  const primary = readablePrimary(branding.primaryColor);
  return {
    "--brand-primary": primary,
    "--brand-on-primary": readableTextOn(primary),
    "--brand-accent": branding.accentColor,
    "--brand-on-accent": readableTextOn(branding.accentColor),
  };
}
