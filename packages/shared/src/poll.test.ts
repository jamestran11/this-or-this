import { describe, expect, it } from "vitest";
import { CreatePollInput } from "./poll";

const valid = { options: [{ label: "5080 GPU" }, { label: "5070 GPU" }] };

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
      options: [{ image_path: "u/a.webp" }, { label: "Text", image_path: "u/b.webp" }],
    });
    expect(r.success).toBe(true);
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
