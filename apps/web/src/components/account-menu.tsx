import { isAdmin } from "@this-or-this/shared";
import { PlusIcon } from "lucide-react";
import Link from "next/link";
import { HideOnPath } from "@/components/hide-on-path";
import { MemberMenu } from "@/components/member-menu";
import { buttonVariants } from "@/components/ui/button";
import { VoteStreak } from "@/components/vote-streak";
import { getViewer } from "@/lib/auth/viewer";
import { createClient } from "@/lib/supabase/server";

/** Top-right account area: sign-in link, guest's "Create account", or a member's New poll + menu. */
export async function AccountMenu() {
  const viewer = await getViewer();

  if (viewer.kind === "member") {
    const admin = await isAdmin(await createClient());
    return (
      <div className="flex items-center gap-2" data-testid="account-menu" data-viewer="member">
        <VoteStreak />
        <HideOnPath paths={["/polls/new"]}>
          <Link href="/polls/new" className={buttonVariants({ size: "sm" })}>
            <PlusIcon />
            New poll
          </Link>
        </HideOnPath>
        <MemberMenu email={viewer.email} isAdmin={admin} />
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 text-sm" data-testid="account-menu" data-viewer={viewer.kind}>
      {viewer.kind === "guest" && <VoteStreak />}
      <HideOnPath paths={["/sign-in"]}>
        {viewer.kind === "guest" && <span className="hidden font-medium sm:inline">Voting as guest</span>}
        <Link href="/sign-in" className={buttonVariants({ variant: viewer.kind === "guest" ? "default" : "outline", size: "sm" })}>
          {viewer.kind === "guest" ? "Create account" : "Sign in"}
        </Link>
      </HideOnPath>
    </div>
  );
}
