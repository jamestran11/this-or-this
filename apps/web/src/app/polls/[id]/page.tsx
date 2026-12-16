import { getPoll, type PollOptionView } from "@this-or-this/shared";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Poll · ThisOrThis" };

/** Shows one poll and its options. (Voting comes in step 5, results in step 6.) */
export default function PollPage({ params }: PageProps<"/polls/[id]">) {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 p-6">
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading poll…</p>}>
        <PollContent params={params} />
      </Suspense>
    </main>
  );
}

async function PollContent({ params }: Pick<PageProps<"/polls/[id]">, "params">) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();

  const supabase = await createClient();
  const result = await getPoll(supabase, id);
  if (!result.ok) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {result.error}
      </p>
    );
  }
  const poll = result.value;
  if (!poll) notFound();

  return (
    <>
      <h1 className="text-2xl font-bold tracking-tight">{poll.title ?? "Which one?"}</h1>
      {poll.status !== "active" && (
        <p role="status" className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
          This poll has been hidden by moderators. Only you can see it.
        </p>
      )}
      <ul className={`grid gap-4 ${poll.options.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
        {poll.options.map((option) => (
          <OptionCard key={option.id} option={option} />
        ))}
      </ul>
    </>
  );
}

function OptionCard({ option }: { option: PollOptionView }) {
  return (
    <li className="flex flex-col overflow-hidden rounded-xl ring-1 ring-foreground/10" data-testid="poll-option">
      {option.imagePath &&
        (option.imageUrl ? (
          // Signed, short-lived Supabase URL of an already-shrunk image; next/image's optimizer
          // would only add a second copy. Width/height are unknown, so reserve a square.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={option.imageUrl}
            alt={option.label ?? `Option ${option.position}`}
            className="aspect-square w-full bg-muted object-contain"
          />
        ) : (
          <div className="flex aspect-square items-center justify-center bg-muted text-sm text-muted-foreground">
            Picture unavailable
          </div>
        ))}
      {option.label && <p className="p-4 text-center text-lg font-medium">{option.label}</p>}
    </li>
  );
}
