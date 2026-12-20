import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import {
  IMAGE_URL_TTL_SECONDS,
  isImageContentType,
  MAX_IMAGE_BYTES,
  POLL_IMAGES_BUCKET,
  pollImagePath,
} from "./images";
import { ReportInput as ReportInputSchema, type ReportInput, type ReportReason } from "./moderation";
import { CreatePollInput } from "./poll";
import { computePollResults } from "./vote";

/**
 * Data access shared by the web and mobile apps. Each function takes a Supabase client that
 * carries the user's session, so every call runs with that user's permissions and the database
 * rules apply. These functions only make the calls convenient and turn errors into friendly
 * messages; they never decide what's allowed.
 */
export type Client = SupabaseClient<Database>;

/**
 * `code` marks failures an app handles specially:
 * - "account_missing": the session belongs to an account that no longer exists (deleted while
 *   its login was still valid). Apps start a new guest session, or ask members to sign in again.
 */
export type FailureCode = "account_missing";
export type Result<T> = { ok: true; value: T } | { ok: false; error: string; code?: FailureCode };

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const fail = <T>(error: string, code?: FailureCode): Result<T> => (code ? { ok: false, error, code } : { ok: false, error });

// ---------------------------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------------------------

export interface UploadPollImageInput {
  /** The signed-in user's id. Uploads go into this user's folder. */
  userId: string;
  /** The already-shrunk image. Web passes a Blob; React Native can pass an ArrayBuffer. */
  data: Blob | ArrayBuffer | Uint8Array;
  contentType: string;
  /** A fresh random UUID for the file name. Defaults to crypto.randomUUID(). */
  fileId?: string;
}

/** Uploads an image for a poll option. Returns its storage path, to pass to createPoll(). */
export async function uploadPollImage(client: Client, input: UploadPollImageInput): Promise<Result<string>> {
  const { userId, data, contentType } = input;
  if (!isImageContentType(contentType)) return fail("Images must be WebP or JPEG.");

  const size = data instanceof Blob ? data.size : data.byteLength;
  if (size === 0) return fail("That image is empty.");
  if (size > MAX_IMAGE_BYTES) return fail("That image is too large, even after shrinking it.");

  const fileId = input.fileId ?? randomUUID();
  let path: string;
  try {
    path = pollImagePath(userId, contentType, fileId);
  } catch {
    return fail("Something went wrong preparing the upload. Please try again.");
  }

  const { error } = await client.storage.from(POLL_IMAGES_BUCKET).upload(path, data, {
    contentType,
    upsert: false,
    // Files never change (no overwrites), so browsers may cache them for a long time.
    cacheControl: "31536000",
  });
  if (error) return fail(uploadErrorMessage(error));
  return ok(path);
}

function uploadErrorMessage(error: { message: string; status?: number; statusCode?: string }): string {
  const status = String(error.status ?? error.statusCode ?? "");
  const message = error.message.toLowerCase();
  if (status === "413" || message.includes("maximum allowed size")) return "That image is too large.";
  if (status === "415" || message.includes("mime type")) return "Images must be WebP or JPEG.";
  if (status === "403" || message.includes("row-level security")) {
    return "You can't upload this image. You need a full account, and there's a limit of 100 images per day.";
  }
  return "The image couldn't be uploaded. Check your connection and try again.";
}

function randomUUID(): string {
  const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (!cryptoApi?.randomUUID) {
    throw new Error("crypto.randomUUID() is not available here: pass fileId to uploadPollImage()");
  }
  return cryptoApi.randomUUID();
}

/**
 * Deletes the user's own images that no poll uses (e.g. ones removed from the form before
 * posting). Images used by a poll are kept by the database; that's not an error. Best effort.
 */
export async function deleteUnusedPollImages(client: Client, paths: readonly string[]): Promise<void> {
  if (paths.length === 0) return;
  await client.storage.from(POLL_IMAGES_BUCKET).remove([...paths]);
}

