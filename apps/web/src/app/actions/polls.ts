"use server";

import { deletePoll, type Result } from "@this-or-this/shared";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

/** Deletes the signed-in user's own poll. The database refuses anyone else's, and removed polls. */
export async function deletePollAction(pollId: string): Promise<Result<null>> {
  if (!z.uuid().safeParse(pollId).success) return { ok: false, error: "Something went wrong. Please reload the page." };
  return deletePoll(await createClient(), pollId);
}
