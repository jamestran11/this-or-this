"use client";

import {
  getNextPoll,
  rememberSkip,
  type OptionResultView,
  type PollOptionView,
  type PollResultsView,
  type PollView,
} from "@this-or-this/shared";
import { ArrowRightIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { voteAction } from "@/app/actions/voting";
import { Button, buttonVariants } from "@/components/ui/button";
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
}

type VoteState =
  | { status: "open" }
  | { status: "voted"; optionId: string | null; alreadyVoted: boolean };

/** Shown for polls posted without a title. */
const UNTITLED = "This or this?";

/**
 * Card backgrounds for options without a picture, and the card tilts ("stickers"), by position.
 * Ink text on each tint is at least 7:1.
 */
const TINTS = ["bg-[#ff8a65]", "bg-[#7ed6a7]", "bg-[#8fb3ff]", "bg-[#c9a7ff]"];
const TILTS = ["-rotate-1", "rotate-1", "-rotate-[0.6deg]", "rotate-[0.6deg]"];

/**
 * Grid per number of options. Phones stack 2-3 options (2x2 for 4); wider screens put them side
 * by side. Rows have a minimum height so pictures stay big enough to judge.
 */
const GRID: Record<number, string> = {
  2: "grid-rows-[repeat(2,minmax(11rem,1fr))] md:grid-cols-2 md:grid-rows-1",
  3: "grid-rows-[repeat(3,minmax(8.5rem,1fr))] md:grid-cols-3 md:grid-rows-1",
  4: "grid-cols-2 grid-rows-[repeat(2,minmax(11rem,1fr))] md:grid-cols-4 md:grid-rows-1",
};

/**
 * The browser's Supabase client, made on first use: only call this from event handlers and
 * effects, which run in the browser (this component also renders once on the server).
 * @supabase/ssr hands out one shared client per page, so calling it again is cheap.
 */
const getSupabase = () => createClient();

