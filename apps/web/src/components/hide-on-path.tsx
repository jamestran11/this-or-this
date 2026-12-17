"use client";

import { usePathname } from "next/navigation";

/** Renders its children except on the given paths (e.g. no "Sign in" link on the sign-in page). */
export function HideOnPath({ paths, children }: { paths: string[]; children: React.ReactNode }) {
  const pathname = usePathname();
  return paths.includes(pathname) ? null : children;
}
