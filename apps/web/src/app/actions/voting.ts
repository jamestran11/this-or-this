"use server";

import {
  castVote,
  getNextPoll,
  getPollResults,
  MAX_SKIPPED_POLLS,
  type PollResultsView,
  type PollView,
  type Result,
} from "@this-or-this/shared";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

/*
 * Thin wrappers around the shared voting functions, run as the signed-in user (or guest).
 * Inputs come from the browser, so they're checked here; the database enforces the real rules.
 */

const Id = z.uuid();
const BAD_INPUT = "Something went wrong. Please reload the page.";

export interface VoteOutcome {
  alreadyVoted: boolean;
  /** The results, now that the user has voted (null if they couldn't be loaded). */
  results: PollResultsView | null;
}

export async function voteAction(pollId: string, optionId: string): Promise<Result<VoteOutcome>> {
  if (!Id.safeParse(pollId).success || !Id.safeParse(optionId).success) return { ok: false, error: BAD_INPUT };
  const supabase = await createClient();
  const vote = await castVote(supabase, pollId, optionId);
  if (!vote.ok) return vote;
  const results = await getPollResults(supabase, pollId);
  return { ok: true, value: { alreadyVoted: vote.value.alreadyVoted, results: results.ok ? results.value : null } };
}

/** The next poll to show (with image links), or null when there's nothing left. */
export async function nextPollAction(skip: string[]): Promise<Result<PollView | null>> {
  const parsed = z.array(Id).max(MAX_SKIPPED_POLLS).safeParse(skip);
  if (!parsed.success) return { ok: false, error: BAD_INPUT };
  const supabase = await createClient();
  return getNextPoll(supabase, parsed.data);
}
