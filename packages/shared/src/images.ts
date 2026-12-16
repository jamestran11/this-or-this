import { z } from "zod";

/**
 * Rules for poll images, shared by the web and mobile apps. The database and the Storage bucket
 * enforce the same limits (see supabase/migrations/*_poll_images.sql); these copies let apps
 * check before uploading and show friendly errors.
 */
export const POLL_IMAGES_BUCKET = "poll-images";

/** Bucket limit per file (2 MiB). Apps shrink images to well under this. */
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

/** Longest side of an uploaded image, in pixels. */
export const MAX_IMAGE_DIMENSION = 1600;

/** Largest original photo an app will try to open before shrinking it (20 MB). */
export const MAX_SOURCE_IMAGE_BYTES = 20 * 1024 * 1024;

/** File types the bucket accepts, and the file extension used for each. */
export const IMAGE_EXTENSIONS = {
  "image/webp": "webp",
  "image/jpeg": "jpg",
} as const;
export type ImageContentType = keyof typeof IMAGE_EXTENSIONS;

export function isImageContentType(value: string): value is ImageContentType {
  return Object.hasOwn(IMAGE_EXTENSIONS, value);
}

/** How long a signed image link stays valid, in seconds. */
export const IMAGE_URL_TTL_SECONDS = 60 * 60;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** "<user id>/<random uuid>.<webp|jpg>", the only file names the bucket accepts. */
export const POLL_IMAGE_PATH_PATTERN = new RegExp(`^${UUID}/${UUID}\\.(webp|jpg)$`);

export const PollImagePath = z.string().regex(POLL_IMAGE_PATH_PATTERN, "Invalid image");

/** Builds the storage path for a new upload. `fileId` must be a fresh random (v4) UUID. */
export function pollImagePath(userId: string, contentType: ImageContentType, fileId: string): string {
  const path = `${userId.toLowerCase()}/${fileId.toLowerCase()}.${IMAGE_EXTENSIONS[contentType]}`;
  if (!POLL_IMAGE_PATH_PATTERN.test(path)) {
    throw new Error("pollImagePath: userId and fileId must be UUIDs");
  }
  return path;
}

/**
 * Size to shrink an image to so its longest side is at most `max`, keeping its shape.
 * Never enlarges. Always returns whole pixels, at least 1.
 */
export function fitWithin(width: number, height: number, max = MAX_IMAGE_DIMENSION): { width: number; height: number } {
  if (!(width > 0 && height > 0 && max > 0) || ![width, height, max].every(Number.isFinite)) {
    throw new RangeError(`fitWithin: invalid size ${width}x${height} (max ${max})`);
  }
  const scale = Math.min(1, max / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}
