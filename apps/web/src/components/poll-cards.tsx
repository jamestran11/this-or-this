import type { OptionResultView, PollOptionView } from "@this-or-this/shared";
import { cn } from "cn";

/*
 * The "sticker" option cards of the voting screen, shared with the New poll preview.
 */

/** Shown for polls posted without a title. */
export { UNTITLED } from "@/lib/poll-text";

/**
 * Card backgrounds for options without a picture, and the card tilts, by position.
 * Ink text on each tint is at least 7:1.
 */
const TINTS = ["bg-[#ff8a65]", "bg-[#7ed6a7]", "bg-[#8fb3ff]", "bg-[#c9a7ff]"];
const TILTS = ["-rotate-1", "rotate-1", "-rotate-[0.6deg]", "rotate-[0.6deg]"];

/**
 * Grid per number of options. "responsive": phones stack 2-3 options (2x2 for 4), wider screens
 * put them side by side. "stacked": always the phone layout (used by the narrow preview).
 * Rows have a minimum height so pictures stay big enough to judge.
 */
const GRID = {
  responsive: {
    2: "grid-rows-[repeat(2,minmax(11rem,1fr))] md:grid-cols-2 md:grid-rows-1",
    3: "grid-rows-[repeat(3,minmax(8.5rem,1fr))] md:grid-cols-3 md:grid-rows-1",
    4: "grid-cols-2 grid-rows-[repeat(2,minmax(11rem,1fr))] md:grid-cols-4 md:grid-rows-1",
  },
  stacked: {
    2: "grid-rows-2",
    3: "grid-rows-3",
    4: "grid-cols-2 grid-rows-2",
  },
} as const;

/** The grid of option cards, with a VS badge between two options until there are results. */
export function PollCardGrid({
  count,
  layout = "responsive",
  showVs,
  className,
  children,
}: {
  count: number;
  layout?: keyof typeof GRID;
  showVs: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const grid = GRID[layout];
  return (
    <ul className={cn("relative grid gap-4", grid[count as keyof typeof grid] ?? grid[2], className)}>
      {children}
      {count === 2 && showVs && (
        <li
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-1/2 flex size-14 -translate-x-1/2 -translate-y-1/2 -rotate-6 items-center justify-center rounded-full bg-foreground font-heading text-xl font-extrabold text-background"
        >
          VS
        </li>
      )}
    </ul>
  );
}

export function OptionCard({
  option,
  index,
  chosen = false,
  voted = false,
  crowdPick = false,
  result = null,
  disabled,
  onVote,
}: {
  option: PollOptionView;
  index: number;
  chosen?: boolean;
  voted?: boolean;
  crowdPick?: boolean;
  result?: OptionResultView | null;
  disabled: boolean;
  onVote?: () => void;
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
            // A signed, short-lived Supabase URL (or a local preview) of an already-shrunk image;
            // next/image's optimizer would only add a second copy.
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
