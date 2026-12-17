import { z } from "zod";
import type { Database } from "./database.types";

/**
 * Input rules for reporting a poll. These mirror report_poll() in the database so apps can show
 * friendly errors first. The database is still the authority (once per poll, not your own, max
 * 20 a day, 3 open reports hide the poll until a moderator reviews it).
 */
export type ReportReason = Database["public"]["Enums"]["report_reason"];

export const MAX_REPORT_NOTE = 500;

/** Every reason, in the order apps list them, with the words people see. */
export const REPORT_REASONS = [
  { value: "sexual", label: "Nudity or sexual content" },
  { value: "violent", label: "Violence or gore" },
  { value: "hateful", label: "Hate or harassment" },
  { value: "spam", label: "Spam or scam" },
  { value: "other", label: "Something else" },
] as const satisfies ReadonlyArray<{ value: ReportReason; label: string }>;

const REASON_VALUES = REPORT_REASONS.map((r) => r.value) as [ReportReason, ...ReportReason[]];

export const ReportInput = z.object({
  pollId: z.uuid(),
  reason: z.enum(REASON_VALUES, { error: "Pick a reason." }),
  note: z
    .string()
    .trim()
    .max(MAX_REPORT_NOTE, { error: `Keep the note under ${MAX_REPORT_NOTE} characters.` })
    .transform((s) => (s === "" ? undefined : s))
    .optional(),
});

export type ReportInput = z.input<typeof ReportInput>;
