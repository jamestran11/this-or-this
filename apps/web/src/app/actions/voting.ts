"use server";

import { castVote, getNextPoll, MAX_SKIPPED_POLLS, type PollView, type Result } from "@this-or-this/shared";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

/*
 * Thin wrappers around the shared voting functions, run as the signed-in user (or guest).
 * Inputs come from the browser, so they're checked here; the database enforces the real rules.
 */

const Id = z.uuid();
const BAD_INPUT = "Something went wrong. Please reload the page.";

export async function voteAction(pollId: string, optionId: string): Promise<Result<{ alreadyVoted: boolean }>> {
  if (!Id.safeParse(pollId).success || !Id.safeParse(optionId).success) return { ok: false, error: BAD_INPUT };
  const supabase = await createClient();
  return castVote(supabase, pollId, optionId);
}

/** The next poll to show (with image links), or null when there's nothing left. */
export async function nextPollAction(skip: string[]): Promise<Result<PollView | null>> {
  const parsed = z.array(Id).max(MAX_SKIPPED_POLLS).safeParse(skip);
  if (!parsed.success) return { ok: false, error: BAD_INPUT };
  const supabase = await createClient();
  return getNextPoll(supabase, parsed.data);
}
