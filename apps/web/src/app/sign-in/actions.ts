"use server";

import { redirect } from "next/navigation";
import { authErrorMessage } from "@/lib/auth/errors";
import { AuthMode, CodeInput, EmailInput, safeRedirectPath } from "@/lib/auth/validation";
import { createClient } from "@/lib/supabase/server";

export type SignInState =
  | { step: "email"; error?: string; email?: string }
  | {
      step: "code";
      email: string;
      mode: AuthMode;
      /** True when a guest used an email that already has an account: their guest votes stay behind. */
      guestVotesNotCarried?: boolean;
      error?: string;
      notice?: string;
    };

/** The sign-in form's single action. The submit button's `intent` says what to do. */
export async function signInAction(prev: SignInState, formData: FormData): Promise<SignInState> {
  switch (formData.get("intent")) {
    case "send":
      return sendCode(formData);
    case "verify":
      return verifyCode(prev, formData);
    case "restart":
      return { step: "email", email: prev.step === "code" ? prev.email : undefined };
    case "resend": {
      const state = await sendCode(formData);
      if (state.step === "code") {
        return {
          ...state,
          guestVotesNotCarried: state.guestVotesNotCarried || (prev.step === "code" && !!prev.guestVotesNotCarried),
          notice: "We sent a new code.",
        };
      }
      return state;
    }
    default:
      return { step: "email", error: "Something went wrong. Please start again." };
  }
}

/**
 * Step 1: send a one-time code to the email.
 *
 * - Guests (anonymous accounts) get the email ADDED to their existing account ("upgrade"),
 *   so their user id, and therefore their votes, stay the same.
 * - If that email already belongs to an account, we sign into that account instead.
 *   The guest's votes can't be merged into it.
 * - Everyone else gets a normal sign-in code (creating the account if it's new).
 */
async function sendCode(formData: FormData): Promise<SignInState> {
  const parsed = EmailInput.safeParse(formData.get("email"));
  if (!parsed.success) {
    return { step: "email", error: parsed.error.issues[0]?.message, email: String(formData.get("email") ?? "") };
  }
  const email = parsed.data;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  let guestVotesNotCarried = false;
  if (user?.is_anonymous) {
    const { error } = await supabase.auth.updateUser({ email });
    if (!error) return { step: "code", email, mode: "upgrade" };
    if (error.code !== "email_exists") return { step: "email", email, error: authErrorMessage(error) };
    guestVotesNotCarried = true;
  }

  const { error } = await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
  if (error) return { step: "email", email, error: authErrorMessage(error) };

  return { step: "code", email, mode: "signin", guestVotesNotCarried };
}

/** Step 2: check the code. On success the session cookie is set and we leave the page. */
async function verifyCode(prev: SignInState, formData: FormData): Promise<SignInState> {
  const email = EmailInput.safeParse(formData.get("email"));
  const mode = AuthMode.safeParse(formData.get("mode"));
  if (!email.success || !mode.success) {
    return { step: "email", error: "Something went wrong. Please start again." };
  }

  const back: SignInState = {
    step: "code",
    email: email.data,
    mode: mode.data,
    guestVotesNotCarried: prev.step === "code" ? prev.guestVotesNotCarried : false,
  };

  const code = CodeInput.safeParse(formData.get("code"));
  if (!code.success) return { ...back, error: code.error.issues[0]?.message };

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({
    email: email.data,
    token: code.data,
    type: mode.data === "upgrade" ? "email_change" : "email",
  });
  if (error) return { ...back, error: authErrorMessage(error) };

  redirect(safeRedirectPath(formData.get("next")));
}

/** Signs a full account out. Guests have no sign-out (it would orphan their votes). */
export async function signOut() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user && !user.is_anonymous) {
    await supabase.auth.signOut();
  }
  redirect("/");
}
