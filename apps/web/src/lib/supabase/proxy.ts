import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { readSupabaseEnv } from "@/lib/env";

/**
 * Refreshes the user's Supabase session (if any) on each request and writes updated
 * auth cookies to the response. Called from src/proxy.ts.
 */
export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });

  const envResult = readSupabaseEnv();
  if (!envResult.ok) return response; // Not configured yet: the page explains what's missing.
  const { url, publishableKey } = envResult.env;

  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
        // Prevents CDNs from caching a response that carries someone's session cookies.
        for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
      },
    },
  });

  // Must run right after creating the client: it validates and refreshes the session.
  await supabase.auth.getClaims();

  return response;
}
