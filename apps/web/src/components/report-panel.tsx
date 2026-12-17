"use client";

import { MAX_REPORT_NOTE, REPORT_REASONS, ReportInput, type ReportReason } from "@this-or-this/shared";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "cn";

interface Props {
  pollId: string;
  pending: boolean;
  /** An error from sending the report, shown under the form. */
  error: string | null;
  onSubmit: (input: { pollId: string; reason: ReportReason; note?: string }) => void;
  onCancel: () => void;
}

/** "Why are you reporting this poll?": a reason (required) and an optional note. */
export function ReportPanel({ pollId, pending, error, onSubmit, onCancel }: Props) {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const noteId = useId();

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const parsed = ReportInput.safeParse({ pollId, reason, note });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? "Check the report and try again.");
      return;
    }
    setFormError(null);
    onSubmit({ pollId, reason: parsed.data.reason, note: parsed.data.note });
  }

  const shownError = formError ?? error;

  return (
    <form
      onSubmit={submit}
      className="flex w-full flex-col gap-4 rounded-2xl border-3 border-foreground bg-card p-5 shadow-hard md:max-w-2xl"
      data-testid="report-panel"
    >
      <fieldset className="flex flex-col gap-2" disabled={pending}>
        <legend className="mb-1 font-heading text-2xl font-extrabold">Why are you reporting this poll?</legend>
        {REPORT_REASONS.map((r) => (
          <label
            key={r.value}
            className={cn(
              "flex cursor-pointer items-center gap-3 rounded-xl border-2 border-foreground px-4 py-3 text-base font-medium transition-colors",
              reason === r.value ? "bg-foreground text-background" : "bg-card hover:bg-muted",
            )}
          >
            <input
              type="radio"
              name="reason"
              value={r.value}
              checked={reason === r.value}
              onChange={() => setReason(r.value)}
              className="size-4 accent-current"
            />
            {r.label}
          </label>
        ))}
      </fieldset>

      <div className="flex flex-col gap-1.5">
        <label htmlFor={noteId} className="text-sm font-semibold">
          Anything else we should know? <span className="font-normal">(optional)</span>
        </label>
        <textarea
          id={noteId}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={MAX_REPORT_NOTE}
          rows={2}
          disabled={pending}
          className="resize-none rounded-xl border-2 border-foreground bg-card px-3 py-2 text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        />
      </div>

      {shownError && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {shownError}
        </p>
      )}

      <div className="flex gap-3">
        <Button type="button" size="lg" variant="outline" className="flex-1" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" size="lg" className="flex-1" disabled={pending}>
          {pending ? "Sending…" : "Send report"}
        </Button>
      </div>
      <p className="text-sm">
        Moderators review reported polls. A poll reported by several people is hidden until they do.
      </p>
    </form>
  );
}
