import { getPoll, getReviewQueue, isAdmin } from "@this-or-this/shared";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getViewer } from "@/lib/auth/viewer";
import { createClient } from "@/lib/supabase/server";
import { ReviewCard } from "./review-card";

export const metadata: Metadata = { title: "Review · ThisOrThis", robots: { index: false } };

/** Moderators' review queue: hidden polls and polls with open reports. */
export default function AdminPage() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 p-6">
      <h1 className="text-3xl font-extrabold tracking-tight">Review</h1>
      <Suspense fallback={<p className="text-sm font-medium">Loading the review queue…</p>}>
        <ReviewQueue />
      </Suspense>
    </main>
  );
}

async function ReviewQueue() {
  // Anyone who isn't a moderator gets the ordinary not-found page: the page's existence isn't a secret
  // worth guarding, but there's no reason to advertise it either. (The database refuses them anyway.)
  const viewer = await getViewer();
  if (viewer.kind !== "member") notFound();
  const supabase = await createClient();
  if (!(await isAdmin(supabase))) notFound();

  const queue = await getReviewQueue(supabase);
  if (!queue.ok) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {queue.error}
      </p>
    );
  }
  if (queue.value.length === 0) {
    return (
      <p className="rounded-xl border-3 border-foreground bg-card p-5 font-medium shadow-hard" data-testid="review-empty">
        Nothing to review. Reported polls show up here.
      </p>
    );
  }

  // Admins can read hidden and removed polls (and their pictures), so load each one to show it.
  const polls = await Promise.all(queue.value.map((item) => getPoll(supabase, item.pollId)));

  return (
    <ul className="flex flex-col gap-6" data-testid="review-queue">
      {queue.value.map((item, i) => {
        const poll = polls[i];
        return <ReviewCard key={item.pollId} item={item} poll={poll?.ok ? poll.value : null} />;
      })}
    </ul>
  );
}

