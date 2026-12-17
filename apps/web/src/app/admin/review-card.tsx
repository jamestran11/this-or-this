import { REPORT_REASONS, type PollView, type ReviewItemView } from "@this-or-this/shared";
import Link from "next/link";
import { UNTITLED } from "@/components/poll-cards";
import { cn } from "cn";
import { ReviewActions } from "./review-actions";

/** One poll in the moderators' review queue: what it is, why it was reported, and the actions. */

const REASON_LABELS = new Map<string, string>(REPORT_REASONS.map((r) => [r.value, r.label]));
const STATUS_LABELS = {
  hidden: "Hidden, waiting for review",
  active: "Live",
  removed: "Removed",
} as const;
const dates = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });

export function ReviewCard({ item, poll }: { item: ReviewItemView; poll: PollView | null }) {
  return (
    <li
      className="flex flex-col gap-4 rounded-2xl border-3 border-foreground bg-card p-5 shadow-hard"
      data-testid="review-item"
      data-poll-id={item.pollId}
    >
      <div className="flex flex-wrap items-center gap-2 text-xs font-bold tracking-wide uppercase">
        <span
          className={cn(
            "rounded-lg border-2 border-foreground px-2 py-0.5",
            item.status === "hidden" && "bg-pick",
            item.status === "removed" && "bg-foreground text-background",
          )}
        >
          {STATUS_LABELS[item.status]}
        </span>
        {item.keptAt && <span className="rounded-lg border-2 border-foreground px-2 py-0.5">Kept before</span>}
        {item.creatorBanned && (
          <span className="rounded-lg border-2 border-foreground bg-foreground px-2 py-0.5 text-background">
            Creator banned
          </span>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <h2 className="text-2xl leading-tight font-extrabold">
          <Link href={`/polls/${item.pollId}`} className="underline-offset-4 hover:underline">
            {item.title ?? UNTITLED}
          </Link>
        </h2>
        <p className="text-sm">
          Posted {dates.format(new Date(item.createdAt))} · {item.totalVotes} {item.totalVotes === 1 ? "vote" : "votes"}
        </p>
      </div>

      {poll ? (
        <ul className={cn("grid items-start gap-3", poll.options.length === 2 ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-4")}>
          {poll.options.map((option) => (
            <li key={option.id} className="flex flex-col overflow-hidden rounded-xl border-2 border-foreground">
              {option.imagePath && (
                <div className="relative aspect-square bg-muted">
                  {option.imageUrl ? (
                    // A signed, short-lived Supabase URL of an already-shrunk image.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={option.imageUrl} alt="" className="absolute inset-0 size-full object-cover" />
                  ) : (
                    <span className="absolute inset-0 flex items-center justify-center text-xs font-medium">
                      Picture unavailable
                    </span>
                  )}
                </div>
              )}
              {option.label && (
                <p className={cn("px-3 py-2 font-semibold break-words", option.imagePath && "border-t-2 border-foreground")}>
                  {option.label}
                </p>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm font-medium">Couldn&apos;t load this poll&apos;s options.</p>
      )}

      <div className="flex flex-col gap-2 rounded-xl bg-muted p-3 text-sm">
        <p className="font-bold">
          {item.openReports === 0
            ? "No open reports"
            : `${item.openReports} open ${item.openReports === 1 ? "report" : "reports"}`}
          {item.lastReportedAt && <span className="font-normal"> · last {dates.format(new Date(item.lastReportedAt))}</span>}
        </p>
        {item.reasons.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {item.reasons.map((r) => (
              <li key={r.reason} className="rounded-lg border-2 border-foreground bg-card px-2 py-0.5 font-medium">
                {REASON_LABELS.get(r.reason) ?? r.reason} × {r.count}
              </li>
            ))}
          </ul>
        )}
        {item.notes.length > 0 && (
          <ul className="flex flex-col gap-1">
            {item.notes.map((note, i) => (
              <li key={i} className="border-l-3 border-foreground pl-2 break-words">
                “{note}”
              </li>
            ))}
          </ul>
        )}
      </div>

      <ReviewActions
        pollId={item.pollId}
        creatorId={item.creatorId}
        status={item.status}
        creatorBanned={item.creatorBanned}
      />
    </li>
  );
}
