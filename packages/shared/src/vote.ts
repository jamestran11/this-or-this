/**
 * Turns raw vote counts (one per option, in position order) into display-ready results.
 *
 * Percentages are whole numbers that always add up to exactly 100 (or are all 0 when there are
 * no votes), using the largest-remainder method so rounding never shows 33/33/33.
 * Rejects negative or fractional counts instead of silently showing nonsense.
 */
export interface OptionResult {
  votes: number;
  percent: number;
}

export interface PollResults {
  total: number;
  options: OptionResult[];
}

export function computePollResults(counts: readonly number[]): PollResults {
  counts.forEach((value, i) => {
    if (!Number.isInteger(value) || value < 0) {
      throw new RangeError(`counts[${i}] must be a non-negative integer, got ${value}`);
    }
  });

  const total = counts.reduce((sum, n) => sum + n, 0);
  if (total === 0) {
    return { total, options: counts.map((votes) => ({ votes, percent: 0 })) };
  }

  const exact = counts.map((votes) => (votes / total) * 100);
  const percents = exact.map(Math.floor);
  let remaining = 100 - percents.reduce((sum, n) => sum + n, 0);

  // Hand out the leftover points to the largest fractional parts (ties: earlier option first).
  const order = exact
    .map((value, index) => ({ index, remainder: value - Math.floor(value) }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const { index } of order) {
    if (remaining === 0) break;
    percents[index]! += 1;
    remaining -= 1;
  }

  return {
    total,
    options: counts.map((votes, i) => ({ votes, percent: percents[i]! })),
  };
}
