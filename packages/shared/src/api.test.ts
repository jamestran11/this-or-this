import { describe, expect, it, vi } from "vitest";
import { createPoll, getPoll, uploadPollImage, type Client } from "./api";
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
}) {
  const upload = vi.fn(overrides.upload ?? (async () => ({ data: {}, error: null })));
  const rpc = vi.fn(overrides.rpc ?? (async () => ({ data: "poll-id", error: null })));
  const createSignedUrls = vi.fn(overrides.createSignedUrls ?? (async () => ({ data: [], error: null })));
  const query = {
    select: () => query,
    eq: () => query,
    order: () => query,
    maybeSingle: async () => ({ data: overrides.pollRow ?? null, error: null }),
  };
  const client = {
    rpc,
    from: () => query,
    storage: { from: () => ({ upload, createSignedUrls }) },
  } as unknown as Client;
  return { client, upload, rpc, createSignedUrls };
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
