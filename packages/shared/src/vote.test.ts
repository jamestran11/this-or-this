import { describe, expect, it } from "vitest";
import { computePollResults } from "./vote";

const percents = (counts: number[]) => computePollResults(counts).options.map((o) => o.percent);

describe("computePollResults", () => {
  it("returns zeros when nobody has voted", () => {
    expect(computePollResults([0, 0])).toEqual({
      total: 0,
      options: [
        { votes: 0, percent: 0 },
        { votes: 0, percent: 0 },
      ],
    });
  });

  it("computes percentages for 2 options", () => {
    expect(computePollResults([3, 1])).toEqual({
      total: 4,
      options: [
        { votes: 3, percent: 75 },
        { votes: 1, percent: 25 },
      ],
    });
  });

  it("handles 3 and 4 options", () => {
    expect(percents([1, 1, 1])).toEqual([34, 33, 33]);
    expect(percents([1, 1, 1, 1])).toEqual([25, 25, 25, 25]);
    expect(percents([5, 0, 0, 0])).toEqual([100, 0, 0, 0]);
  });

  it("percentages always add up to exactly 100", () => {
    const cases = [
      [1, 2],
      [1, 6],
      [333, 667],
      [1, 1, 1],
      [2, 3, 7],
      [1, 1, 1, 4],
      [13, 29, 41, 17],
    ];
    for (const counts of cases) {
      expect(percents(counts).reduce((a, b) => a + b, 0)).toBe(100);
    }
  });

  it("gives leftover points to the closest-to-rounding-up option", () => {
    // 2/3 = 66.67%, 1/3 = 33.33% -> 67 / 33
    expect(percents([2, 1])).toEqual([67, 33]);
    expect(percents([1, 2])).toEqual([33, 67]);
  });

  it("rejects invalid counts", () => {
    expect(() => computePollResults([-1, 0])).toThrow(RangeError);
    expect(() => computePollResults([0, 1.5])).toThrow(RangeError);
    expect(() => computePollResults([Number.NaN, 0])).toThrow(RangeError);
  });
});
