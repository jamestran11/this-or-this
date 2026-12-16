/**
 * Friendly messages for Supabase Auth errors. Never show raw server errors to users;
 * unknown errors get a generic message (and are logged on the server).
 */
const MESSAGES: Record<string, string> = {
  over_email_send_rate_limit: "Too many emails sent. Please wait a minute and try again.",
  over_request_rate_limit: "Too many attempts. Please wait a few minutes and try again.",
  otp_expired: "That code is wrong or has expired. Check the email or send a new code.",
  email_address_invalid: "That email address can't receive mail. Try another one.",
  email_address_not_authorized:
    "This app can't send email to that address yet (the email service isn't set up for public use).",
  signup_disabled: "New sign-ups are turned off right now.",
  email_provider_disabled: "Email sign-in is turned off right now.",
  otp_disabled: "Email codes are turned off right now.",
  user_banned: "This account has been suspended.",
  validation_failed: "Please check what you entered and try again.",
};

export const GENERIC_AUTH_ERROR = "Something went wrong. Please try again.";

export function authErrorMessage(error: { code?: string; message?: string } | null | undefined): string {
  if (!error) return GENERIC_AUTH_ERROR;
  if (error.code && error.code in MESSAGES) return MESSAGES[error.code]!;
  console.error("Unhandled auth error", error.code, error.message);
  return GENERIC_AUTH_ERROR;
}
