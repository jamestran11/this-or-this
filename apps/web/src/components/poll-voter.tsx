"use client";

import {
  rememberSkip,
  type OptionResultView,
  type PollOptionView,
  type PollResultsView,
  type PollView,
} from "@this-or-this/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { nextPollAction, voteAction } from "@/app/actions/voting";
import { Button, buttonVariants } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { cn } from "cn";

type Mode =
  /** Home page: vote, then move on to the next poll (or skip). */
  | "feed"
  /** A single poll's page (shared link): vote, then go to the home page for more. */
  | "single";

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
}

type VoteState =
  | { status: "open" }
  | { status: "voted"; optionId: string | null; alreadyVoted: boolean };

export function PollVoter({ mode, initialPoll, initialVote, initialResults, viewerId }: Props) {
  const router = useRouter();
  const [poll, setPoll] = useState(initialPoll);
  const [vote, setVote] = useState<VoteState>(
    initialVote ? { status: "voted", optionId: initialVote, alreadyVoted: false } : { status: "open" },
  );
  const [results, setResults] = useState(initialResults);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [skipped, setSkipped] = useState<string[]>([]);
  const [userId, setUserId] = useState(viewerId);
  // Created on first use, in the browser (this component also renders once on the server).
  const supabaseRef = useRef<ReturnType<typeof createClient> | null>(null);

  /**
   * Makes sure there's a session to vote with. Visitors get a guest (anonymous) account on their
   * first vote. This runs in the browser on purpose: Supabase limits guest sign-ups per IP
   * address, and from the server every visitor would share the server's address.
   */
  async function ensureSession(): Promise<{ ok: true; created: boolean } | { ok: false; error: string }> {
    if (userId) return { ok: true, created: false };
    const supabase = (supabaseRef.current ??= createClient());
    const { data, error } = await supabase.auth.signInAnonymously();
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
      // A new guest session changes the header ("Voting as guest"): re-render server parts.
      if (session.created) router.refresh();
    });
  }

  function loadNext(skip: string[]) {
    setError(null);
    startTransition(async () => {
      const result = await nextPollAction(skip);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setPoll(result.value);
      setVote({ status: "open" });
      setResults(null);
      window.scrollTo({ top: 0 });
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
      <section className="flex flex-col items-center gap-4 py-16 text-center" data-testid="no-polls">
        <h1 className="text-2xl font-bold tracking-tight">You&apos;re all caught up</h1>
        <p className="text-muted-foreground">There are no more polls to vote on right now. Make one for others!</p>
        <Link href="/polls/new" className={buttonVariants()}>
          New poll
        </Link>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </section>
    );
  }

  const isOwnPoll = userId === poll.creatorId;
  const canVote = vote.status === "open" && !isOwnPoll && poll.status === "active";
  const resultFor = (optionId: string) => results?.options.find((r) => r.optionId === optionId) ?? null;

  return (
    <section className="flex flex-col gap-6" data-testid="poll-voter" data-poll-id={poll.id}>
      <h1 className="text-2xl font-bold tracking-tight">{poll.title ?? "Which one?"}</h1>
      {poll.status !== "active" && (
        <p role="status" className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
          This poll has been hidden by moderators. Only you can see it.
        </p>
      )}
      {isOwnPoll && (
        <p role="status" className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
          This is your poll. You can&apos;t vote on it, but you can watch the results.
        </p>
      )}

      {/* Side by side even on phones, so every choice is visible without scrolling. */}
      <ul className={cn("grid grid-cols-2 gap-3 sm:gap-4", poll.options.length === 3 && "sm:grid-cols-3")}>
        {poll.options.map((option) => (
          <li key={option.id} className="flex">
            <OptionButton
              option={option}
              chosen={vote.status === "voted" && vote.optionId === option.id}
              voted={vote.status === "voted"}
              result={resultFor(option.id)}
              disabled={!canVote || pending}
              onVote={() => castVote(option)}
            />
          </li>
        ))}
      </ul>

      <div className="flex min-h-8 flex-wrap items-center gap-3" aria-live="polite">
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {results && (
          <p className="text-sm font-medium" data-testid="results-total">
            {results.total === 0 ? "No votes yet" : `${results.total} ${results.total === 1 ? "vote" : "votes"}`}
          </p>
        )}
        {vote.status === "voted" && (
          <p role="status" className="text-sm text-muted-foreground">
            {vote.alreadyVoted ? "You'd already voted on this poll." : "Thanks for voting!"}
          </p>
        )}
        {pending && vote.status === "open" && <p className="text-sm text-muted-foreground">Saving…</p>}
        <div className="ml-auto flex gap-2">
          {mode === "feed" ? (
            vote.status === "voted" || !canVote ? (
              <Button onClick={() => loadNext(skipped)} disabled={pending}>
                Next poll
              </Button>
            ) : (
              <Button variant="outline" onClick={skip} disabled={pending}>
                Skip
              </Button>
            )
          ) : (
            <Link href="/" className={buttonVariants({ variant: vote.status === "voted" ? "default" : "outline" })}>
              {vote.status === "voted" ? "Next poll" : "More polls"}
            </Link>
          )}
        </div>
      </div>
    </section>
  );
}

