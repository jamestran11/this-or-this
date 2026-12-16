import { z } from "zod";
import { PollImagePath } from "./images";

/**
 * Input rules for creating a poll. These mirror the database rules in create_poll()
 * so forms can show friendly errors before submitting. The database is still the authority.
 */
export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 4;
export const MAX_TAGS = 10;

const trimmedOrUndefined = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((s) => (s === "" ? undefined : s))
    .optional();

export const PollOptionInput = z
  .object({
    label: trimmedOrUndefined(120),
    // Storage path returned by uploadPollImage(). Empty means "no image".
    image_path: z
      .string()
      .trim()
      .transform((s) => (s === "" ? undefined : s))
      .pipe(PollImagePath.optional())
      .optional(),
  })
  .refine((o) => o.label !== undefined || o.image_path !== undefined, {
    message: "Each option needs text or an image",
  });
export type PollOptionInput = z.infer<typeof PollOptionInput>;

export const CreatePollInput = z
  .object({
    title: trimmedOrUndefined(140),
    category: trimmedOrUndefined(40),
    tags: z.array(z.string().trim().toLowerCase().max(30)).max(MAX_TAGS).default([]),
    options: z
      .array(PollOptionInput)
      .min(MIN_OPTIONS, `A poll needs at least ${MIN_OPTIONS} options`)
      .max(MAX_OPTIONS, `A poll can have at most ${MAX_OPTIONS} options`),
  })
  .refine(
    (poll) => {
      const textOnly = poll.options
        .filter((o) => o.image_path === undefined && o.label !== undefined)
        .map((o) => o.label!.toLowerCase());
      return new Set(textOnly).size === textOnly.length;
    },
    { message: "Options must be different from each other", path: ["options"] },
  )
  .refine(
    (poll) => {
      const images = poll.options.flatMap((o) => (o.image_path === undefined ? [] : [o.image_path]));
      return new Set(images).size === images.length;
    },
    { message: "Each image can be used only once per poll", path: ["options"] },
  );
export type CreatePollInput = z.infer<typeof CreatePollInput>;
