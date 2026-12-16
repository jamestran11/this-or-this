import { z } from "zod";

/** Which image in a pair a vote is for. Mirrors the database's choice column. */
export const VoteChoice = z.enum(["a", "b"]);
export type VoteChoice = z.infer<typeof VoteChoice>;

export interface PairResults {
  votesA: number;
  votesB: number;
  total: number;
  /** Whole-number percentages that always add up to 100 (or both 0 when there are no votes). */
  percentA: number;
  percentB: number;
}

/**
 * Turns raw vote counts into display-ready results.
 * Rejects negative or fractional counts instead of silently showing nonsense.
 */
export function computePairResults(votesA: number, votesB: number): PairResults {
  for (const [name, value] of [
    ["votesA", votesA],
    ["votesB", votesB],
  ] as const) {
    if (!Number.isInteger(value) || value < 0) {
      throw new RangeError(`${name} must be a non-negative integer, got ${value}`);
    }
  }

  const total = votesA + votesB;
  if (total === 0) {
    return { votesA, votesB, total, percentA: 0, percentB: 0 };
  }

  const percentA = Math.round((votesA / total) * 100);
  return { votesA, votesB, total, percentA, percentB: 100 - percentA };
}
