/**
 * Upload validation (Phase 23A.1, ADR-0030): the type is decided by the file's first bytes, not its name; the size is
 * capped; the name shown on download is made safe. Office files are ZIP containers, so for them the extension must
 * also be one of the allowed Office extensions.
 */

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export type AllowedType = {
  extension: string;
  contentType: string;
  label: string;
};

const PDF: AllowedType = {
  extension: "pdf",
  contentType: "application/pdf",
  label: "PDF",
};
const PNG: AllowedType = {
  extension: "png",
  contentType: "image/png",
  label: "PNG image",
};
const JPEG: AllowedType = {
  extension: "jpg",
  contentType: "image/jpeg",
  label: "JPEG image",
};
const WEBP: AllowedType = {
  extension: "webp",
  contentType: "image/webp",
  label: "WebP image",
};
const OFFICE: Record<string, AllowedType> = {
  docx: {
    extension: "docx",
    contentType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    label: "Word document",
  },
  xlsx: {
    extension: "xlsx",
    contentType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    label: "Excel sheet",
  },
  pptx: {
    extension: "pptx",
    contentType:
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    label: "PowerPoint",
  },
};

export const ALLOWED_TYPES_TEXT =
  "PDF, JPG, PNG, WebP, Word, Excel or PowerPoint";

const startsWith = (bytes: Uint8Array, signature: number[], offset = 0) =>
  signature.every((b, i) => bytes[offset + i] === b);

/** The allowed type these bytes are, or null. `name` only matters for Office (ZIP) files. */
export function detectType(
  bytes: Uint8Array,
  name: string,
): AllowedType | null {
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return PDF; // %PDF-
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    return PNG;
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return JPEG;
  if (
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  )
    return WEBP; // RIFF....WEBP
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    const ext = name.toLowerCase().split(".").pop() ?? "";
    return OFFICE[ext] ?? null;
  }
  return null;
}

/**
 * A name safe to show and to put in a download header: no folders, no control or odd characters, at most 100
 * characters, always ending with the detected extension.
 */
export function safeFileName(name: string, extension: string): string {
  const base = (name.split(/[\\/]/).pop() ?? "")
    .normalize("NFKC")
    .replace(/\.[^.]*$/, "")
    .replace(/[^A-Za-z0-9 ._()-]+/g, "_")
    .replace(/[_ ]{2,}/g, "_")
    .replace(/^[._ -]+|[._ -]+$/g, "")
    .slice(0, 90);
  return `${base || "file"}.${extension}`;
}

export type UploadCheck =
  | { ok: true; type: AllowedType; safeName: string; size: number }
  | { ok: false; reason: "empty" | "too_large" | "type" };

export function checkUpload(bytes: Uint8Array, name: string): UploadCheck {
  if (bytes.byteLength === 0) return { ok: false, reason: "empty" };
  if (bytes.byteLength > MAX_UPLOAD_BYTES)
    return { ok: false, reason: "too_large" };
  const type = detectType(bytes, name);
  if (!type) return { ok: false, reason: "type" };
  return {
    ok: true,
    type,
    safeName: safeFileName(name, type.extension),
    size: bytes.byteLength,
  };
}
