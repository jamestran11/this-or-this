import { Suspense } from "react";
import { connection } from "next/server";
import { readSupabaseEnv } from "@/lib/env";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center gap-6 p-8 text-center">
      <h1 className="text-4xl font-bold tracking-tight">ThisOrThis</h1>
      <p className="text-lg text-zinc-600 dark:text-zinc-400">
        Quick polls. Pick the one you like more.
      </p>
      <Suspense
        fallback={
          <StatusBadge state="checking" message="Checking backend…" testId="supabase-status-loading" />
        }
      >
        <SupabaseStatus />
      </Suspense>
    </main>
  );
}

/** Temporary setup check: confirms the app can reach Supabase. Replaced by the real UI later. */
async function SupabaseStatus() {
  await connection(); // Check on every request, never at build time.
  const { state, message } = await checkSupabase();
  return <StatusBadge state={state} message={message} />;
}

async function checkSupabase(): Promise<{ state: "ok" | "error"; message: string }> {
  const envResult = readSupabaseEnv();
  if (!envResult.ok) return { state: "error", message: envResult.error };

  const { url, publishableKey } = envResult.env;
  let res: Response;
  try {
    res = await fetch(`${url}/auth/v1/health`, {
      headers: { apikey: publishableKey },
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    return { state: "error", message: "Could not reach Supabase. Check the project URL." };
  }

  if (res.ok) return { state: "ok", message: "Connected to Supabase" };
  return {
    state: "error",
    message: `Supabase responded with HTTP ${res.status}. Check the publishable key.`,
  };
}

function StatusBadge({
  state,
  message,
  testId = "supabase-status",
}: {
  state: "checking" | "ok" | "error";
  message: string;
  testId?: string;
}) {
  const styles = {
    checking: "border-zinc-300 text-zinc-600",
    ok: "border-green-600 text-green-700 dark:text-green-400",
    error: "border-red-600 text-red-700 dark:text-red-400",
  }[state];
  return (
    <p data-testid={testId} data-state={state} className={`rounded-md border px-4 py-2 text-sm ${styles}`}>
      {message}
    </p>
  );
}
