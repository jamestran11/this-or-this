import "server-only";
import { readSupabaseEnv } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

export type Viewer =
  | { kind: "none" } // no session (or Supabase not configured)
  | { kind: "guest"; id: string } // anonymous account: can vote, can't post
  | { kind: "member"; id: string; email: string | null }; // full account

/**
 * Who is looking at this page. Uses getClaims(), which verifies the session JWT's signature,
 * so the result can be trusted for display and routing decisions. (The database enforces the
 * real rules either way.)
 */
export async function getViewer(): Promise<Viewer> {
  if (!readSupabaseEnv().ok) return { kind: "none" };

  // createClient() stops prerendering (io()) before anything reads the current time, such as
  // getClaims() checking that the session hasn't expired.
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (error || !claims?.sub) return { kind: "none" };

  if (claims.is_anonymous) return { kind: "guest", id: claims.sub };
  return { kind: "member", id: claims.sub, email: claims.email ?? null };
}
