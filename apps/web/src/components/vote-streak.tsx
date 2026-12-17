"use client";

import { countMyVotesSince } from "@this-or-this/shared";
import { ZapIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { VOTED_EVENT } from "@/lib/vote-events";

/**
 * "3 today" (with a bolt icon): how many votes the viewer cast since their local midnight. Counted in the
 * browser because only the browser knows the viewer's time zone. Hidden at 0.
 */
export function VoteStreak() {
  const [count, setCount] = useState(0);

  useEffect(() => {
    const supabase = createClient();
    let active = true;
    let latest = 0;

    // Re-count after each vote rather than adding 1, so the number always matches the database
    // (e.g. a vote on a poll you'd already voted on doesn't count twice).
    async function load() {
      const request = ++latest;
      const midnight = new Date();
      midnight.setHours(0, 0, 0, 0);
      const result = await countMyVotesSince(supabase, midnight);
      if (active && request === latest && result.ok) setCount(result.value);
    }

    void load();
    window.addEventListener(VOTED_EVENT, load);
    return () => {
      active = false;
      window.removeEventListener(VOTED_EVENT, load);
    };
  }, []);

  if (count === 0) return null;
  return (
    <span
      className="flex h-9 items-center gap-1 rounded-lg border-2 border-foreground bg-card px-2 text-sm font-bold tabular-nums"
      title="Your votes today"
      data-testid="vote-streak"
    >
      <ZapIcon aria-hidden="true" className="size-4" />
      <span className="sr-only">Votes today:</span>
      {count}
      <span aria-hidden="true" className="hidden sm:inline">
        today
      </span>
    </span>
  );
}
