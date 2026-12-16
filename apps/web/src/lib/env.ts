import { z } from "zod";

/**
 * Public Supabase settings. Both values are designed to be public (they ship to the browser);
 * the database is protected by Row Level Security, not by hiding these.
 *
 * NEXT_PUBLIC_* values must be referenced literally (process.env.NEXT_PUBLIC_X) so Next.js can
 * inline them into the browser bundle at build time.
 */
const SupabaseEnv = z.object({
  url: z.url({ protocol: /^https?$/ }),
  publishableKey: z.string().min(20),
});
export type SupabaseEnv = z.infer<typeof SupabaseEnv>;

export type SupabaseEnvResult =
  | { ok: true; env: SupabaseEnv }
  | { ok: false; error: string };

export function parseSupabaseEnv(raw: {
  url: string | undefined;
  publishableKey: string | undefined;
}): SupabaseEnvResult {
  const result = SupabaseEnv.safeParse(raw);
  if (result.success) return { ok: true, env: result.data };

  const problems = result.error.issues.map((i) => i.path.join(".")).join(", ");
  return {
    ok: false,
    error:
      `Supabase is not configured (problem with: ${problems}). ` +
      "Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY in apps/web/.env.local.",
  };
}

export function readSupabaseEnv(): SupabaseEnvResult {
  return parseSupabaseEnv({
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    publishableKey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  });
}

/** Like readSupabaseEnv, but throws a clear error. Use where Supabase is required. */
export function requireSupabaseEnv(): SupabaseEnv {
  const result = readSupabaseEnv();
  if (!result.ok) throw new Error(result.error);
  return result.env;
}
