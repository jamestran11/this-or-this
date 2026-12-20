"use client";

import {
  getNextPoll,
  rememberSkip,
  type PollOptionView,
  type PollResultsView,
  type PollView,
  type ReportInput,
  type Result,
} from "@this-or-this/shared";
import { ArrowRightIcon, EllipsisIcon, EyeOffIcon, FlagIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { blockAction, reportAction, unblockAction } from "@/app/actions/moderation";
import { voteAction } from "@/app/actions/voting";
import { DeletePollButton } from "@/components/delete-poll-button";
import { OptionCard, PollCardGrid, UNTITLED } from "@/components/poll-cards";
import { ReportPanel } from "@/components/report-panel";
import { ShareButton } from "@/components/share-button";
import { Button, buttonVariants } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { pollHeadline } from "@/lib/poll-text";
import { createClient } from "@/lib/supabase/client";
import { announceVote } from "@/lib/vote-events";
import { cn } from "cn";

type Mode =
  /** Home page: vote, then move on to the next poll (or skip). */
  | "feed"
  /** A single poll's page (shared link): vote, then go to the home page for more. */
  | "single";

type ViewerKind = "none" | "guest" | "member";

interface Props {
  mode: Mode;
  /** The poll to show first, or null if there's nothing to vote on. */
  initialPoll: PollView | null;
  /** The option the viewer already voted for in initialPoll, if any. */
  initialVote: string | null;
  /** Results for initialPoll, if the viewer may see them (voted on it, or created it). */
  initialResults: PollResultsView | null;
  /** The signed-in user (full or guest), or null without a session. */
  viewerId: string | null;
  viewerKind: ViewerKind;
  /** The viewer just posted this poll (single-poll page right after New poll). */
  justPosted?: boolean;
}

type VoteState =
  | { status: "open" }
  | { status: "voted"; optionId: string | null; alreadyVoted: boolean };

/**
 * The browser's Supabase client, made on first use: only call this from event handlers and
 * effects, which run in the browser (this component also renders once on the server).
 * @supabase/ssr hands out one shared client per page, so calling it again is cheap.
 */
const getSupabase = () => createClient();

export function PollVoter({
  mode,
  initialPoll,
  initialVote,
  initialResults,
  viewerId,
  viewerKind,
  justPosted = false,
}: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const [poll, setPoll] = useState(initialPoll);
  const [vote, setVote] = useState<VoteState>(
    initialVote ? { status: "voted", optionId: initialVote, alreadyVoted: false } : { status: "open" },
  );
  const [results, setResults] = useState(initialResults);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [skipped, setSkipped] = useState<string[]>([]);
  const [userId, setUserId] = useState(viewerId);
  const [kind, setKind] = useState(viewerKind);
  /** The report form is open (it replaces the poll's options). */
  const [reporting, setReporting] = useState(false);
  /** Single-poll page: this poll was just reported or its creator hidden, so it's no longer shown. */
  const [gone, setGone] = useState(false);
  /**
   * A short confirmation shown above the poll, e.g. after reporting the previous one.
   * `undoBlock`: the person just hidden, for the Undo button.
   */
  const [notice, setNotice] = useState<{ text: string; undoBlock?: string } | null>(null);
  /** The poll to show after `afterPollId`, loaded in the background (null: nothing left). */
  const prefetchRef = useRef<{ afterPollId: string; poll: PollView | null } | null>(null);

  /*
   * While the viewer looks at a poll, load the next one and its pictures, so Next and Skip
   * switch instantly. The next poll doesn't depend on whether this one is voted or skipped: the
   * database never offers polls you voted on, and this poll counts as skipped here.
   * This calls Supabase from the browser rather than through a server action: Next.js runs a
   * page's server actions one at a time, so a background action would hold up the vote.
   */
  useEffect(() => {
    if (mode !== "feed" || !poll) return;
    const afterPollId = poll.id;
    let cancelled = false;
    prefetchRef.current = null;
    void getNextPoll(getSupabase(), rememberSkip(skipped, afterPollId)).then((result) => {
      // Skip failures (the normal load runs instead) and the current poll coming back around.
      if (cancelled || !result.ok || result.value?.id === afterPollId) return;
      prefetchRef.current = { afterPollId, poll: result.value };
      for (const option of result.value?.options ?? []) {
        if (option.imageUrl) new Image().src = option.imageUrl; // the browser caches it
      }
    });
    return () => {
      cancelled = true;
    };
  }, [mode, poll, skipped]);

  /**
   * Makes sure there's a session to vote with. Visitors get a guest (anonymous) account on their
   * first vote. This runs in the browser on purpose: Supabase limits guest sign-ups per IP
   * address, and from the server every visitor would share the server's address.
   */
  async function ensureSession(): Promise<{ ok: true; created: boolean } | { ok: false; error: string }> {
    if (userId) return { ok: true, created: false };
    return startGuestSession();
  }

  async function startGuestSession(): Promise<{ ok: true; created: true } | { ok: false; error: string }> {
    const { data, error } = await getSupabase().auth.signInAnonymously();
    if (error || !data.user) {
      return {
        ok: false,
        error:
          error?.status === 429
            ? "Too many new visitors from your network right now. Please try again in a while."
            : "Couldn't start voting. Check your connection and try again.",
      };
    }
    setUserId(data.user.id);
    setKind("guest");
    return { ok: true, created: true };
  }

  /**
   * Runs `action` (a vote or a report) with a session, starting a guest session if needed.
   * `newSession` says a guest session was started, so the header needs refreshing.
   */
  async function runWithSession<T>(action: () => Promise<Result<T>>): Promise<{ result: Result<T>; newSession: boolean }> {
    let session = await ensureSession();
    if (!session.ok) return { result: { ok: false, error: session.error }, newSession: false };
    let result = await action();
    if (!result.ok && result.code === "account_missing" && kind !== "member") {
      // The guest account behind this login was deleted (its login stays valid for up to an
      // hour). Drop it, start a new guest session, and try again, once.
      await getSupabase().auth.signOut({ scope: "local" });
      session = await startGuestSession();
      if (!session.ok) return { result: { ok: false, error: session.error }, newSession: false };
      result = await action();
    }
    return { result, newSession: session.created };
  }

  function castVote(option: PollOptionView) {
    if (!poll || vote.status !== "open") return;
    const pollId = poll.id;
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const { result, newSession } = await runWithSession(() => voteAction(pollId, option.id));
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setVote({
        status: "voted",
        optionId: result.value.alreadyVoted ? null : option.id,
        alreadyVoted: result.value.alreadyVoted,
      });
      setResults(result.value.results);
      // A new guest session changes the header (guest status): re-render server parts. That also
      // re-counts "votes today"; otherwise tell the counter directly.
      if (newSession) router.refresh();
      else if (!result.value.alreadyVoted) announceVote();
    });
  }

  function sendReport(input: ReportInput) {
    if (!poll) return;
    const pollId = poll.id;
    setError(null);
    startTransition(async () => {
      const { result, newSession } = await runWithSession(() => reportAction(input));
      if (!result.ok) {
        setError(result.error);
        return;
      }
      if (newSession) router.refresh();
      const thanks = result.value.alreadyReported
        ? "You'd already reported that poll. Moderators will take a look."
        : "Thanks for reporting. Moderators will take a look.";
      moveOn(pollId);
      setNotice({ text: thanks });
    });
  }

  /** Hides every poll by this poll's creator from the viewer, and moves on. */
  function hideCreator() {
    if (!poll) return;
    const { id: pollId, creatorId } = poll;
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const { result, newSession } = await runWithSession(() => blockAction(creatorId));
      if (!result.ok) {
        setError(result.error);
        return;
      }
      if (newSession) router.refresh();
      // The poll loaded in the background may be by the same person: load a fresh one instead.
      if (prefetchRef.current?.poll?.creatorId === creatorId) prefetchRef.current = null;
      moveOn(pollId);
      setNotice({ text: "You won't see polls from this person anymore.", undoBlock: creatorId });
    });
  }

  function undoHide(creatorId: string) {
    setError(null);
    startTransition(async () => {
      const result = await unblockAction(creatorId);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setNotice({ text: "Undone. Their polls can show up again." });
    });
  }

  /** After reporting or hiding: the feed moves to the next poll; a poll page shows only the notice. */
  function moveOn(pollId: string) {
    setReporting(false);
    if (mode === "feed") {
      // Don't serve this poll again in this visit.
      const next = rememberSkip(skipped, pollId);
      setSkipped(next);
      loadNext(next);
    } else {
      setGone(true);
    }
  }

  function showPoll(next: PollView | null) {
    setPoll(next);
    setVote({ status: "open" });
    setResults(null);
    setReporting(false);
    window.scrollTo({ top: 0 });
  }

  function loadNext(skip: string[]) {
    setError(null);
    const prefetched = prefetchRef.current;
    if (poll && prefetched?.afterPollId === poll.id) {
      prefetchRef.current = null;
      showPoll(prefetched.poll);
      return;
    }
    // Not loaded yet (or that failed): load it now.
    startTransition(async () => {
      const result = await getNextPoll(getSupabase(), skip);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      showPoll(result.value);
    });
  }

  function skip() {
    if (!poll) return;
    const next = rememberSkip(skipped, poll.id);
    setSkipped(next);
    setNotice(null);
    loadNext(next);
  }

  function openReport() {
    setError(null);
    setNotice(null);
    setReporting(true);
  }

  const noticeLine = notice && (
    <div
      role="status"
      className="flex items-center gap-3 rounded-xl border-2 border-foreground bg-card p-3 text-left text-sm font-medium"
      data-testid="notice"
    >
      <p className="flex-1">{notice.text}</p>
      {notice.undoBlock && (
        <Button size="sm" variant="outline" onClick={() => undoHide(notice.undoBlock!)} disabled={pending}>
          Undo
        </Button>
      )}
    </div>
  );

  if (gone) {
    return (
      <section className="flex flex-col items-center gap-5 py-16 text-center" data-testid="poll-gone">
        {error && (
          <p role="alert" className="text-sm font-medium text-destructive">
            {error}
          </p>
        )}
        {noticeLine}
        <Link href="/" className={buttonVariants({ size: "lg" })}>
          More polls
          <ArrowRightIcon aria-hidden="true" data-icon="inline-end" />
        </Link>
      </section>
    );
  }

  if (!poll) {
    return (
      <section className="flex flex-col items-center gap-5 py-16 text-center" data-testid="no-polls">
        {noticeLine}
        <h1 className="text-4xl font-extrabold tracking-tight">You&apos;re all caught up</h1>
        <p className="text-base">There are no more polls to vote on right now. Make one for others!</p>
        <Link href="/polls/new" className={buttonVariants({ size: "lg" })}>
          New poll
        </Link>
        {error && (
          <p role="alert" className="text-sm font-medium text-destructive">
            {error}
          </p>
        )}
      </section>
    );
  }

  const isOwnPoll = userId === poll.creatorId;
  const canVote = vote.status === "open" && !isOwnPoll && poll.status === "active";
  const voted = vote.status === "voted";
  const resultFor = (optionId: string) => results?.options.find((r) => r.optionId === optionId) ?? null;
  // "Crowd pick": the option(s) with the most votes, once there are any votes.
  const topPercent = results && results.total > 0 ? Math.max(...results.options.map((r) => r.percent)) : null;
  const chosenResult = voted && vote.optionId ? resultFor(vote.optionId) : null;
  const verdict =
    chosenResult && topPercent !== null
      ? chosenResult.percent === topPercent
        ? "The crowd agrees."
        : "Against the crowd. Respect."
      : null;

  const canReport = !isOwnPoll && poll.status === "active";

  return (
    <section className="flex flex-1 flex-col gap-4" data-testid="poll-voter" data-poll-id={poll.id}>
      {noticeLine}
      <div className="flex flex-col gap-2">
        {kind === "none" && canVote && !reporting && (
          <p className="text-sm font-medium" data-testid="first-visit">
            Pick one. See if the crowd agrees. No account needed.
          </p>
        )}
        <div className="flex items-start gap-3">
          <h1 className="flex-1 text-3xl leading-tight font-extrabold tracking-tight text-balance sm:text-4xl">
            {poll.title ?? UNTITLED}
          </h1>
          {canReport && !reporting && (
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label="More options for this poll"
                title="More options"
                className={cn(buttonVariants({ variant: "ghost", size: "icon-lg" }), "mt-0.5")}
                disabled={pending}
              >
                <EllipsisIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuItem className="py-2" onClick={openReport}>
                  <FlagIcon />
                  Report poll
                </DropdownMenuItem>
                <DropdownMenuItem className="py-2" onClick={hideCreator}>
                  <EyeOffIcon />
                  Hide polls from this person
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      {reporting ? (
        <ReportPanel
          pollId={poll.id}
          pending={pending}
          error={error}
          onSubmit={sendReport}
          onCancel={() => {
            setError(null);
            setReporting(false);
          }}
        />
      ) : (
        <>
          {poll.status !== "active" && (
            <p role="status" className="rounded-xl border-2 border-foreground bg-card p-3 text-sm font-medium">
              {isOwnPoll
                ? poll.status === "removed"
                  ? "Moderators removed this poll. Only you can see it."
                  : "This poll is hidden while moderators review it. Only you can see it."
                : "This poll is hidden from everyone else. You can see it because you're a moderator."}
            </p>
          )}
          {isOwnPoll && (
            <p role="status" className="rounded-xl border-2 border-foreground bg-card p-3 text-sm font-medium" data-testid="own-poll">
              {justPosted && poll.status === "active" ? (
                <>
                  <strong className="font-bold">Your poll is up!</strong> Share it so people can vote. You can watch the
                  results here.
                </>
              ) : (
                "This is your poll. You can't vote on it, but you can watch the results."
              )}
            </p>
          )}

          <PollCardGrid count={poll.options.length} showVs={!voted} className="flex-1 md:min-h-[26rem] md:gap-6">
            {poll.options.map((option, index) => (
              <li key={option.id} className="flex min-h-0">
                <OptionCard
                  option={option}
                  index={index}
                  chosen={voted && vote.optionId === option.id}
                  voted={voted}
                  crowdPick={topPercent !== null && resultFor(option.id)?.percent === topPercent}
                  result={resultFor(option.id)}
                  disabled={!canVote || pending}
                  onVote={() => castVote(option)}
                />
              </li>
            ))}
          </PollCardGrid>

          <div className="flex flex-col gap-3" aria-live="polite">
            {error && (
              <p role="alert" className="text-sm font-medium text-destructive">
                {error}
              </p>
            )}
            {(results || voted) && (
              <p className="text-base" data-testid="results-total">
                {verdict && <strong className="font-bold">{verdict} </strong>}
                {vote.status === "voted" && vote.alreadyVoted && <strong className="font-bold">You&apos;d already voted on this poll. </strong>}
                {results && (results.total === 0 ? "No votes yet." : `${results.total.toLocaleString("en")} ${results.total === 1 ? "vote" : "votes"}.`)}
                {voted && kind !== "member" && (
                  <>
                    {" "}
                    <Link
                      href={`/sign-in?next=${encodeURIComponent(pathname)}`}
                      className="font-bold underline underline-offset-4"
                      data-testid="sign-up-nudge"
                    >
                      Sign up
                    </Link>{" "}
                    to keep your votes and post your own polls.
                  </>
                )}
              </p>
            )}
            {pending && vote.status === "open" && <p className="text-sm font-medium">Saving…</p>}

            <div className="flex gap-3 md:justify-end">
              {/* Worth sharing once you've voted, or on your own poll. */}
              {(voted || isOwnPoll) && poll.status === "active" && (
                <ShareButton
                  pollId={poll.id}
                  title={pollHeadline(poll.title, poll.options.map((o) => o.label))}
                  variant={isOwnPoll && mode === "single" ? "default" : "outline"}
                  className="flex-1 md:flex-none md:w-44"
                />
              )}
              {mode === "feed" ? (
                voted || !canVote ? (
                  <Button size="lg" className="flex-1 md:flex-none md:px-10" onClick={() => loadNext(skipped)} disabled={pending}>
                    Next poll
                    <ArrowRightIcon aria-hidden="true" data-icon="inline-end" />
                  </Button>
                ) : (
                  <Button size="lg" variant="outline" className="flex-1 md:flex-none md:px-10" onClick={skip} disabled={pending}>
                    Skip
                    <ArrowRightIcon aria-hidden="true" data-icon="inline-end" />
                  </Button>
                )
              ) : (
                <Link
                  href="/"
                  className={cn(buttonVariants({ size: "lg", variant: voted ? "default" : "outline" }), "flex-1 md:flex-none md:px-10")}
                >
                  {voted ? "Next poll" : "More polls"}
                  <ArrowRightIcon aria-hidden="true" data-icon="inline-end" />
                </Link>
              )}
            </div>
            {/* Removed polls stay: they're the record behind a moderation decision. */}
            {isOwnPoll && mode === "single" && poll.status !== "removed" && <DeletePollButton pollId={poll.id} />}
          </div>
        </>
      )}
    </section>
  );
}
