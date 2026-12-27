import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/** A logo that ships with the app: only a PNG or JPEG under /public, read from disk, never fetched. */
export function shippedLogo(logoPath: string | null): Buffer | null {
  if (
    !logoPath ||
    !/^\/[A-Za-z0-9._/-]+\.(png|jpe?g)$/i.test(logoPath) ||
    logoPath.includes("..")
  )
    return null;
  const full = path.join(process.cwd(), "public", logoPath);
  if (!full.startsWith(path.join(process.cwd(), "public")) || !existsSync(full))
    return null;
  try {
    return readFileSync(full);
  } catch {
    return null;
  }
}
