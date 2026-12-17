import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

/** Shown for unknown URLs and for notFound() (e.g. a poll link that doesn't exist or was removed). */
export default function NotFound() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-5 p-6 pb-24 text-center">
      <p aria-hidden="true" className="-rotate-3 rounded-2xl border-3 border-foreground bg-card px-5 py-1 font-heading text-6xl font-extrabold shadow-hard">
        404
      </p>
      <h1 className="text-3xl font-extrabold tracking-tight">Neither this nor that</h1>
      <p className="text-base">This page or poll could not be found. It may have been removed, or the link is mistyped.</p>
      <Link href="/" className={buttonVariants({ size: "lg" })}>
        Vote on polls
      </Link>
    </main>
  );
}
