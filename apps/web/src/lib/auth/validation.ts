import { z } from "zod";

/** Must match auth.email.otp_length in supabase/config.jsonc (the hosted project uses 8). */
export const OTP_LENGTH = 8;

export const EmailInput = z
  .string({ error: "Enter your email address" })
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: "Enter a valid email address" }).max(254));

// Accept any length Supabase supports (6-10) so a config change can't lock people out.
export const CodeInput = z
  .string({ error: "Enter the code from your email" })
  .trim()
  .regex(/^\d{6,10}$/, { error: "Enter the code from your email" });

/** "signin" = normal email-code sign-in/sign-up. "upgrade" = guest adding an email to keep their votes. */
export const AuthMode = z.enum(["signin", "upgrade"]);
export type AuthMode = z.infer<typeof AuthMode>;

/**
 * Only allow redirects to paths on this site, never to another domain ("//evil.com",
 * "/\\evil.com", "https://evil.com"). Anything suspicious falls back to "/".
 */
export function safeRedirectPath(next: unknown): string {
  if (typeof next !== "string") return "/";
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return "/";
  if (/[\u0000-\u001f\\]/.test(next)) return "/";
  return next;
}