export function PollVoter({ mode, initialPoll, initialVote, initialResults, viewerId, viewerKind }: Props) {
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

  function castVote(option: PollOptionView) {
    if (!poll || vote.status !== "open") return;
    const pollId = poll.id;
    setError(null);
    startTransition(async () => {
      const session = await ensureSession();
      if (!session.ok) {
        setError(session.error);
        return;
      }
      const result = await voteAction(pollId, option.id);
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
      if (session.created) router.refresh();
      else if (!result.value.alreadyVoted) announceVote();
    });
  }

  function showPoll(next: PollView | null) {
    setPoll(next);
    setVote({ status: "open" });
    setResults(null);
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
    loadNext(next);
  }

  if (!poll) {
    return (
      <section className="flex flex-col items-center gap-5 py-16 text-center" data-testid="no-polls">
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

  return (
    <section className="flex flex-1 flex-col gap-4" data-testid="poll-voter" data-poll-id={poll.id}>
      <div className="flex flex-col gap-2">
        {kind === "none" && canVote && (
          <p className="text-sm font-medium" data-testid="first-visit">
            Pick one. See if the crowd agrees. No account needed.
          </p>
        )}
        <h1 className="text-3xl leading-tight font-extrabold tracking-tight text-balance sm:text-4xl">
          {poll.title ?? UNTITLED}
        </h1>
      </div>
      {poll.status !== "active" && (
        <p role="status" className="rounded-xl border-2 border-foreground bg-card p-3 text-sm font-medium">
          This poll has been hidden by moderators. Only you can see it.
        </p>
      )}
      {isOwnPoll && (
        <p role="status" className="rounded-xl border-2 border-foreground bg-card p-3 text-sm font-medium">
          This is your poll. You can&apos;t vote on it, but you can watch the results.
        </p>
      )}

      <ul className={cn("relative grid flex-1 gap-4 md:min-h-[26rem] md:gap-6", GRID[poll.options.length] ?? GRID[2])}>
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
        {poll.options.length === 2 && !voted && (
          <li
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-1/2 flex size-14 -translate-x-1/2 -translate-y-1/2 -rotate-6 items-center justify-center rounded-full bg-foreground font-heading text-xl font-extrabold text-background"
          >
            VS
          </li>
        )}
      </ul>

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
      </div>
    </section>
  );
}

function OptionCard({
  option,
  index,
  chosen,
  voted,
  crowdPick,
  result,
  disabled,
  onVote,
}: {
  option: PollOptionView;
  index: number;
  chosen: boolean;
  voted: boolean;
  crowdPick: boolean;
  result: OptionResultView | null;
  disabled: boolean;
  onVote: () => void;
}) {
  const name = option.label ?? `Option ${option.position}`;
  const resultText = result ? `${result.percent}%, ${result.votes} ${result.votes === 1 ? "vote" : "votes"}` : null;
  const label = [voted || result ? name : `Vote for ${name}`, chosen && "your vote", resultText]
    .filter(Boolean)
    .join(", ");
  const hasImage = !!option.imagePath;
  // After voting, the options you didn't pick settle down: no tilt, smaller shadow, grey picture.
  const faded = voted && !chosen;

  return (
    <button
      type="button"
      onClick={onVote}
      disabled={disabled}
      aria-label={label}
      data-testid="vote-option"
      data-chosen={chosen || undefined}
      className={cn(
        "relative flex w-full flex-col overflow-hidden rounded-2xl border-3 border-foreground text-left transition-[transform,box-shadow] duration-200 motion-reduce:transition-none",
        "outline-none focus-visible:ring-4 focus-visible:ring-foreground/40",
        chosen ? "bg-pick shadow-[7px_7px_0_var(--color-foreground)]" : "bg-card",
        !faded && TILTS[index % TILTS.length],
        faded ? "shadow-hard-sm" : !chosen && "shadow-hard",
        !disabled && "cursor-pointer hover:-translate-y-0.5 hover:shadow-[7px_7px_0_var(--color-foreground)] active:translate-y-0 active:shadow-hard-sm",
      )}
    >
      {/* The picture (or a colored panel with the text), with the result bar over it. */}
      <span className={cn("relative min-h-0 flex-1 overflow-hidden", !hasImage && TINTS[index % TINTS.length])}>
        {hasImage &&
          (option.imageUrl ? (
            // Signed, short-lived Supabase URL of an already-shrunk image; next/image's optimizer
            // would only add a second copy.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={option.imageUrl}
              alt=""
              className={cn(
                "absolute inset-0 size-full object-cover transition-[filter] duration-500 motion-reduce:transition-none",
                faded && "grayscale",
              )}
            />
          ) : (
            <span className="absolute inset-0 flex items-center justify-center bg-muted text-sm font-medium">
              Picture unavailable
            </span>
          ))}

        {/* Result bar: sweeps across the card to the option's share of the votes. */}
        <span
          aria-hidden="true"
          className={cn(
            "absolute inset-y-0 left-0 border-foreground transition-[width] duration-900 ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none",
            chosen ? "bg-pick/85" : hasImage ? "bg-foreground/50" : "bg-foreground/15",
            result && result.percent > 0 && result.percent < 100 && "border-r-3",
          )}
          style={{ width: `${result?.percent ?? 0}%` }}
        />

        {!hasImage && (
          <span className="relative flex size-full items-center justify-center p-4 text-center">
            {/* Once the result bar is drawn, the text sits on a white label so the bar can't cut through it. */}
            <span
              className={cn(
                "font-heading text-3xl font-extrabold break-words sm:text-4xl",
                result && "rounded-xl border-3 border-foreground bg-card px-3 py-0.5 text-2xl shadow-hard-sm sm:text-3xl",
              )}
            >
              {option.label}
            </span>
          </span>
        )}

        {crowdPick && (
          <span className="absolute top-3 left-3 -rotate-3 rounded-lg bg-foreground px-2.5 py-1 text-xs font-extrabold tracking-widest text-background">
            CROWD PICK
          </span>
        )}
        {result && (
          <span
            className="absolute top-3 right-3 rotate-3 rounded-xl border-3 border-foreground bg-card px-3 font-heading text-3xl leading-tight font-extrabold tabular-nums animate-in duration-500 zoom-in-150 fade-in motion-reduce:animate-none sm:text-4xl"
            data-testid="option-result"
          >
            {result.percent}%
          </span>
        )}
        {chosen && !(hasImage && option.label) && (
          <span className="absolute bottom-3 left-3 rounded-lg bg-foreground px-2.5 py-1 text-xs font-bold tracking-wide text-background uppercase">
            Your pick
          </span>
        )}
      </span>

      {/* Label strip under a picture. */}
      {hasImage && option.label && (
        <span className="flex shrink-0 items-center justify-between gap-2 border-t-3 border-foreground px-4 py-2.5">
          <span className="truncate font-heading text-xl font-extrabold">{option.label}</span>
          {chosen && <span className="shrink-0 text-xs font-bold tracking-wide uppercase">Your pick</span>}
        </span>
      )}
    </button>
  );
}
