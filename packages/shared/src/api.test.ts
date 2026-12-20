import { describe, expect, it, vi } from "vitest";
import {
  blockUser,
  castVote,
  countMyVotesSince,
  createPoll,
  deletePoll,
  getMyPolls,
  getMyVote,
  getNextPollId,
  getPollResults,
  getPoll,
  getReviewQueue,
  isAdmin,
  MAX_SKIPPED_POLLS,
  moderate,
  type ModerationAction,
  rememberSkip,
  reportPoll,
  unblockUser,
  uploadPollImage,
  type Client,
} from "./api";
import { MAX_IMAGE_BYTES } from "./images";

const USER = "6f1c2d3e-4b5a-4c7d-8e9f-0a1b2c3d4e5f";
const FILE = "0b2f6a1c-9d8e-4f7a-b6c5-d4e3f2a1b0c9";
const IMG = `${USER}/${FILE}.webp`;

/** A stand-in for the Supabase client with only the calls these functions make. */
function fakeClient(overrides: {
  rpc?: (...args: unknown[]) => unknown;
  upload?: (...args: unknown[]) => unknown;
  createSignedUrls?: (...args: unknown[]) => unknown;
  pollRow?: unknown;
  insert?: (...args: unknown[]) => unknown;
  maybeSingle?: () => unknown;
}) {
  const upload = vi.fn(overrides.upload ?? (async () => ({ data: {}, error: null })));
  const rpc = vi.fn(overrides.rpc ?? (async () => ({ data: "poll-id", error: null })));
  const createSignedUrls = vi.fn(overrides.createSignedUrls ?? (async () => ({ data: [], error: null })));
  const insert = vi.fn(overrides.insert ?? (async () => ({ data: null, error: null })));
  const query = {
    select: () => query,
    eq: () => query,
    order: () => query,
    insert,
    delete: () => ({ eq: async () => ({ data: null, error: null }) }),
    maybeSingle: overrides.maybeSingle ?? (async () => ({ data: overrides.pollRow ?? null, error: null })),
  };
  const client = {
    rpc,
    from: () => query,
    storage: { from: () => ({ upload, createSignedUrls }) },
  } as unknown as Client;
  return { client, upload, rpc, createSignedUrls, insert };
}

describe("uploadPollImage", () => {
  const blob = (bytes: number, type = "image/webp") => new Blob([new Uint8Array(bytes)], { type });

  it("uploads into the user's folder with a random name and no overwrite", async () => {
    const { client, upload } = fakeClient({});
    const result = await uploadPollImage(client, { userId: USER, data: blob(10), contentType: "image/webp", fileId: FILE });
    expect(result).toEqual({ ok: true, value: IMG });
    expect(upload).toHaveBeenCalledWith(IMG, expect.any(Blob), expect.objectContaining({ upsert: false, contentType: "image/webp" }));
  });

  it("makes up a file id when none is given", async () => {
    const { client } = fakeClient({});
    const result = await uploadPollImage(client, { userId: USER, data: new Uint8Array(5), contentType: "image/jpeg" });
    expect(result.ok && result.value).toMatch(new RegExp(`^${USER}/[0-9a-f-]{36}\\.jpg$`));
  });

  it("refuses wrong types, empty files and oversize files without uploading", async () => {
    const { client, upload } = fakeClient({});
    for (const [data, type] of [
      [blob(10, "image/png"), "image/png"],
      [blob(0), "image/webp"],
      [blob(MAX_IMAGE_BYTES + 1), "image/webp"],
    ] as const) {
      const result = await uploadPollImage(client, { userId: USER, data, contentType: type });
      expect(result.ok).toBe(false);
    }
    expect(upload).not.toHaveBeenCalled();
  });

  it("explains a refusal by the storage rules", async () => {
    const { client } = fakeClient({
      upload: async () => ({ data: null, error: { message: "new row violates row-level security policy", status: 403 } }),
    });
    const result = await uploadPollImage(client, { userId: USER, data: blob(10), contentType: "image/webp" });
    expect(result).toEqual({ ok: false, error: expect.stringMatching(/full account/) });
  });
});

