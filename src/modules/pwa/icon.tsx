import { createHash } from "node:crypto";
import { ImageResponse } from "next/og";
import type { TenantConfig } from "@/modules/tenancy";
import { readLogo } from "@/modules/tenancy/logo";
import { readablePrimary, readableTextOn } from "@/modules/tenancy/theme";

/**
 * The institute's app icons (Phase 102, ADR-0103), drawn on the server from its logo.
 *  - "any": the logo as it is, on nothing.
 *  - "maskable" (Android) and "apple": the logo on white, with room at the edge for what the phone cuts off.
 * Without a logo: the first letters of the name on the main colour.
 */
export const APP_ICONS = {
  "icon-192.png": { size: 192, purpose: "any" },
  "icon-512.png": { size: 512, purpose: "any" },
  "maskable-192.png": { size: 192, purpose: "maskable" },
  "maskable-512.png": { size: 512, purpose: "maskable" },
  "apple-180.png": { size: 180, purpose: "apple" },
} as const;
export type AppIconFile = keyof typeof APP_ICONS;
export const isAppIconFile = (file: string): file is AppIconFile =>
  Object.hasOwn(APP_ICONS, file);

/** At most two letters. Only A to Z and digits: for any other letter the drawing library would ask Google for a font. */
export function initials(tenant: TenantConfig): string {
  const name = tenant.branding.shortName ?? tenant.name;
  return (name.toUpperCase().match(/\b[A-Z0-9]/g) ?? []).slice(0, 2).join("");
}

/** Changes whenever the icon would look different, so an address can be kept for ever. */
export function appIconKey(tenant: TenantConfig): string {
  const { logoPath, primaryColor } = tenant.branding;
  return createHash("sha256")
    .update(JSON.stringify([2, logoPath, primaryColor, initials(tenant)]))
    .digest("hex")
    .slice(0, 16);
}
export const appIconPath = (tenant: TenantConfig, file: AppIconFile) =>
  `/branding/app-icon/${appIconKey(tenant)}/${file}`;

async function draw(
  tenant: TenantConfig,
  file: AppIconFile,
  logo: Buffer | null,
): Promise<Buffer> {
  const { size, purpose } = APP_ICONS[file];
  const read = logo ? readLogo(logo) : null;
  const picture = read?.ok
    ? `data:${read.logo.contentType};base64,${read.logo.bytes.toString("base64")}`
    : null;
  const color = readablePrimary(tenant.branding.primaryColor);
  // Android may cut a maskable icon down to a circle, so the logo needs room around it. An iPhone only rounds the
  // corners, but gets the same room, so the logo is equally big on both.
  const share = purpose === "any" ? 1 : 0.6;
  const inner = Math.round(size * share);
  const image = new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: !picture
          ? color
          : purpose === "any"
            ? "transparent"
            : "white",
        color: readableTextOn(color),
        fontSize: size * 0.4,
      }}
    >
      {picture ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={picture}
          alt=""
          width={inner}
          height={inner}
          style={{ objectFit: "contain" }}
        />
      ) : (
        initials(tenant)
      )}
    </div>,
    { width: size, height: size },
  );
  return Buffer.from(await image.arrayBuffer());
}

/** Drawing costs time and the address is public, so each icon is drawn once and the last ones are kept in memory. */
const kept = new Map<string, Promise<Buffer>>();
export function appIcon(
  tenant: TenantConfig,
  file: AppIconFile,
  loadLogo: () => Promise<Buffer | null>,
): Promise<Buffer> {
  const id = `${tenant.id}/${appIconKey(tenant)}/${file}`;
  let icon = kept.get(id);
  if (!icon) {
    icon = loadLogo().then((logo) =>
      // A logo file that cannot be drawn must not leave the institute without an icon.
      draw(tenant, file, logo).catch(() => draw(tenant, file, null)),
    );
    icon.catch(() => kept.delete(id));
    if (kept.size >= 200) kept.delete(kept.keys().next().value!);
    kept.set(id, icon);
  }
  return icon;
}
