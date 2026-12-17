import "server-only";
import { createClient } from "@supabase/supabase-js";
import { io } from "next/cache";
import type { Database } from "@this-or-this/shared";
import { requireSupabaseEnv } from "@/lib/env";

/**
 * Supabase client with no session: sees exactly what a visitor who isn't signed in sees.
 * For things meant for the public, such as page titles and link preview images, so they never
 * depend on (or leak) who happens to be asking.
 */
export async function createPublicClient() {
  // Stop prerendering here: the client reads the current time, which Next.js forbids in a prerender.
  await io();
  const { url, publishableKey } = requireSupabaseEnv();
  return createClient<Database>(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