/**
 * Temporary links for showing images. Only images the user may see get a link (the bucket is
 * private and the database decides). Paths without a link are missing from the result.
 */
export async function getPollImageUrls(client: Client, paths: readonly string[]): Promise<Map<string, string>> {
  const urls = new Map<string, string>();
  const unique = [...new Set(paths)];
  if (unique.length === 0) return urls;

  const { data, error } = await client.storage
    .from(POLL_IMAGES_BUCKET)
    .createSignedUrls(unique, IMAGE_URL_TTL_SECONDS);
  if (error || !data) return urls;
  for (const item of data) {
    if (!item.error && item.path && item.signedUrl) urls.set(item.path, item.signedUrl);
  }
  return urls;
}

// ---------------------------------------------------------------------------------------------
// Polls
// ---------------------------------------------------------------------------------------------

/** Creates a poll through create_poll(). Returns the new poll's id. */
export async function createPoll(client: Client, input: unknown): Promise<Result<string>> {
  const parsed = CreatePollInput.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Check the poll and try again.");
  const poll = parsed.data;

  const { data, error } = await client.rpc("create_poll", {
    p_options: poll.options.map((o) => ({ label: o.label ?? null, image_path: o.image_path ?? null })),
    p_title: poll.title,
    p_category: poll.category,
    p_tags: poll.tags,
  });
  if (error) return fail(createPollErrorMessage(error));
  if (typeof data !== "string") return fail("Couldn't create the poll. Please try again.");
  return ok(data);
}

function createPollErrorMessage(error: { code?: string; message: string }): string {
  // Permission errors from Postgres itself (no session at all) aren't worded for people.
  if (error.message.startsWith("permission denied")) return "Sign in to create a poll.";
  // create_poll() raises these codes with messages written for people.
  if (error.code === "22023" || error.code === "P0001" || error.code === "42501") return error.message;
  return "Couldn't create the poll. Please try again.";
}

/**
 * Deletes the user's own poll, with its votes and reports, then its pictures (best effort: a
 * picture another of their polls still uses is kept). The database refuses other people's polls
 * and polls moderators removed.
 */
export async function deletePoll(client: Client, pollId: string): Promise<Result<null>> {
  // Read the picture paths first: once the poll is gone, its options are too.
  const options = await client.from("poll_options").select("image_path").eq("poll_id", pollId);
  if (options.error) return fail("Couldn't delete the poll. Check your connection and try again.");
  const paths = (options.data ?? []).flatMap((o) => (o.image_path ? [o.image_path] : []));

  // `select` makes the database return what it deleted: nothing means it refused (or no such poll).
  const { data, error } = await client.from("polls").delete().eq("id", pollId).select("id");
  if (error) return fail("Couldn't delete the poll. Check your connection and try again.");
  if (!data || data.length === 0) {
    return fail("This poll can't be deleted. Only its creator can delete it, and not after moderators removed it.");
  }

  try {
    await deleteUnusedPollImages(client, paths);
  } catch {
    // Leftover pictures are harmless (private, and no poll shows them); a later cleanup removes them.
  }
  return ok(null);
}

// ---------------------------------------------------------------------------------------------
// Voting
// ---------------------------------------------------------------------------------------------

/** How many skipped polls an app should remember (the database accepts up to 100). */
export const MAX_SKIPPED_POLLS = 50;

/** Adds a skipped poll to the list, keeping the most recent MAX_SKIPPED_POLLS without repeats. */
export function rememberSkip(skipped: readonly string[], pollId: string): string[] {
  return [...skipped.filter((id) => id !== pollId), pollId].slice(-MAX_SKIPPED_POLLS);
}

/**
 * The id of a random active poll the user hasn't voted on and didn't create, avoiding `skip`.
 * Once everything left has been skipped, skipped polls come back. null means nothing is left.
 * Works with or without a session.
 */
