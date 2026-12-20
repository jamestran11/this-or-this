import { getMyPolls } from "@this-or-this/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { UNTITLED } from "@/components/poll-cards";
import { buttonVariants } from "@/components/ui/button";
import { getViewer } from "@/lib/auth/viewer";
import { createClient } from "@/lib/supabase/server";
import { cn } from "cn";

export const metadata: Metadata = { title: "My polls · ThisOrThis" };

/** Labels for polls that aren't live, with a line saying what it means. */
const STATUS_BADGES = {
  hidden: { label: "Under review", note: "Hidden while moderators look at reports" },
  removed: { label: "Removed", note: "Taken down by moderators" },
} as const;

export default function MyPollsPage({ searchParams }: PageProps<"/polls/mine">) {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 p-6">
      {/* "New poll" is in the header. */}
      <h1 className="text-3xl font-extrabold tracking-tight">My polls</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading your polls…</p>}>
        <MyPollsList searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

/** Only full accounts post polls, so only they have this page. Others sign in first. */
async function MyPollsList({ searchParams }: Pick<PageProps<"/polls/mine">, "searchParams">) {
  const viewer = await getViewer();
  if (viewer.kind !== "member") redirect("/sign-in?next=/polls/mine");
  // Set by the Delete poll button on a poll page.
  const justDeleted = (await searchParams).deleted === "1";
  const deletedNotice = justDeleted && (
    <p role="status" className="rounded-xl border-2 border-foreground bg-card p-3 text-sm font-medium" data-testid="poll-deleted">
      Poll deleted.
    </p>
  );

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
        {deletedNotice}
        <p>You haven&apos;t posted any polls yet.</p>
        <Link href="/polls/new" className={buttonVariants()}>
          Make your first poll
        </Link>
      </div>
    );
  }

  const dates = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });
  return (
    <>
      {deletedNotice}
      <ul className="flex flex-col divide-y-2 divide-foreground overflow-hidden rounded-xl border-3 border-foreground bg-card shadow-hard" data-testid="my-polls">
        {result.value.map((poll) => {
          const badge = poll.status === "active" ? null : STATUS_BADGES[poll.status];
          return (
            <li key={poll.id}>
              <Link
                href={`/polls/${poll.id}`}
                className="flex items-center justify-between gap-4 p-4 outline-none hover:bg-muted/50 focus-visible:bg-muted"
                data-testid="my-poll"
                data-status={poll.status}
              >
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="flex min-w-0 items-center gap-2">
                    {badge && (
                      <span
                        className={cn(
                          "shrink-0 rounded-md border-2 border-foreground px-1.5 py-0.5 text-[0.7rem] font-bold tracking-wide uppercase",
                          poll.status === "removed" ? "bg-foreground text-background" : "bg-pick",
                        )}
                      >
                        {badge.label}
                      </span>
                    )}
                    <span className="truncate font-semibold">{poll.title ?? UNTITLED}</span>
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {dates.format(new Date(poll.createdAt))}
                    {badge && ` · ${badge.note}`}
                  </span>
                </span>
                <span className="shrink-0 text-sm tabular-nums">
                  {poll.totalVotes} {poll.totalVotes === 1 ? "vote" : "votes"}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </>
  );
}
