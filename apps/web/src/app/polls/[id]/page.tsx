import { getMyVote, getPoll, getPollResults } from "@this-or-this/shared";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { PollVoter } from "@/components/poll-voter";
import { getViewer } from "@/lib/auth/viewer";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Poll · ThisOrThis" };

/** One poll, e.g. from a shared link. Vote here, then continue on the home page. */
export default function PollPage({ params }: PageProps<"/polls/[id]">) {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-4 pt-2 pb-6 sm:px-6">
      <Suspense fallback={<p className="text-sm font-medium">Loading poll…</p>}>
        <PollContent params={params} />
      </Suspense>
    </main>
  );
}

async function PollContent({ params }: Pick<PageProps<"/polls/[id]">, "params">) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();

  const viewer = await getViewer();
  const supabase = await createClient();
  const [poll, myVote] = await Promise.all([
    getPoll(supabase, id),
    viewer.kind === "none" ? Promise.resolve({ ok: true as const, value: null }) : getMyVote(supabase, id),
  ]);
  const error = !poll.ok ? poll.error : !myVote.ok ? myVote.error : null;
  if (error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {error}
      </p>
    );
  }
  if (!poll.ok || !poll.value || !myVote.ok) notFound();

  // Results are for people who voted on this poll, and its creator (the database checks too).
  const maySeeResults = myVote.value !== null || (viewer.kind !== "none" && viewer.id === poll.value.creatorId);
  const results = maySeeResults ? await getPollResults(supabase, id) : null;

  return (
    <PollVoter
      mode="single"
      initialPoll={poll.value}
      initialVote={myVote.value}
      initialResults={results?.ok ? results.value : null}
      viewerId={viewer.kind === "none" ? null : viewer.id}
      viewerKind={viewer.kind}
    />
  );
}