export async function getNextPollId(client: Client, skip: readonly string[] = []): Promise<Result<string | null>> {
  const recent = skip.slice(-MAX_SKIPPED_POLLS);
  const first = await client.rpc("next_poll", { p_skip: recent });
  if (first.error) return fail("Couldn't load the next poll. Please try again.");
  if (first.data || recent.length === 0) return ok(first.data ?? null);

  const again = await client.rpc("next_poll", { p_skip: [] });
  if (again.error) return fail("Couldn't load the next poll. Please try again.");
  return ok(again.data ?? null);
}

/**
 * Records the user's vote. Needs a session (apps create a guest session first if there's none).
 * Voting twice on the same poll isn't an error: votes are final, so the result says
 * `alreadyVoted` and the earlier vote stands.
 */
export async function castVote(
  client: Client,
  pollId: string,
  optionId: string,
): Promise<Result<{ alreadyVoted: boolean }>> {
  const { error } = await client.from("votes").insert({ poll_id: pollId, option_id: optionId });
  if (!error) return ok({ alreadyVoted: false });
  if (error.code === "23505") return ok({ alreadyVoted: true }); // one vote per user per poll
  if (error.code === "42501") return fail("You can't vote on this poll.");
  if (error.code === "23503") {
    // A missing row that the vote points to. The voter: the account was deleted. Otherwise the
    // poll or option (e.g. a deleted poll, or an option from another poll).
    if (error.message.includes("votes_voter_id_fkey")) {
      return fail("Your account no longer exists. Please sign in again.", "account_missing");
    }
    return fail("This poll or option no longer exists. Try the next poll.");
  }
  return fail("Your vote didn't go through. Check your connection and try again.");
}

/** Which option the user voted for in this poll, or null. Without a session there are no votes. */
export async function getMyVote(client: Client, pollId: string): Promise<Result<string | null>> {
  const { data, error } = await client.from("votes").select("option_id").eq("poll_id", pollId).maybeSingle();
  if (error) {
    if (error.code === "42501") return ok(null); // not signed in: the votes table isn't readable
    return fail("Couldn't load your vote. Please try again.");
  }
  return ok(data?.option_id ?? null);
}

/**
 * How many votes the user has cast since `since` (apps pass local midnight for "votes today").
 * The database only lets users read their own votes, so this counts only theirs.
 */
export async function countMyVotesSince(client: Client, since: Date): Promise<Result<number>> {
  const { count, error } = await client
    .from("votes")
    .select("poll_id", { count: "exact", head: true })
    .gte("created_at", since.toISOString());
  if (error) {
    if (error.code === "42501") return ok(0); // not signed in: no votes
    return fail("Couldn't count your votes.");
  }
  return ok(count ?? 0);
}

// ---------------------------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------------------------

export interface OptionResultView {
  optionId: string;
  votes: number;
  /** Whole-number percentage; all options add up to exactly 100 (or are all 0). */
  percent: number;
}

export interface PollResultsView {
  total: number;
  options: OptionResultView[];
}

/**
 * Vote counts and percentages for a poll. The database only gives them to people who voted on
 * the poll and to its creator; everyone else gets an error saying to vote first.
 */
export async function getPollResults(client: Client, pollId: string): Promise<Result<PollResultsView>> {
  const { data, error } = await client.rpc("poll_results", { p_poll_id: pollId });
  if (error) {
    if (error.code === "42501") return fail("Vote first to see the results.");
    if (error.code === "P0002") return fail("This poll isn't available.");
    return fail("Couldn't load the results. Please try again.");
  }
  const rows = [...(data ?? [])].sort((a, b) => a.position - b.position);
  const computed = computePollResults(rows.map((r) => r.vote_count));
  return ok({
    total: computed.total,
    options: rows.map((r, i) => ({ optionId: r.option_id, ...computed.options[i]! })),
  });
}

export interface MyPollView {
  id: string;
  title: string | null;
  status: Database["public"]["Enums"]["poll_status"];
  totalVotes: number;
  createdAt: string;
}