describe("createPoll", () => {
  it("checks the input before calling the database", async () => {
    const { client, rpc } = fakeClient({});
    const result = await createPoll(client, { options: [{ label: "Only one" }] });
    expect(result.ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("sends cleaned-up options to create_poll() and returns the new id", async () => {
    const { client, rpc } = fakeClient({});
    const result = await createPoll(client, {
      title: "  Cats or dogs? ",
      options: [{ label: " Cats ", image_path: IMG }, { label: "Dogs", image_path: "" }],
    });
    expect(result).toEqual({ ok: true, value: "poll-id" });
    expect(rpc).toHaveBeenCalledWith("create_poll", {
      p_options: [
        { label: "Cats", image_path: IMG },
        { label: "Dogs", image_path: null },
      ],
      p_title: "Cats or dogs?",
      p_category: undefined,
      p_tags: [],
    });
  });

  it("shows the database's own message for rule violations, and a generic one otherwise", async () => {
    const limit = fakeClient({
      rpc: async () => ({ data: null, error: { code: "P0001", message: "Daily limit reached: you can create up to 20 polls per day" } }),
    });
    expect(await createPoll(limit.client, { options: [{ label: "A" }, { label: "B" }] })).toEqual({
      ok: false,
      error: "Daily limit reached: you can create up to 20 polls per day",
    });

    const network = fakeClient({ rpc: async () => ({ data: null, error: { code: "", message: "fetch failed" } }) });
    expect(await createPoll(network.client, { options: [{ label: "A" }, { label: "B" }] })).toEqual({
      ok: false,
      error: "Couldn't create the poll. Please try again.",
    });
  });
});

describe("getPoll", () => {
  it("returns null when the poll doesn't exist or is hidden from this user", async () => {
    const { client } = fakeClient({ pollRow: null });
    expect(await getPoll(client, "x")).toEqual({ ok: true, value: null });
  });

  it("attaches image links to options, and null where there's no link", async () => {
    const other = `${USER}/1c3a7b2d-0e9f-4a8b-87d6-e5f4a3b2c1d0.jpg`;
    const { client, createSignedUrls } = fakeClient({
      pollRow: {
        id: "p1",
        title: "T",
        creator_id: USER,
        status: "active",
        poll_options: [
          { id: "o1", position: 1, label: "A", image_path: IMG },
          { id: "o2", position: 2, label: null, image_path: other },
          { id: "o3", position: 3, label: "C", image_path: null },
        ],
      },
      createSignedUrls: async () => ({
        data: [
          { path: IMG, signedUrl: "https://example.test/a", error: null },
          { path: other, signedUrl: "", error: "Either the object does not exist or you do not have access to it" },
        ],
        error: null,
      }),
    });
    const result = await getPoll(client, "p1");
    expect(createSignedUrls).toHaveBeenCalledWith([IMG, other], 3600);
    expect(result.ok && result.value?.options.map((o) => o.imageUrl)).toEqual(["https://example.test/a", null, null]);
  });
});

describe("rememberSkip", () => {
  it("keeps the most recent skips without repeats", () => {
    expect(rememberSkip(["a", "b"], "a")).toEqual(["b", "a"]);
    const many = Array.from({ length: MAX_SKIPPED_POLLS }, (_, i) => `p${i}`);
    const next = rememberSkip(many, "new");
    expect(next).toHaveLength(MAX_SKIPPED_POLLS);
    expect(next[0]).toBe("p1");
    expect(next.at(-1)).toBe("new");
  });
});

describe("getNextPollId", () => {
  it("passes the skip list to next_poll()", async () => {
    const { client, rpc } = fakeClient({ rpc: async () => ({ data: "p2", error: null }) });
    expect(await getNextPollId(client, ["p1"])).toEqual({ ok: true, value: "p2" });
    expect(rpc).toHaveBeenCalledWith("next_poll", { p_skip: ["p1"] });
  });

  it("brings skipped polls back once nothing else is left", async () => {
    const answers = [null, "p1"];
    const { client, rpc } = fakeClient({ rpc: async () => ({ data: answers.shift(), error: null }) });
    expect(await getNextPollId(client, ["p1"])).toEqual({ ok: true, value: "p1" });
    expect(rpc).toHaveBeenLastCalledWith("next_poll", { p_skip: [] });
  });

  it("returns null when there's truly nothing left", async () => {
    const { client, rpc } = fakeClient({ rpc: async () => ({ data: null, error: null }) });
    expect(await getNextPollId(client)).toEqual({ ok: true, value: null });
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});

describe("castVote", () => {
  it("records the vote", async () => {
    const { client, insert } = fakeClient({});
    expect(await castVote(client, "p1", "o1")).toEqual({ ok: true, value: { alreadyVoted: false } });
    expect(insert).toHaveBeenCalledWith({ poll_id: "p1", option_id: "o1" });
  });

  it("treats a second vote as already voted, not as an error", async () => {
    const { client } = fakeClient({ insert: async () => ({ error: { code: "23505", message: "duplicate key" } }) });
    expect(await castVote(client, "p1", "o1")).toEqual({ ok: true, value: { alreadyVoted: true } });
  });

  it("explains refusals", async () => {
    const own = fakeClient({ insert: async () => ({ error: { code: "42501", message: "new row violates row-level security policy" } }) });
    expect(await castVote(own.client, "p1", "o1")).toEqual({ ok: false, error: "You can't vote on this poll." });
    const fk = (constraint: string) =>
      `insert or update on table "votes" violates foreign key constraint "${constraint}"`;
    const wrong = fakeClient({ insert: async () => ({ error: { code: "23503", message: fk("votes_poll_id_option_id_fkey") } }) });
    expect(await castVote(wrong.client, "p1", "o9")).toEqual({
      ok: false,
      error: "This poll or option no longer exists. Try the next poll.",
    });
  });

  it("recognizes a session whose account was deleted", async () => {
    const { client } = fakeClient({
      insert: async () => ({
        error: { code: "23503", message: 'insert or update on table "votes" violates foreign key constraint "votes_voter_id_fkey"' },
      }),
    });
    expect(await castVote(client, "p1", "o1")).toEqual({
      ok: false,
      error: "Your account no longer exists. Please sign in again.",
      code: "account_missing",
    });
  });
});

describe("getMyVote", () => {
  it("returns the option voted for, or null", async () => {
    const voted = fakeClient({ maybeSingle: async () => ({ data: { option_id: "o2" }, error: null }) });
    expect(await getMyVote(voted.client, "p1")).toEqual({ ok: true, value: "o2" });
    const notVoted = fakeClient({ maybeSingle: async () => ({ data: null, error: null }) });
    expect(await getMyVote(notVoted.client, "p1")).toEqual({ ok: true, value: null });
  });

  it("returns null for visitors without a session", async () => {
    const { client } = fakeClient({ maybeSingle: async () => ({ data: null, error: { code: "42501", message: "permission denied" } }) });
    expect(await getMyVote(client, "p1")).toEqual({ ok: true, value: null });
  });
});

describe("countMyVotesSince", () => {
  /** A client whose votes query records its arguments and answers with `answer`. */
  function countClient(answer: { count: number | null; error: { code: string; message: string } | null }) {
    const calls: unknown[][] = [];
    const query = {
      select: (...args: unknown[]) => (calls.push(["select", ...args]), query),
      gte: async (...args: unknown[]) => (calls.push(["gte", ...args]), answer),
    };
    const client = { from: (table: string) => (calls.push(["from", table]), query) } as unknown as Client;
    return { client, calls };
  }

  it("counts votes since the given time, without downloading rows", async () => {
    const since = new Date("2026-12-16T08:00:00.000Z");
    const { client, calls } = countClient({ count: 7, error: null });
    expect(await countMyVotesSince(client, since)).toEqual({ ok: true, value: 7 });
    expect(calls).toEqual([
      ["from", "votes"],
      ["select", "poll_id", { count: "exact", head: true }],
      ["gte", "created_at", "2026-12-16T08:00:00.000Z"],
    ]);
  });

  it("is 0 without a session, and an error for other failures", async () => {
    const noSession = countClient({ count: null, error: { code: "42501", message: "permission denied" } });
    expect(await countMyVotesSince(noSession.client, new Date())).toEqual({ ok: true, value: 0 });
    const broken = countClient({ count: null, error: { code: "08006", message: "connection failure" } });
    expect((await countMyVotesSince(broken.client, new Date())).ok).toBe(false);
  });
});

describe("reportPoll", () => {
  const POLL = "1d2c3b4a-5f6e-4a7b-8c9d-0e1f2a3b4c5d";
  const dbError = (code: string, message: string) => async () => ({ data: null, error: { code, message } });

  it("sends the trimmed report", async () => {
    const { client, rpc } = fakeClient({ rpc: async () => ({ data: null, error: null }) });
    expect(await reportPoll(client, { pollId: POLL, reason: "spam", note: "  ad  " })).toEqual({
      ok: true,
      value: { alreadyReported: false },
    });
    expect(rpc).toHaveBeenCalledWith("report_poll", { p_poll_id: POLL, p_reason: "spam", p_note: "ad" });
  });

  it("checks the input before calling the database", async () => {
    const { client, rpc } = fakeClient({});
    expect(await reportPoll(client, { pollId: POLL, reason: "boring" as never })).toEqual({ ok: false, error: "Pick a reason." });
    expect((await reportPoll(client, { pollId: "nope", reason: "spam" })).ok).toBe(false);
    expect((await reportPoll(client, { pollId: POLL, reason: "other", note: "x".repeat(501) })).ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("treats a second report as done", async () => {
    const { client } = fakeClient({ rpc: dbError("23505", "You already reported this poll") });
    expect(await reportPoll(client, { pollId: POLL, reason: "spam" })).toEqual({ ok: true, value: { alreadyReported: true } });
  });

  it("explains refusals", async () => {
    const cases: Array<[string, string, string]> = [
      ["42501", "You can't report your own poll", "You can't report your own poll."],
      ["P0001", "Daily limit reached: you can report up to 20 polls per day", "Daily limit reached: you can report up to 20 polls per day."],
      ["P0002", "Poll not found", "This poll isn't available anymore."],
      ["42501", "permission denied for function report_poll", "Couldn't send the report. Please reload the page."],
    ];
    for (const [code, message, expected] of cases) {
      const { client } = fakeClient({ rpc: dbError(code, message) });
      expect(await reportPoll(client, { pollId: POLL, reason: "spam" })).toEqual({ ok: false, error: expected });
    }
  });

  it("flags a deleted account so apps can recover", async () => {
    const { client } = fakeClient({
      rpc: dbError("23503", 'insert or update on table "reports" violates foreign key constraint "reports_reporter_id_fkey"'),
    });
    expect(await reportPoll(client, { pollId: POLL, reason: "spam" })).toMatchObject({ ok: false, code: "account_missing" });
  });
});

describe("deletePoll", () => {
  const POLL = "3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f";

  /** Fakes the three calls deletePoll makes: read options, delete the poll, remove pictures. */
  function deleteClient({
    options = { data: [{ image_path: IMG }, { image_path: null }], error: null } as unknown,
    deleted = { data: [{ id: POLL }], error: null } as unknown,
    removeFails = false,
  } = {}) {
    const remove = vi.fn(async () => {
      if (removeFails) throw new Error("network down");
      return { data: [], error: null };
    });
    const deleteEq = vi.fn(() => ({ select: async () => deleted }));
    const client = {
      from: (table: string) =>
        table === "poll_options"
          ? { select: () => ({ eq: async () => options }) }
          : { delete: () => ({ eq: deleteEq }) },
      storage: { from: () => ({ remove }) },
    } as unknown as Client;
    return { client, remove, deleteEq };
  }

  it("deletes the poll, then its pictures", async () => {
    const { client, remove, deleteEq } = deleteClient();
    expect(await deletePoll(client, POLL)).toEqual({ ok: true, value: null });
    expect(deleteEq).toHaveBeenCalledWith("id", POLL);
    expect(remove).toHaveBeenCalledWith([IMG]);
  });

  it("explains a refusal (nothing deleted) and keeps the pictures", async () => {
    const { client, remove } = deleteClient({ deleted: { data: [], error: null } });
    const result = await deletePoll(client, POLL);
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/can't be deleted/) });
    expect(remove).not.toHaveBeenCalled();
  });

  it("fails cleanly when the database can't be reached", async () => {
    const readFails = deleteClient({ options: { data: null, error: { message: "x" } } });
    expect(await deletePoll(readFails.client, POLL)).toMatchObject({ ok: false });
    expect(readFails.deleteEq).not.toHaveBeenCalled();
    const deleteFails = deleteClient({ deleted: { data: null, error: { message: "x" } } });
    expect(await deletePoll(deleteFails.client, POLL)).toMatchObject({ ok: false });
  });

  it("still succeeds if removing the pictures fails", async () => {
    const { client } = deleteClient({ removeFails: true });
    expect(await deletePoll(client, POLL)).toEqual({ ok: true, value: null });
  });
});

describe("blockUser / unblockUser", () => {
  const OTHER = "2e3d4c5b-6a7f-4b8c-9d0e-1f2a3b4c5d6e";

  it("blocks by inserting only the blocked id (the database fills in who's blocking)", async () => {
    const { client, insert } = fakeClient({});
    expect(await blockUser(client, OTHER)).toEqual({ ok: true, value: null });
    expect(insert).toHaveBeenCalledWith({ blocked_id: OTHER });
  });

  it("treats blocking twice, or an account that's gone, as done", async () => {
    for (const error of [
      { code: "23505", message: "duplicate key" },
      { code: "23503", message: 'violates foreign key constraint "blocks_blocked_id_fkey"' },
    ]) {
      const { client } = fakeClient({ insert: async () => ({ data: null, error }) });
      expect(await blockUser(client, OTHER)).toEqual({ ok: true, value: null });
    }
  });

  it("explains refusals and flags a deleted account", async () => {
    const self = fakeClient({ insert: async () => ({ data: null, error: { code: "23514", message: "blocks_not_self" } }) });
    expect(await blockUser(self.client, OTHER)).toEqual({ ok: false, error: "You can't hide your own polls." });
    const gone = fakeClient({
      insert: async () => ({ data: null, error: { code: "23503", message: 'violates foreign key constraint "blocks_blocker_id_fkey"' } }),
    });
    expect(await blockUser(gone.client, OTHER)).toMatchObject({ ok: false, code: "account_missing" });
  });

  it("unblocks", async () => {
    const { client } = fakeClient({});
    expect(await unblockUser(client, OTHER)).toEqual({ ok: true, value: null });
  });
});

describe("admin", () => {
  it("isAdmin is true only when the database says so", async () => {
    expect(await isAdmin(fakeClient({ rpc: async () => ({ data: true, error: null }) }).client)).toBe(true);
    expect(await isAdmin(fakeClient({ rpc: async () => ({ data: false, error: null }) }).client)).toBe(false);
    expect(await isAdmin(fakeClient({ rpc: async () => ({ data: null, error: { code: "42501", message: "x" } }) }).client)).toBe(false);
  });

  it("getReviewQueue maps rows and sorts reasons by count", async () => {
    const { client, rpc } = fakeClient({
      rpc: async () => ({
        data: [
          {
            poll_id: "p1",
            title: null,
            creator_id: "u1",
            creator_banned: false,
            status: "hidden",
            created_at: "2026-12-17T10:00:00Z",
            kept_at: null,
            total_votes: 7,
            open_reports: 3,
            reasons: { spam: 1, sexual: 2 },
            notes: ["gross"],
            last_reported_at: "2026-12-17T11:00:00Z",
          },
        ],
        error: null,
      }),
    });
    const result = await getReviewQueue(client);
    expect(rpc).toHaveBeenCalledWith("admin_review_queue", { p_limit: 50 });
    expect(result).toEqual({
      ok: true,
      value: [
        {
          pollId: "p1",
          title: null,
          creatorId: "u1",
          creatorBanned: false,
          status: "hidden",
          createdAt: "2026-12-17T10:00:00Z",
          keptAt: null,
          totalVotes: 7,
          openReports: 3,
          reasons: [
            { reason: "sexual", count: 2 },
            { reason: "spam", count: 1 },
          ],
          notes: ["gross"],
          lastReportedAt: "2026-12-17T11:00:00Z",
        },
      ],
    });
  });

  it("moderate calls the matching database function", async () => {
    const target = { pollId: "p1", creatorId: "u1" };
    const cases: Array<[ModerationAction, string, object]> = [
      ["keep", "admin_keep_poll", { p_poll_id: "p1" }],
      ["remove", "admin_remove_poll", { p_poll_id: "p1" }],
      ["ban", "admin_ban_user", { p_user_id: "u1" }],
    ];
    for (const [action, fn, args] of cases) {
      const { client, rpc } = fakeClient({ rpc: async () => ({ data: null, error: null }) });
      expect(await moderate(client, action, target)).toEqual({ ok: true, value: null });
      expect(rpc).toHaveBeenCalledWith(fn, args);
    }
  });

  it("moderate explains refusals", async () => {
    const target = { pollId: "p1", creatorId: "u1" };
    const notAdmin = fakeClient({ rpc: async () => ({ data: null, error: { code: "42501", message: "Admins only" } }) });
    expect(await moderate(notAdmin.client, "remove", target)).toEqual({ ok: false, error: "Admins only." });
    const admin = fakeClient({ rpc: async () => ({ data: null, error: { code: "42501", message: "Admins can't be banned" } }) });
    expect(await moderate(admin.client, "ban", target)).toEqual({ ok: false, error: "Admins can't be banned." });
  });
});

describe("getPollResults", () => {
  it("turns counts into percentages, in option order", async () => {
    const { client, rpc } = fakeClient({
      rpc: async () => ({
        data: [
          { option_id: "o2", position: 2, vote_count: 1 },
          { option_id: "o1", position: 1, vote_count: 2 },
        ],
        error: null,
      }),
    });
    expect(await getPollResults(client, "p1")).toEqual({
      ok: true,
      value: {
        total: 3,
        options: [
          { optionId: "o1", votes: 2, percent: 67 },
          { optionId: "o2", votes: 1, percent: 33 },
        ],
      },
    });
    expect(rpc).toHaveBeenCalledWith("poll_results", { p_poll_id: "p1" });
  });

  it("says to vote first when the database refuses", async () => {
    const { client } = fakeClient({ rpc: async () => ({ data: null, error: { code: "42501", message: "Vote first to see the results" } }) });
    expect(await getPollResults(client, "p1")).toEqual({ ok: false, error: "Vote first to see the results." });
  });
});

describe("getMyPolls", () => {
  it("maps the rows", async () => {
    const { client } = fakeClient({
      rpc: async () => ({
        data: [{ id: "p1", title: null, status: "active", total_votes: 4, created_at: "2026-12-15T10:00:00Z" }],
        error: null,
      }),
    });
    expect(await getMyPolls(client)).toEqual({
      ok: true,
      value: [{ id: "p1", title: null, status: "active", totalVotes: 4, createdAt: "2026-12-15T10:00:00Z" }],
    });
  });
});