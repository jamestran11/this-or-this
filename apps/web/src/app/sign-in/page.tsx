import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { safeRedirectPath } from "@/lib/auth/validation";
import { getViewer } from "@/lib/auth/viewer";
import { readSupabaseEnv } from "@/lib/env";
import { SignInForm } from "./sign-in-form";

export const metadata: Metadata = { title: "Sign in · ThisOrThis" };

export default function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  return (
    // Near the top on phones (where the keyboard covers the lower half), centered on big screens.
    <main className="flex flex-1 items-start justify-center px-4 pt-6 pb-10 sm:items-center sm:px-6 sm:pb-24">
      <Suspense fallback={<p className="text-sm font-medium">Loading…</p>}>
        <SignInContent searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function SignInContent({ searchParams }: Pick<PageProps<"/sign-in">, "searchParams">) {
  const { next } = await searchParams;
  const nextPath = safeRedirectPath(next);

  const env = readSupabaseEnv();
  if (!env.ok) {
    return (
      <p role="alert" className="max-w-sm text-center text-sm text-destructive">
        {env.error}
      </p>
    );
  }

  const viewer = await getViewer();
  if (viewer.kind === "member") redirect(nextPath);

  return <SignInForm next={nextPath} isGuest={viewer.kind === "guest"} />;
}
