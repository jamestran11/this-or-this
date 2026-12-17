"use client";

import { ListIcon, LogOutIcon, ShieldIcon, UserIcon } from "lucide-react";
import Link from "next/link";
import { signOut } from "@/app/sign-in/actions";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuLinkItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/** The signed-in member's account menu: My polls (and Review for moderators), who you are, and Sign out. */
export function MemberMenu({ email, isAdmin }: { email: string | null; isAdmin: boolean }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label="Account menu" className={buttonVariants({ variant: "outline", size: "icon-sm" })}>
        <UserIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="truncate">{email ?? "Signed in"}</DropdownMenuLabel>
          <DropdownMenuLinkItem render={<Link href="/polls/mine" />} closeOnClick className="py-2">
            <ListIcon />
            My polls
          </DropdownMenuLinkItem>
          {isAdmin && (
            <DropdownMenuLinkItem render={<Link href="/admin" />} closeOnClick className="py-2">
              <ShieldIcon />
              Review reports
            </DropdownMenuLinkItem>
          )}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        {/* A real form, so signing out also works before the page's JavaScript has loaded. */}
        <form action={signOut}>
          <DropdownMenuItem nativeButton render={<button type="submit" className="w-full" />} className="py-2">
            <LogOutIcon />
            Sign out
          </DropdownMenuItem>
        </form>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
