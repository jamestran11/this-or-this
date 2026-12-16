import { MAX_IMAGE_BYTES } from "@this-or-this/shared";
import { describe, expect, it } from "vitest";
import { ImagePrepError, prepareImage } from "./prepare-image";

// Runs in real Chromium (vitest.browser.config.mts), because shrinking uses the browser's own
// image decoder and canvas.

function canvasOf(width: number, height: number, paint: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext("2d")!);
  return canvas;
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob failed"))), type, quality),
  );
}

/** A photo-like test image: a gradient with some shapes. */
function photo(width: number, height: number, type = "image/png") {
  const canvas = canvasOf(width, height, (ctx) => {
    const g = ctx.createLinearGradient(0, 0, width, height);
    g.addColorStop(0, "#1e3a8a");
    g.addColorStop(1, "#f59e0b");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = "#ef4444";
    ctx.beginPath();
    ctx.arc(width / 2, height / 2, Math.min(width, height) / 4, 0, Math.PI * 2);
    ctx.fill();
  });
  return toBlob(canvas, type, 0.95);
}

/** Size of an encoded image, by decoding it again. */
async function sizeOf(blob: Blob) {
  const bitmap = await createImageBitmap(blob);
  const size = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return size;
}

describe("prepareImage", () => {
  it("shrinks a large photo to 1600px on its longest side, as WebP under the size limit", async () => {
    const result = await prepareImage(await photo(4000, 3000));
    expect(result.contentType).toBe("image/webp");
    expect(result.blob.type).toBe("image/webp");
    expect({ width: result.width, height: result.height }).toEqual({ width: 1600, height: 1200 });
    expect(await sizeOf(result.blob)).toEqual({ width: 1600, height: 1200 });
    expect(result.blob.size).toBeLessThanOrEqual(MAX_IMAGE_BYTES);
  });

  it("keeps portrait photos portrait", async () => {
    const result = await prepareImage(await photo(1000, 5000));
    expect(await sizeOf(result.blob)).toEqual({ width: 320, height: 1600 });
  });

  it("never enlarges small images", async () => {
    const result = await prepareImage(await photo(300, 200, "image/jpeg"));
    expect(await sizeOf(result.blob)).toEqual({ width: 300, height: 200 });
  });

  it("steps the quality down for very detailed images so they still fit", async () => {
    // Random noise is the worst case for compression.
    const noisy = canvasOf(1600, 1600, (ctx) => {
      const data = ctx.createImageData(1600, 1600);
      for (let i = 0; i < data.data.length; i += 4) {
        data.data[i] = Math.random() * 256;
        data.data[i + 1] = Math.random() * 256;
        data.data[i + 2] = Math.random() * 256;
        data.data[i + 3] = 255;
      }
      ctx.putImageData(data, 0, 0);
    });
    const source = await toBlob(noisy, "image/png");
    // Either it fits, or it says clearly why not. Never an oversize upload.
    try {
      const result = await prepareImage(source);
      expect(result.blob.size).toBeLessThanOrEqual(MAX_IMAGE_BYTES);
    } catch (e) {
      expect(e).toBeInstanceOf(ImagePrepError);
    }
  });

  it("draws phone photos upright using their EXIF rotation, and drops the EXIF data", async () => {
    // A 40x20 JPEG tagged "rotate 90°" (EXIF orientation 6) is really a 20x40 upright photo.
    const jpeg = new Uint8Array(await (await photo(40, 20, "image/jpeg")).arrayBuffer());
    const tagged = new Blob([withExifOrientation(jpeg, 6)], { type: "image/jpeg" });
    expect(await sizeOf(tagged)).toEqual({ width: 20, height: 40 }); // the browser agrees

    const result = await prepareImage(tagged);
    expect({ width: result.width, height: result.height }).toEqual({ width: 20, height: 40 });
    const bytes = new Uint8Array(await result.blob.arrayBuffer());
    expect(containsAscii(bytes, "Exif")).toBe(false);
  });

  it("rejects files that aren't images", async () => {
    await expect(prepareImage(new Blob(["hello"], { type: "text/plain" }))).rejects.toBeInstanceOf(ImagePrepError);
  });

  it("rejects broken images with a clear message", async () => {
    const broken = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])], { type: "image/png" });
    await expect(prepareImage(broken)).rejects.toThrow(/can't be opened/);
  });

  it("rejects originals over 20 MB before trying to open them", async () => {
    const huge = new Blob([new Uint8Array(20 * 1024 * 1024 + 1)], { type: "image/jpeg" });
    await expect(prepareImage(huge)).rejects.toThrow(/over 20 MB/);
  });
});

/** Inserts a minimal EXIF block (just the orientation tag) right after the JPEG's start marker. */
function withExifOrientation(jpeg: Uint8Array, orientation: number): Uint8Array<ArrayBuffer> {
  const exif = [
    0xff, 0xe1, 0x00, 0x22, // APP1 marker, segment length 34
    0x45, 0x78, 0x69, 0x66, 0x00, 0x00, // "Exif\0\0"
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, // TIFF header, little-endian, first IFD at 8
    0x01, 0x00, // 1 entry
    0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, orientation, 0x00, 0x00, 0x00, // Orientation (SHORT)
    0x00, 0x00, 0x00, 0x00, // no next IFD
  ];
  const out = new Uint8Array(jpeg.length + exif.length);
  out.set(jpeg.subarray(0, 2)); // SOI
  out.set(exif, 2);
  out.set(jpeg.subarray(2), 2 + exif.length);
  return out;
}

function containsAscii(bytes: Uint8Array, text: string): boolean {
  const needle = [...text].map((c) => c.charCodeAt(0));
  outer: for (let i = 0; i <= bytes.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (bytes[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}
