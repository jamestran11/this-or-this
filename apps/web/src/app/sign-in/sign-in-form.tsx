"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { Label } from "@/components/ui/label";
import { OTP_LENGTH } from "@/lib/auth/validation";
import { signInAction, type SignInState } from "./actions";

const initialState: SignInState = { step: "email" };

export function SignInForm({ next, isGuest }: { next: string; isGuest: boolean }) {
  const [state, formAction, pending] = useActionState(signInAction, initialState);

  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle>
          <h1 className="text-2xl">
            {state.step === "code" ? "Check your email" : isGuest ? "Create your account" : "Sign in"}
          </h1>
        </CardTitle>
        <CardDescription>
          {state.step === "code" ? (
            <>
              We sent a code to <strong className="text-foreground">{state.email}</strong>.
            </>
          ) : isGuest ? (
            "Add your email to post polls. Your votes so far stay with your account."
          ) : (
            "Enter your email and we'll send you a sign-in code. New here? This creates your account."
          )}
        </CardDescription>
      </CardHeader>

      <CardContent>
        <form action={formAction} className="flex flex-col gap-4" noValidate>
          <input type="hidden" name="next" value={next} />

          {state.step === "email" ? (
            <>
              <div className="flex flex-col gap-2">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  required
                  autoFocus
                  defaultValue={state.email}
                  aria-invalid={!!state.error}
                  aria-describedby={state.error ? "form-error" : undefined}
                />
              </div>
              <FormMessages state={state} />
              <Button type="submit" name="intent" value="send" size="lg" disabled={pending}>
                {pending ? "Sending…" : "Send code"}
              </Button>
            </>
          ) : (
            <>
              <input type="hidden" name="email" value={state.email} />
              <input type="hidden" name="mode" value={state.mode} />
              {state.guestVotesNotCarried && (
                <p className="rounded-lg border-2 border-foreground bg-muted p-3 text-sm font-medium">
                  This email already has an account. Signing in will switch to it; votes you made as a guest on this
                  device won&apos;t move over.
                </p>
              )}
              <div className="flex flex-col gap-2">
                <Label htmlFor="code">Code</Label>
                <InputOTP
                  id="code"
                  name="code"
                  maxLength={OTP_LENGTH}
                  inputMode="numeric"
                  pattern="^[0-9]+$"
                  autoComplete="one-time-code"
                  autoFocus
                  aria-invalid={!!state.error}
                  aria-describedby={state.error ? "form-error" : undefined}
                >
                  <InputOTPGroup>
                    {Array.from({ length: OTP_LENGTH }, (_, i) => (
                      <InputOTPSlot key={i} index={i} className="size-9 text-lg font-bold" />
                    ))}
                  </InputOTPGroup>
                </InputOTP>
              </div>
              <FormMessages state={state} />
              <Button type="submit" name="intent" value="verify" size="lg" disabled={pending}>
                {pending ? "Checking…" : "Continue"}
              </Button>
              <div className="flex justify-between">
                <Button type="submit" name="intent" value="restart" variant="link" size="sm" disabled={pending} className="px-0">
                  Use a different email
                </Button>
                <Button type="submit" name="intent" value="resend" variant="link" size="sm" disabled={pending} className="px-0">
                  Send a new code
                </Button>
              </div>
            </>
          )}
        </form>
      </CardContent>
    </Card>
  );
}

function FormMessages({ state }: { state: SignInState }) {
  return (
    <>
      {state.error && (
        <p id="form-error" role="alert" className="text-sm font-medium text-destructive">
          {state.error}
        </p>
      )}
      {state.step === "code" && state.notice && !state.error && (
        <p role="status" className="text-sm text-muted-foreground">
          {state.notice}
        </p>
      )}
    </>
  );
}
