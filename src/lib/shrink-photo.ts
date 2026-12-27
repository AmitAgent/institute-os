/**
 * Browser only: draws a photo smaller until it fits, as a JPEG. Drawing also turns it upright and leaves the camera's
 * data behind. The server checks and cleans it again.
 */
export async function shrinkPhoto(
  file: File,
  maxBytes: number,
  steps: readonly (readonly [side: number, quality: number])[],
): Promise<File> {
  const picture = await createImageBitmap(file, {
    imageOrientation: "from-image",
  });
  try {
    for (const [side, quality] of steps) {
      const scale = Math.min(1, side / Math.max(picture.width, picture.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(picture.width * scale));
      canvas.height = Math.max(1, Math.round(picture.height * scale));
      const context = canvas.getContext("2d")!;
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(picture, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((done) =>
        canvas.toBlob(done, "image/jpeg", quality),
      );
      if (blob && blob.size <= maxBytes)
        return new File([blob], "photo.jpg", { type: "image/jpeg" });
    }
  } finally {
    picture.close();
  }
  throw new Error("too large");
}
