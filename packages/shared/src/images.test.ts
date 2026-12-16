import { describe, expect, it } from "vitest";
import { fitWithin, isImageContentType, PollImagePath, pollImagePath } from "./images";

const USER = "6f1c2d3e-4b5a-4c7d-8e9f-0a1b2c3d4e5f";
const FILE = "0b2f6a1c-9d8e-4f7a-b6c5-d4e3f2a1b0c9";

describe("pollImagePath", () => {
  it("builds <user>/<file>.<ext> from the content type", () => {
    expect(pollImagePath(USER, "image/webp", FILE)).toBe(`${USER}/${FILE}.webp`);
    expect(pollImagePath(USER, "image/jpeg", FILE)).toBe(`${USER}/${FILE}.jpg`);
  });

  it("lowercases ids (the database compares lowercase text)", () => {
    expect(pollImagePath(USER.toUpperCase(), "image/webp", FILE.toUpperCase())).toBe(`${USER}/${FILE}.webp`);
  });

  it("refuses anything that isn't a UUID", () => {
    expect(() => pollImagePath("../etc", "image/webp", FILE)).toThrow();
    expect(() => pollImagePath(USER, "image/webp", "cat")).toThrow();
  });
});

describe("PollImagePath", () => {
  it("accepts only the bucket's file name format", () => {
    expect(PollImagePath.safeParse(`${USER}/${FILE}.webp`).success).toBe(true);
    for (const bad of [`${USER}/${FILE}.png`, `${USER}/cat.webp`, `${USER}/x/${FILE}.webp`, `${FILE}.webp`, ""]) {
      expect(PollImagePath.safeParse(bad).success, bad).toBe(false);
    }
  });
});

describe("isImageContentType", () => {
  it("knows the allowed types", () => {
    expect(isImageContentType("image/webp")).toBe(true);
    expect(isImageContentType("image/jpeg")).toBe(true);
    expect(isImageContentType("image/png")).toBe(false);
    expect(isImageContentType("toString")).toBe(false);
  });
});

describe("fitWithin", () => {
  it("shrinks the longest side to the limit, keeping the shape", () => {
    expect(fitWithin(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(3000, 4000, 1600)).toEqual({ width: 1200, height: 1600 });
  });

  it("never enlarges", () => {
    expect(fitWithin(800, 600, 1600)).toEqual({ width: 800, height: 600 });
  });

  it("keeps very thin images at least 1 pixel wide", () => {
    expect(fitWithin(10000, 1, 1600)).toEqual({ width: 1600, height: 1 });
  });

  it("rejects nonsense sizes", () => {
    expect(() => fitWithin(0, 100)).toThrow(RangeError);
    expect(() => fitWithin(Number.NaN, 100)).toThrow(RangeError);
    expect(() => fitWithin(100, Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});
