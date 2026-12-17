"use server";

import { createPoll } from "@this-or-this/shared";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type CreatePollState = { error?: string };

/**
 * Creates the poll. The form sends the whole poll as JSON in the "poll" field (images are
 * already uploaded; the poll only carries their paths). The shared createPoll() checks the input
 * with Zod and calls create_poll() as the signed-in user, which enforces the real rules.
 */
export async function createPollAction(_prev: CreatePollState, formData: FormData): Promise<CreatePollState> {
  let input: unknown;
  try {
    input = JSON.parse(String(formData.get("poll") ?? ""));
  } catch {
    return { error: "Something went wrong. Please try again." };
  }

  const supabase = await createClient();
  const result = await createPoll(supabase, input);
  if (!result.ok) return { error: result.error };

  // ?posted=1 makes the poll page greet the creator with a Share button.
  redirect(`/polls/${result.value}?posted=1`);
}
