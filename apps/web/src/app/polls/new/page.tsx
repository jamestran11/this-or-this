import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getViewer } from "@/lib/auth/viewer";
import { CreatePollForm } from "./create-poll-form";

export const metadata: Metadata = { title: "New poll · ThisOrThis" };

export default function NewPollPage() {
  return (
    <main className="flex flex-1 justify-center p-6">
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <NewPollContent />
      </Suspense>
    </main>
  );
}

/** Only full accounts can post (the database enforces this too). Others go to sign-in first. */
async function NewPollContent() {
  const viewer = await getViewer();
  if (viewer.kind !== "member") redirect("/sign-in?next=/polls/new");
  return <CreatePollForm userId={viewer.id} />;
}
