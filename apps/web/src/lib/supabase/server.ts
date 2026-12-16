import "server-only";
import { createServerClient } from "@supabase/ssr";
import { io } from "next/cache";
import { cookies } from "next/headers";
import type { Database } from "@this-or-this/shared";
import { requireSupabaseEnv } from "@/lib/env";

/**
 * Supabase client for Server Components, Server Functions and Route Handlers.
 * Create a new one per request; never share it between requests.
 */
export async function createClient() {
  const { url, publishableKey } = requireSupabaseEnv();
  const cookieStore = await cookies();
  // With Partial Prefetching, cookies() can resolve during prerendering. The Supabase client
  // reads the current time when it loads a session (Date.now()), which Next.js forbids in a
  // prerender. io() stops prerendering here, so everything after runs per request only.
  // (In real requests and Server Functions it resolves immediately.)
  await io();

  return createServerClient<Database>(url, publishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Server Components can't set cookies. That's fine: src/proxy.ts refreshes
          // the session cookies on every request before rendering.
        }
      },
    },
  });
}
