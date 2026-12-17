import { getNextPoll } from "@this-or-this/shared";
import { Suspense } from "react";
import { PollVoter } from "@/components/poll-voter";
import { getViewer } from "@/lib/auth/viewer";
import { readSupabaseEnv } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

/** The voting screen: a random poll the viewer hasn't voted on yet. */
export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-4 pt-2 pb-6 sm:px-6">
      <Suspense fallback={<p className="text-sm font-medium" data-testid="poll-loading">Loading poll…</p>}>
        <HomeVoting />
      </Suspense>
    </main>
  );
}

async function HomeVoting() {
  const env = readSupabaseEnv();
  if (!env.ok) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {env.error}
      </p>
    );
  }

  const viewer = await getViewer();
  const supabase = await createClient();
  const result = await getNextPoll(supabase);
  if (!result.ok) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {result.error}
      </p>
    );
  }

  return (
    <PollVoter
      mode="feed"
      initialPoll={result.value}
      initialVote={null}
      initialResults={null}
      viewerId={viewer.kind === "none" ? null : viewer.id}
      viewerKind={viewer.kind}
    />
  );
}