/** The signed-in user's own polls, newest first, with total votes. */
export async function getMyPolls(client: Client, limit = 50): Promise<Result<MyPollView[]>> {
  const { data, error } = await client.rpc("my_polls", { p_limit: limit });
  if (error) return fail("Couldn't load your polls. Please try again.");
  return ok(
    (data ?? []).map((p) => ({
      id: p.id,
      title: p.title,
      status: p.status,
      totalVotes: p.total_votes,
      createdAt: p.created_at,
    })),
  );
}

// ---------------------------------------------------------------------------------------------
// Moderation
// ---------------------------------------------------------------------------------------------

/**
 * Reports a poll to the moderators. Needs a session (apps create a guest session first if
 * there's none). Reporting the same poll twice isn't an error: the result says `alreadyReported`.
 */
export async function reportPoll(client: Client, input: ReportInput): Promise<Result<{ alreadyReported: boolean }>> {
  const parsed = ReportInputSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Check the report and try again.");
  const { pollId, reason, note } = parsed.data;

  const { error } = await client.rpc("report_poll", { p_poll_id: pollId, p_reason: reason, p_note: note });
  if (!error) return ok({ alreadyReported: false });
  if (error.code === "23505") return ok({ alreadyReported: true }); // one report per person per poll
  if (error.code === "23503" && error.message.includes("reports_reporter_id_fkey")) {
    return fail("Your account no longer exists. Please sign in again.", "account_missing");
  }
  if (error.code === "P0002") return fail("This poll isn't available anymore.");
  // Postgres's own permission errors (no session at all) aren't worded for people.
  if (error.message.startsWith("permission denied")) return fail("Couldn't send the report. Please reload the page.");
  // report_poll() raises these codes with messages written for people.
  if (error.code === "42501" || error.code === "P0001" || error.code === "22023") return fail(error.message + ".");
  return fail("Couldn't send the report. Check your connection and try again.");
}

/**
 * Hides every poll by `userId` from the signed-in user (and their images, results and votes).
 * Needs a session. Blocking someone twice isn't an error.
 */
export async function blockUser(client: Client, userId: string): Promise<Result<null>> {
  const { error } = await client.from("blocks").insert({ blocked_id: userId });
  if (!error || error.code === "23505") return ok(null); // 23505: already blocked
  if (error.code === "23514") return fail("You can't hide your own polls.");
  if (error.code === "23503") {
    if (error.message.includes("blocks_blocker_id_fkey")) {
      return fail("Your account no longer exists. Please sign in again.", "account_missing");
    }
    return ok(null); // that account is gone, so there's nothing left to hide
  }
  return fail("Couldn't hide this person's polls. Check your connection and try again.");
}

/** Shows `userId`'s polls to the signed-in user again (undoes blockUser). */
export async function unblockUser(client: Client, userId: string): Promise<Result<null>> {
  const { error } = await client.from("blocks").delete().eq("blocked_id", userId);
  if (error) return fail("Couldn't undo that. Check your connection and try again.");
  return ok(null);
}

// ---------------------------------------------------------------------------------------------
// Admin (moderators). The database refuses all of these for anyone who isn't an admin.
// ---------------------------------------------------------------------------------------------

/** Whether the signed-in user is a moderator. False without a session or on any error. */
export async function isAdmin(client: Client): Promise<boolean> {
  const { data, error } = await client.rpc("is_admin");
  return !error && data === true;
}

export interface ReviewItemView {
  pollId: string;
  title: string | null;
  creatorId: string;
  creatorBanned: boolean;
  status: Database["public"]["Enums"]["poll_status"];
  createdAt: string;
  /** When a moderator last kept this poll (it won't be hidden automatically again), or null. */
  keptAt: string | null;
  totalVotes: number;
  openReports: number;
  /** Open reports per reason, most common first. */
  reasons: Array<{ reason: ReportReason; count: number }>;
  /** Notes from open reports, newest first. */
  notes: string[];
  lastReportedAt: string | null;
}

