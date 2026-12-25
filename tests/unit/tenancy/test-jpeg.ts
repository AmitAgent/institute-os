/** A JPEG's structure (not a real picture): JFIF, frame header, two scans with stuffed and restart bytes, end. */
export function testJpeg(
  options: {
    width?: number;
    secret?: string;
    data?: number;
    tone?: number;
  } = {},
): Buffer {
  const { width = 640, secret, data = 20, tone = 7 } = options;
  const segment = (marker: number, body: Buffer) => {
    const head = Buffer.from([0xff, marker, 0, 0]);
    head.writeUInt16BE(body.length + 2, 2);
    return Buffer.concat([head, body]);
  };
  const size = Buffer.from([8, 0, 0, 0, 0, 1, 1, 0x11, 0]);
  size.writeUInt16BE(480, 1);
  size.writeUInt16BE(width, 3);
  const scan = Buffer.concat([
    segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])),
    Buffer.alloc(data, tone),
    Buffer.from([0xff, 0x00, 0x12, 0xff, 0xd0, 0x34]),
  ]);
  const hidden = secret
    ? [
        segment(0xe1, Buffer.from(`Exif\0\0${secret}`)),
        segment(0xe2, Buffer.from(`MPF\0${secret}`)),
        segment(0xfe, Buffer.from(secret)),
      ]
    : [];
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(0xe0, Buffer.from("JFIF\0")),
    ...hidden,
    segment(0xc2, size),
    scan,
    // A table between two scans, holding the bytes of an end marker.
    segment(0xc4, Buffer.from([0, 0xff, 0xd9, 1])),
    scan,
    Buffer.from([0xff, 0xd9]),
    Buffer.from(secret ?? ""),
  ]);
}
