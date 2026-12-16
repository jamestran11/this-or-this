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
    <main className="flex flex-1 items-center justify-center p-6">
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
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
