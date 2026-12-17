import { describe, expect, it } from "vitest";
import { pollHeadline, UNTITLED } from "./poll-text";

describe("pollHeadline", () => {
  it("uses the title when there is one", () => {
    expect(pollHeadline("Best snack?", ["Toast", null])).toBe("Best snack?");
  });

  it("builds a question from the options of untitled polls", () => {
    expect(pollHeadline(null, ["Toast", "Pizza"])).toBe("Toast or Pizza?");
    expect(pollHeadline(null, ["Cats", "Dogs", "Birds"])).toBe("Cats, Dogs or Birds?");
  });

  it("falls back to the generic question when an option is a picture only", () => {
    expect(pollHeadline(null, ["Toast", null])).toBe(UNTITLED);
    expect(pollHeadline(null, [])).toBe(UNTITLED);
  });
});
