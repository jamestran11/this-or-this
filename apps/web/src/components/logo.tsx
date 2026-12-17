import Link from "next/link";

/** The "THIS or THIS" wordmark, linking home. */
export function Logo() {
  return (
    <Link
      href="/"
      aria-label="ThisOrThis home"
      className="font-heading text-xl font-extrabold tracking-tight whitespace-nowrap outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:text-2xl"
    >
      THIS
      <span aria-hidden="true" className="mx-1 inline-block -rotate-6 rounded-md bg-foreground px-1.5 text-background">
        or
      </span>
      THIS
    </Link>
  );
}
