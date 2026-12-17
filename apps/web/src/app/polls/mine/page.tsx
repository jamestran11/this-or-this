import { getMyPolls } from "@this-or-this/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { buttonVariants } from "@/components/ui/button";
import { getViewer } from "@/lib/auth/viewer";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "My polls Â· ThisOrThis" };

export default function MyPollsPage() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 p-6">
      {/* "New poll" is in the header. */}
      <h1 className="text-3xl font-extrabold tracking-tight">My polls</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading your pollsâ€¦</p>}>
        <MyPollsList />
      </Suspense>
    </main>
  );
}

/** Only full accounts post polls, so only they have this page. Others sign in first. */
async function MyPollsList() {
  const viewer = await getViewer();
  if (viewer.kind !== "member") redirect("/sign-in?next=/polls/mine");

  const supabase = await createClient();
  const result = await getMyPolls(supabase);
  if (!result.ok) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {result.error}
      </p>
    );
  }

  if (result.value.length === 0) {
    return (
      <div className="flex flex-col items-start gap-4" data-testid="my-polls-empty">
        <p>You haven&apos;t posted any polls yet.</p>
        <Link href="/polls/new" className={buttonVariants()}>
          Make your first poll
        </Link>
      </div>
    );
  }

  const dates = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });
  return (
    <ul className="flex flex-col divide-y-2 divide-foreground overflow-hidden rounded-xl border-3 border-foreground bg-card shadow-hard" data-testid="my-polls">
      {result.value.map((poll) => (
        <li key={poll.id}>
          <Link
            href={`/polls/${poll.id}`}
            className="flex items-center justify-between gap-4 p-4 outline-none hover:bg-muted/50 focus-visible:bg-muted"
          >
            <span className="flex min-w-0 flex-col gap-1">
              <span className="truncate font-semibold">{poll.title ?? "Which one?"}</span>
              <span className="text-xs text-muted-foreground">
                {dates.format(new Date(poll.createdAt))}
                {poll.status !== "active" && " Â· Hidden by moderators"}
              </span>
            </span>
            <span className="shrink-0 text-sm tabular-nums">
              {poll.totalVotes} {poll.totalVotes === 1 ? "vote" : "votes"}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
