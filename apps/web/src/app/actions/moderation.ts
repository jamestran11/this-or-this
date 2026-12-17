"use server";

import {
  blockUser,
  moderate,
  reportPoll,
  unblockUser,
  type ModerationAction,
  type ReportInput,
  type Result,
} from "@this-or-this/shared";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

/*
 * Thin wrapper around the shared moderation functions, run as the signed-in user (or guest).
 * reportPoll() checks the input; the database enforces the real rules.
 */

export async function reportAction(input: ReportInput): Promise<Result<{ alreadyReported: boolean }>> {
  const supabase = await createClient();
  return reportPoll(supabase, input);
}

const Id = z.uuid();
const BAD_INPUT = "Something went wrong. Please reload the page.";

/** Hide every poll by this person from the signed-in user. */
export async function blockAction(userId: string): Promise<Result<null>> {
  if (!Id.safeParse(userId).success) return { ok: false, error: BAD_INPUT };
  return blockUser(await createClient(), userId);
}

const ModerateInput = z.object({
  action: z.enum(["keep", "remove", "ban"]),
  pollId: z.uuid(),
  creatorId: z.uuid(),
});

/** Admins: keep or remove a poll, or ban its creator. The database refuses everyone else. */
export async function moderateAction(input: {
  action: ModerationAction;
  pollId: string;
  creatorId: string;
}): Promise<Result<null>> {
  const parsed = ModerateInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: BAD_INPUT };
  const { action, pollId, creatorId } = parsed.data;
  return moderate(await createClient(), action, { pollId, creatorId });
}

/** Undo blockAction. */
export async function unblockAction(userId: string): Promise<Result<null>> {
  if (!Id.safeParse(userId).success) return { ok: false, error: BAD_INPUT };
  return unblockUser(await createClient(), userId);
}
