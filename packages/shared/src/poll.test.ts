import { describe, expect, it } from "vitest";
import { CreatePollInput } from "./poll";

const valid = { options: [{ label: "5080 GPU" }, { label: "5070 GPU" }] };
const USER = "6f1c2d3e-4b5a-4c7d-8e9f-0a1b2c3d4e5f";
const IMG_A = `${USER}/0b2f6a1c-9d8e-4f7a-b6c5-d4e3f2a1b0c9.webp`;
const IMG_B = `${USER}/1c3a7b2d-0e9f-4a8b-87d6-e5f4a3b2c1d0.jpg`;

describe("CreatePollInput", () => {
  it("accepts a simple text poll", () => {
    const r = CreatePollInput.parse({ ...valid, title: "  Which GPU?  " });
    expect(r.title).toBe("Which GPU?");
    expect(r.tags).toEqual([]);
  });

  it("accepts 2 to 4 options and rejects other counts", () => {
    const opt = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `Option ${i}` }));
    expect(CreatePollInput.safeParse({ options: opt(1) }).success).toBe(false);
    expect(CreatePollInput.safeParse({ options: opt(2) }).success).toBe(true);
    expect(CreatePollInput.safeParse({ options: opt(4) }).success).toBe(true);
    expect(CreatePollInput.safeParse({ options: opt(5) }).success).toBe(false);
  });

  it("accepts image options and mixed options", () => {
    const r = CreatePollInput.safeParse({
      options: [{ image_path: IMG_A }, { label: "Text", image_path: IMG_B }],
    });
    expect(r.success).toBe(true);
  });

  it("treats an empty image path as no image", () => {
    const r = CreatePollInput.parse({ options: [{ label: "A", image_path: "" }, { label: "B" }] });
    expect(r.options[0]).toEqual({ label: "A", image_path: undefined });
  });

  it("rejects image paths that aren't bucket file names", () => {
    for (const bad of ["u/a.webp", "../x.webp", `${IMG_A}.png`]) {
      expect(CreatePollInput.safeParse({ options: [{ image_path: bad }, { label: "B" }] }).success, bad).toBe(false);
    }
  });

  it("rejects the same image used twice", () => {
    const r = CreatePollInput.safeParse({ options: [{ image_path: IMG_A }, { label: "Cat", image_path: IMG_A }] });
    expect(r.success).toBe(false);
  });

  it("rejects an option with neither text nor image", () => {
    expect(CreatePollInput.safeParse({ options: [{ label: "A" }, { label: "   " }] }).success).toBe(false);
  });

  it("rejects duplicate text options, ignoring case", () => {
    expect(CreatePollInput.safeParse({ options: [{ label: "Same" }, { label: "same" }] }).success).toBe(false);
  });

  it("rejects text that is too long", () => {
    expect(CreatePollInput.safeParse({ options: [{ label: "x".repeat(121) }, { label: "B" }] }).success).toBe(false);
    expect(CreatePollInput.safeParse({ ...valid, title: "x".repeat(141) }).success).toBe(false);
  });
});
