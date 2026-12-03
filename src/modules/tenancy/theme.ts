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

/** CSS custom properties for the shell. Safe to inline because colours are regex-validated. */
export function brandCssVars(branding: {
  primaryColor: string;
  accentColor: string;
}): Record<`--${string}`, string> {
  return {
    "--brand-primary": branding.primaryColor,
    "--brand-on-primary": readableTextOn(branding.primaryColor),
    "--brand-accent": branding.accentColor,
    "--brand-on-accent": readableTextOn(branding.accentColor),
  };
}
