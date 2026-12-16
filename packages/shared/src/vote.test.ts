import { describe, expect, it } from "vitest";
import { computePairResults, VoteChoice } from "./vote";

describe("computePairResults", () => {
  it("returns zeros when nobody has voted", () => {
    expect(computePairResults(0, 0)).toEqual({
      votesA: 0,
      votesB: 0,
      total: 0,
      percentA: 0,
      percentB: 0,
    });
  });

  it("computes percentages", () => {
    const r = computePairResults(3, 1);
    expect(r.total).toBe(4);
    expect(r.percentA).toBe(75);
    expect(r.percentB).toBe(25);
  });

  it("percentages always add up to 100 despite rounding", () => {
    for (const [a, b] of [
      [1, 2],
      [2, 1],
      [1, 1],
      [1, 6],
      [333, 667],
    ]) {
      const r = computePairResults(a!, b!);
      expect(r.percentA + r.percentB).toBe(100);
    }
  });

  it("rejects invalid counts", () => {
    expect(() => computePairResults(-1, 0)).toThrow(RangeError);
    expect(() => computePairResults(0, 1.5)).toThrow(RangeError);
    expect(() => computePairResults(Number.NaN, 0)).toThrow(RangeError);
  });
});

describe("VoteChoice", () => {
  it("accepts only 'a' or 'b'", () => {
    expect(VoteChoice.parse("a")).toBe("a");
    expect(VoteChoice.parse("b")).toBe("b");
    expect(VoteChoice.safeParse("c").success).toBe(false);
    expect(VoteChoice.safeParse("").success).toBe(false);
  });
});
