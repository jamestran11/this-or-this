"use server";

import { reportPoll, type ReportInput, type Result } from "@this-or-this/shared";
import { createClient } from "@/lib/supabase/server";

/*
 * Thin wrapper around the shared moderation functions, run as the signed-in user (or guest).
 * reportPoll() checks the input; the database enforces the real rules.
 */

export async function reportAction(input: ReportInput): Promise<Result<{ alreadyReported: boolean }>> {
  const supabase = await createClient();
  return reportPoll(supabase, input);
}
