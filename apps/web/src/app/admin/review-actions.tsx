"use client";

import type { ModerationAction, PollView } from "@this-or-this/shared";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { moderateAction } from "@/app/actions/moderation";
import { Button } from "@/components/ui/button";

interface Props {
  pollId: string;
  creatorId: string;
  status: PollView["status"];
  creatorBanned: boolean;
}

/** Keep / Remove / Ban buttons for one poll in the review queue. Banning asks for a second click. */
export function ReviewActions({ pollId, creatorId, status, creatorBanned }: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [confirmBan, setConfirmBan] = useState(false);

  function run(action: ModerationAction) {
    setError(null);
    startTransition(async () => {
      const result = await moderateAction({ action, pollId, creatorId });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      // Reload the queue: this poll leaves it (its reports are closed).
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-2">
      {confirmBan ? (
        <div className="flex flex-col gap-3 rounded-xl border-2 border-foreground p-3" data-testid="confirm-ban">
          <p className="text-sm font-medium">
            Ban this account? It won&apos;t be able to post, upload, vote or report, and all of its polls will be
            removed.
          </p>
          <div className="flex gap-3">
            <Button variant="outline" className="flex-1" onClick={() => setConfirmBan(false)} disabled={pending}>
              Cancel
            </Button>
            <Button className="flex-1 border-foreground bg-destructive text-white hover:bg-destructive/90" onClick={() => run("ban")} disabled={pending}>
              {pending ? "Banning…" : "Yes, ban"}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-3">
          <Button size="lg" variant="outline" className="flex-1" onClick={() => run("keep")} disabled={pending}>
            {status === "active" ? "Keep (dismiss reports)" : "Keep (put back up)"}
          </Button>
          {status !== "removed" && (
            <Button size="lg" className="flex-1" onClick={() => run("remove")} disabled={pending}>
              Remove
            </Button>
          )}
          {!creatorBanned && (
            <Button size="lg" className="flex-1 border-foreground bg-destructive text-white hover:bg-destructive/90" onClick={() => setConfirmBan(true)} disabled={pending}>
              Remove + ban creator
            </Button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
