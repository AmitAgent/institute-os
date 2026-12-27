/** Width and height from a PNG's header, after checking that it is a PNG. */
export function pngDimensions(b: Buffer): [number, number] {
  if (b.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a")
    throw new Error("not a PNG");
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}