/** Polls that need a look: hidden ones first, then any with open reports (newest report first). */
export async function getReviewQueue(client: Client, limit = 50): Promise<Result<ReviewItemView[]>> {
  const { data, error } = await client.rpc("admin_review_queue", { p_limit: limit });
  if (error) return fail(error.code === "42501" ? "Admins only." : "Couldn't load the review queue. Please try again.");
  return ok(
    (data ?? []).map((row) => ({
      pollId: row.poll_id,
      title: row.title,
      creatorId: row.creator_id,
      creatorBanned: row.creator_banned,
      status: row.status,
      createdAt: row.created_at,
      keptAt: row.kept_at,
      totalVotes: row.total_votes,
      openReports: row.open_reports,
      reasons: Object.entries((row.reasons ?? {}) as Record<string, number>)
        .map(([reason, count]) => ({ reason: reason as ReportReason, count }))
        .sort((a, b) => b.count - a.count),
      notes: row.notes ?? [],
      lastReportedAt: row.last_reported_at,
    })),
  );
}

export type ModerationAction = "keep" | "remove" | "ban";

/**
 * keep: the poll goes back up and won't be hidden automatically again. remove: the poll is taken
 * down. ban: the poll's creator can't post, upload, vote or report, and all their polls are removed.
 * Each closes the poll's open reports.
 */
export async function moderate(
  client: Client,
  action: ModerationAction,
  target: { pollId: string; creatorId: string },
): Promise<Result<null>> {
  const { error } =
    action === "keep"
      ? await client.rpc("admin_keep_poll", { p_poll_id: target.pollId })
      : action === "remove"
        ? await client.rpc("admin_remove_poll", { p_poll_id: target.pollId })
        : await client.rpc("admin_ban_user", { p_user_id: target.creatorId });
  if (!error) return ok(null);
  if (error.code === "42501") return fail(error.message.startsWith("permission denied") ? "Admins only." : `${error.message}.`);
  if (error.code === "P0002") return fail("That poll or account no longer exists.");
  return fail("That didn't go through. Check your connection and try again.");
}

// ---------------------------------------------------------------------------------------------
// Reading polls
// ---------------------------------------------------------------------------------------------

/** The next poll to show, with options and image links (see getNextPollId), or null. */
export async function getNextPoll(client: Client, skip: readonly string[] = []): Promise<Result<PollView | null>> {
  const next = await getNextPollId(client, skip);
  if (!next.ok) return next;
  if (next.value === null) return ok(null);
  return getPoll(client, next.value);
}

export interface PollOptionView {
  id: string;
  position: number;
  label: string | null;
  imagePath: string | null;
  /** Temporary link to the image, or null if there's no image (or it can't be shown). */
  imageUrl: string | null;
}

export interface PollView {
  id: string;
  title: string | null;
  creatorId: string;
  status: Database["public"]["Enums"]["poll_status"];
  options: PollOptionView[];
}

/**
 * A poll with its options and image links, or null if it doesn't exist or the user may not see
 * it (the database decides; the two cases look the same on purpose).
 */
export async function getPoll(client: Client, pollId: string): Promise<Result<PollView | null>> {
  const { data, error } = await client
    .from("polls")
    .select("id, title, creator_id, status, poll_options (id, position, label, image_path)")
    .eq("id", pollId)
    .order("position", { referencedTable: "poll_options" })
    .maybeSingle();
  if (error) return fail("Couldn't load the poll. Please try again.");
  if (!data) return ok(null);

  const urls = await getPollImageUrls(
    client,
    data.poll_options.flatMap((o) => (o.image_path ? [o.image_path] : [])),
  );

  return ok({
    id: data.id,
    title: data.title,
    creatorId: data.creator_id,
    status: data.status,
    options: data.poll_options.map((o) => ({
      id: o.id,
      position: o.position,
      label: o.label,
      imagePath: o.image_path,
      imageUrl: o.image_path ? (urls.get(o.image_path) ?? null) : null,
    })),
  });
}
