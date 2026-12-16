import {
  fitWithin,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_DIMENSION,
  MAX_SOURCE_IMAGE_BYTES,
  type ImageContentType,
} from "@this-or-this/shared";

/**
 * Browser-only: shrinks a picked photo before upload.
 *
 * - Longest side at most MAX_IMAGE_DIMENSION, shape kept, never enlarged.
 * - Re-encoded as WebP (or JPEG where the browser can't make WebP), stepping the quality down
 *   until it fits MAX_IMAGE_BYTES.
 * - Redrawing keeps only the pixels, so hidden photo data (EXIF: GPS location, camera details)
 *   never leaves the device. Phone photos are drawn upright using their EXIF rotation first.
 *
 * The bucket enforces the size and type limits again on upload; this just makes uploads small
 * and fast, and gives clear messages.
 */
export interface PreparedImage {
  blob: Blob;
  contentType: ImageContentType;
  width: number;
  height: number;
}

/** A problem with the picked file, worded for the person who picked it. */
export class ImagePrepError extends Error {}

const QUALITIES = [0.85, 0.7, 0.55];

export async function prepareImage(file: Blob, maxDimension = MAX_IMAGE_DIMENSION): Promise<PreparedImage> {
  if (file.type && !file.type.startsWith("image/")) {
    throw new ImagePrepError("That file isn't an image.");
  }
  if (file.size > MAX_SOURCE_IMAGE_BYTES) {
    throw new ImagePrepError("That image is too large (over 20 MB). Try a smaller one.");
  }

  const image = await decode(file);
  const { width, height } = fitWithin(image.naturalWidth, image.naturalHeight, maxDimension);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new ImagePrepError("Your browser couldn't process this image.");
  // White behind transparent areas, so transparent PNGs don't turn black as JPEG.
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, width, height);

  for (const quality of QUALITIES) {
    const encoded = await encode(canvas, quality);
    if (encoded.blob.size <= MAX_IMAGE_BYTES) return { ...encoded, width, height };
  }
  throw new ImagePrepError("This image is too detailed to upload. Try a different one.");
}

/**
 * Decodes with an <img> element: every current browser applies the photo's EXIF rotation to
 * it (naturalWidth/Height and drawImage both use the upright image).
 */
async function decode(file: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw new Error("empty image");
    return image;
  } catch {
    throw new ImagePrepError(
      "This image can't be opened in your browser. Try a JPEG, PNG or WebP (some phone formats, like HEIC, only open in Safari).",
    );
  } finally {
    // The decoded image stays usable after the URL is released.
    URL.revokeObjectURL(url);
  }
}

async function encode(canvas: HTMLCanvasElement, quality: number): Promise<{ blob: Blob; contentType: ImageContentType }> {
  // Browsers that can't make the requested type silently return PNG, so check what came back.
  const webp = await toBlob(canvas, "image/webp", quality);
  if (webp?.type === "image/webp") return { blob: webp, contentType: "image/webp" };
  const jpeg = await toBlob(canvas, "image/jpeg", quality);
  if (jpeg?.type === "image/jpeg") return { blob: jpeg, contentType: "image/jpeg" };
  throw new ImagePrepError("Your browser couldn't process this image.");
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}
