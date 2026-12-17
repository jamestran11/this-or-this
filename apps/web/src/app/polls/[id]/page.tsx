import { getMyVote, getPoll, getPollResults } from "@this-or-this/shared";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { PollVoter } from "@/components/poll-voter";
import { getViewer } from "@/lib/auth/viewer";
import { pollHeadline } from "@/lib/poll-text";
import { createPublicClient } from "@/lib/supabase/public";
import { createClient } from "@/lib/supabase/server";

const DESCRIPTION = "Pick one and see if the crowd agrees.";

/**
 * The tab title and link preview text: the poll's question. Read as a visitor without a session,
 * so hidden or removed polls (and unknown ids) get only the generic title, and nothing about who
 * is asking can leak into a shared preview. The preview image is in ./opengraph-image.tsx.
 */
export async function generateMetadata({ params }: PageProps<"/polls/[id]">): Promise<Metadata> {
  const generic: Metadata = { title: "Poll · ThisOrThis", robots: { index: false } };
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return generic;
  const poll = await getPoll(await createPublicClient(), id);
  if (!poll.ok || !poll.value) return generic;

  const headline = pollHeadline(poll.value.title, poll.value.options.map((o) => o.label));
  return {
    title: `${headline} · ThisOrThis`,
    description: DESCRIPTION,
    openGraph: { title: headline, description: DESCRIPTION, siteName: "ThisOrThis", type: "website" },
    twitter: { card: "summary_large_image", title: headline, description: DESCRIPTION },
  };
}

/** One poll, e.g. from a shared link. Vote here, then continue on the home page. */
export default function PollPage({ params, searchParams }: PageProps<"/polls/[id]">) {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-4 pt-2 pb-6 sm:px-6">
      <Suspense fallback={<p className="text-sm font-medium">Loading poll…</p>}>
        <PollContent params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function PollContent({ params, searchParams }: Pick<PageProps<"/polls/[id]">, "params" | "searchParams">) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  // Set by the New poll form's redirect, to greet the creator with a Share button.
  const justPosted = query.posted === "1";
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
      justPosted={justPosted}
    />
  );
}
