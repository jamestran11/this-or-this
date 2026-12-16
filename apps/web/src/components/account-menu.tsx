import Link from "next/link";
import { signOut } from "@/app/sign-in/actions";
import { Button, buttonVariants } from "@/components/ui/button";
import { getViewer } from "@/lib/auth/viewer";

/** Top-right account area: sign-in link, guest status, or the signed-in email + sign out. */
export async function AccountMenu() {
  const viewer = await getViewer();

  if (viewer.kind === "member") {
    return (
      <div className="flex items-center gap-3 text-sm" data-testid="account-menu" data-viewer="member">
        <Link href="/polls/new" className={buttonVariants({ size: "sm" })}>
          New poll
        </Link>
        <Link href="/polls/mine" className={buttonVariants({ variant: "ghost", size: "sm" })}>
          My polls
        </Link>
        <span className="hidden max-w-48 truncate text-muted-foreground sm:inline" title={viewer.email ?? undefined}>
          {viewer.email ?? "Signed in"}
        </span>
        <form action={signOut}>
          <Button type="submit" variant="outline" size="sm">
            Sign out
          </Button>
        </form>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-3 text-sm" data-testid="account-menu" data-viewer={viewer.kind}>
      {viewer.kind === "guest" && <span className="text-muted-foreground">Voting as guest</span>}
      <Link href="/sign-in" className={buttonVariants({ variant: viewer.kind === "guest" ? "default" : "outline", size: "sm" })}>
        {viewer.kind === "guest" ? "Create account" : "Sign in"}
      </Link>
    </div>
  );
}