function OptionButton({
  option,
  chosen,
  voted,
  result,
  disabled,
  onVote,
}: {
  option: PollOptionView;
  chosen: boolean;
  voted: boolean;
  result: OptionResultView | null;
  disabled: boolean;
  onVote: () => void;
}) {
  const name = option.label ?? `Option ${option.position}`;
  const resultText = result ? `${result.percent}%, ${result.votes} ${result.votes === 1 ? "vote" : "votes"}` : null;
  const label = [voted || result ? name : `Vote for ${name}`, chosen && "your vote", resultText]
    .filter(Boolean)
    .join(", ");

  return (
    <button
      type="button"
      onClick={onVote}
      disabled={disabled}
      aria-label={label}
      data-testid="vote-option"
      data-chosen={chosen || undefined}
      className={cn(
        "relative flex w-full flex-col overflow-hidden rounded-xl bg-card text-left ring-1 ring-foreground/10 transition",
        "outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        !disabled && "cursor-pointer hover:ring-2 hover:ring-primary/60 active:scale-[0.99]",
        chosen && "ring-3 ring-primary",
        voted && !chosen && "opacity-75",
      )}
    >
      {option.imagePath &&
        (option.imageUrl ? (
          // Signed, short-lived Supabase URL of an already-shrunk image; next/image's optimizer
          // would only add a second copy. Width/height are unknown, so reserve a square.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={option.imageUrl} alt="" className="aspect-square w-full bg-muted object-contain" />
        ) : (
          <div className="flex aspect-square items-center justify-center bg-muted text-sm text-muted-foreground">
            Picture unavailable
          </div>
        ))}
      {option.label && <span className="p-4 text-center text-lg font-medium">{option.label}</span>}

      {(result || chosen) && (
        <span className="mt-auto flex flex-col gap-1.5 border-t px-3 py-2.5" data-testid={result ? "option-result" : undefined}>
          <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            {result && <span className="text-lg font-semibold tabular-nums">{result.percent}%</span>}
            {chosen && (
              <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground">
                Your vote
              </span>
            )}
            {result && (
              <span className="ml-auto text-xs text-muted-foreground tabular-nums">
                {result.votes} {result.votes === 1 ? "vote" : "votes"}
              </span>
            )}
          </span>
          {result && (
            <span className="h-2 overflow-hidden rounded-full bg-muted">
              <span
                className={cn("block h-full rounded-full transition-[width] duration-500", chosen ? "bg-primary" : "bg-foreground/40")}
                style={{ width: `${result.percent}%` }}
              />
            </span>
          )}
        </span>
      )}
    </button>
  );
}
