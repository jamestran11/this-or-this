"use client";

import { Trash2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { deletePollAction } from "@/app/actions/polls";
import { Button } from "@/components/ui/button";

/** "Delete poll" on the creator's own poll page. Asks once more, since it can't be undone. */
export function DeletePollButton({ pollId }: { pollId: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function remove() {
    setError(null);
    startTransition(async () => {
      const result = await deletePollAction(pollId);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.replace("/polls/mine?deleted=1");
    });
  }

  return (
    <div className="flex flex-col gap-2 md:items-end">
      {confirming ? (
        <div className="flex w-full flex-col gap-3 rounded-xl border-2 border-foreground bg-card p-3 md:max-w-md" data-testid="confirm-delete">
          <p className="text-sm font-medium">Delete this poll for good? Its votes and results are lost. This can&apos;t be undone.</p>
          <div className="flex gap-3">
            <Button variant="outline" className="flex-1" onClick={() => setConfirming(false)} disabled={pending}>
              Cancel
            </Button>
            <Button
              className="flex-1 border-foreground bg-destructive text-white hover:bg-destructive/90"
              onClick={remove}
              disabled={pending}
            >
              {pending ? "Deleting…" : "Yes, delete"}
            </Button>
          </div>
        </div>
      ) : (
        <Button variant="ghost" className="self-start md:self-end" onClick={() => setConfirming(true)}>
          <Trash2Icon aria-hidden="true" data-icon="inline-start" />
          Delete poll
        </Button>
      )}
      {error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
