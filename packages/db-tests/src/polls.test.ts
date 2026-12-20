import { describe, expect, it } from "vitest";
import { withRollback } from "./db";

describe("creating polls", () => {
  it("a full account can create a text poll with 2 options", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      const pollId = await db.createPoll(alice, [{ label: "5080 GPU" }, { label: "5070 GPU" }]);

      await db.asAdmin();
      const poll = await db.query("select creator_id, status, total_votes from public.polls where id = $1", [pollId]);
      expect(poll.rows[0]).toEqual({ creator_id: alice.id, status: "active", total_votes: 0 });

      const opts = await db.query(
        "select position, label, image_path, vote_count from public.poll_options where poll_id = $1 order by position",
        [pollId],
      );
      expect(opts.rows).toEqual([
        { position: 1, label: "5080 GPU", image_path: null, vote_count: 0 },
        { position: 2, label: "5070 GPU", image_path: null, vote_count: 0 },
      ]);
    }));

  it("supports up to 4 options, mixing text and images", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      const blue = await db.uploadImage(alice);
      const green = await db.uploadImage(alice);
      const pollId = await db.createPoll(alice, [
        { label: "Red" },
        { image_path: blue },
        { label: "Green", image_path: green },
        { label: "Yellow" },
      ]);
      expect(await db.optionIds(pollId)).toHaveLength(4);
    }));

  it("rejects fewer than 2 or more than 4 options", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      await db.as(alice);
      for (const options of [[], [{ label: "Only one" }], [1, 2, 3, 4, 5].map((n) => ({ label: `O${n}` }))]) {
        const err = await db.expectError("select public.create_poll($1::jsonb)", [JSON.stringify(options)]);
        expect(err.message).toMatch(/2 to 4 options/);
      }
    }));

  it("rejects empty options and duplicate text options", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      await db.as(alice);
      let err = await db.expectError("select public.create_poll($1::jsonb)", [
        JSON.stringify([{ label: "A" }, { label: "   " }]),
      ]);
      expect(err.message).toMatch(/needs text or an image/);

      err = await db.expectError("select public.create_poll($1::jsonb)", [
        JSON.stringify([{ label: "Same" }, { label: "same" }]),
      ]);
      expect(err.message).toMatch(/must be different/);
    }));

  it("rejects images someone else uploaded", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      const bob = await db.createUser();
      const bobsImage = await db.uploadImage(bob);
      await db.as(alice);
      const err = await db.expectError("select public.create_poll($1::jsonb)", [
        JSON.stringify([{ image_path: bobsImage }, { label: "B" }]),
      ]);
      expect(err.code).toBe("42501");
    }));

  it("rejects image paths that were never uploaded, even in your own folder", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      await db.as(alice);
      const err = await db.expectError("select public.create_poll($1::jsonb)", [
        JSON.stringify([{ image_path: `${alice.id}/00000000-0000-4000-8000-000000000000.webp` }, { label: "B" }]),
      ]);
      expect(err.code).toBe("42501");
      expect(err.message).toMatch(/did not upload/);
    }));

  it("rejects the same image used twice in one poll", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      const image = await db.uploadImage(alice);
      await db.as(alice);
      const err = await db.expectError("select public.create_poll($1::jsonb)", [
        JSON.stringify([{ image_path: image }, { label: "Cat", image_path: image }]),
      ]);
      expect(err.message).toMatch(/only once per poll/);
    }));

  it("the same image can be reused in another poll by its uploader", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      const image = await db.uploadImage(alice);
      await db.createPoll(alice, [{ image_path: image }, { label: "B" }]);
      const second = await db.createPoll(alice, [{ image_path: image }, { label: "C" }]);
      expect(await db.optionIds(second)).toHaveLength(2);
    }));

  it("anonymous visitors cannot create polls", () =>
    withRollback(async (db) => {
      const anon = await db.createUser({ anonymous: true });
      await db.as(anon);
      const err = await db.expectError("select public.create_poll($1::jsonb)", [
        JSON.stringify([{ label: "A" }, { label: "B" }]),
      ]);
      expect(err.message).toMatch(/Create an account/);
    }));

  it("visitors who aren't signed in cannot create polls", () =>
    withRollback(async (db) => {
      await db.asVisitor();
      const err = await db.expectError("select public.create_poll($1::jsonb)", [
        JSON.stringify([{ label: "A" }, { label: "B" }]),
      ]);
      expect(err.code).toBe("42501");
    }));

  it("polls and options can't be inserted directly, bypassing create_poll()", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      const pollId = await db.createPoll(alice, [{ label: "A" }, { label: "B" }]);
      await db.as(alice);
      await db.expectError("insert into public.polls (creator_id) values ($1)", [alice.id]);
      await db.expectError("insert into public.poll_options (poll_id, position, label) values ($1, 3, 'C')", [pollId]);
    }));

  it("enforces the daily limit of 20 polls", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      for (let i = 0; i < 20; i++) {
        await db.createPoll(alice, [{ label: `A${i}` }, { label: `B${i}` }]);
      }
      await db.as(alice);
      const err = await db.expectError("select public.create_poll($1::jsonb)", [
        JSON.stringify([{ label: "A" }, { label: "B" }]),
      ]);
      expect(err.message).toMatch(/Daily limit/);
    }));

  it("normalizes tags and category", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      await db.as(alice);
      const res = await db.query<{ id: string }>(
        "select public.create_poll($1::jsonb, 'Which GPU?', '  Tech ', array[' GPU', 'gpu', '', 'PC ']) as id",
        [JSON.stringify([{ label: "5080" }, { label: "5070" }])],
      );
      await db.asAdmin();
      const poll = await db.query("select category, tags from public.polls where id = $1", [res.rows[0]!.id]);
      expect(poll.rows[0]!.category).toBe("tech");
      expect([...poll.rows[0]!.tags].sort()).toEqual(["gpu", "pc"]);
    }));
});

describe("changing and deleting polls", () => {
  it("nobody can edit a poll, its options, or vote counts", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      const pollId = await db.createPoll(alice, [{ label: "A" }, { label: "B" }]);
      await db.as(alice);
      await db.expectError("update public.polls set total_votes = 999 where id = $1", [pollId]);
      await db.expectError("update public.polls set status = 'active' where id = $1", [pollId]);
      await db.expectError("update public.poll_options set vote_count = 999 where poll_id = $1", [pollId]);
      await db.expectError("update public.poll_options set label = 'Hacked' where poll_id = $1", [pollId]);
    }));

  it("only the creator can delete a poll", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      const bob = await db.createUser();
      const pollId = await db.createPoll(alice, [{ label: "A" }, { label: "B" }]);

      await db.as(bob);
      const bobDelete = await db.query("delete from public.polls where id = $1", [pollId]);
      expect(bobDelete.rowCount).toBe(0);

      await db.as(alice);
      const aliceDelete = await db.query("delete from public.polls where id = $1", [pollId]);
      expect(aliceDelete.rowCount).toBe(1);
    }));

  it("the creator can delete a poll under review, but not one moderators removed", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      const hidden = await db.createPoll(alice, [{ label: "A" }, { label: "B" }]);
      const removed = await db.createPoll(alice, [{ label: "C" }, { label: "D" }]);
      await db.asAdmin();
      await db.query("update public.polls set status = 'hidden' where id = $1", [hidden]);
      await db.query("update public.polls set status = 'removed' where id = $1", [removed]);

      await db.as(alice);
      expect((await db.query("delete from public.polls where id = $1", [hidden])).rowCount).toBe(1);
      expect((await db.query("delete from public.polls where id = $1", [removed])).rowCount).toBe(0);
      expect(await db.pollStatus(removed)).toBe("removed");
    }));

  it("the app can tell whether the delete happened (delete ... returning id)", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      const bob = await db.createUser();
      const pollId = await db.createPoll(alice, [{ label: "A" }, { label: "B" }]);
      await db.as(bob);
      expect((await db.query("delete from public.polls where id = $1 returning id", [pollId])).rows).toEqual([]);
      await db.as(alice);
      expect((await db.query("delete from public.polls where id = $1 returning id", [pollId])).rows).toEqual([{ id: pollId }]);
    }));

  it("deleting a reported poll removes its reports too", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      const reporter = await db.createUser({ anonymous: true });
      const pollId = await db.createPoll(alice, [{ label: "A" }, { label: "B" }]);
      await db.as(reporter);
      await db.query("select public.report_poll($1, $2::public.report_reason, $3)", [pollId, "spam", null]);

      await db.as(alice);
      expect((await db.query("delete from public.polls where id = $1", [pollId])).rowCount).toBe(1);
      await db.asAdmin();
      const left = await db.query("select count(*)::int as n from public.reports where poll_id = $1", [pollId]);
      expect(left.rows[0]).toEqual({ n: 0 });
    }));

  it("deleting a poll that has votes removes its options and votes too", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      const voter = await db.createUser({ anonymous: true });
      const pollId = await db.createPoll(alice, [{ label: "A" }, { label: "B" }]);
      const [optA] = await db.optionIds(pollId);
      await db.as(voter);
      await db.query("insert into public.votes (poll_id, option_id) values ($1, $2)", [pollId, optA]);

      await db.as(alice);
      await db.query("delete from public.polls where id = $1", [pollId]);

      await db.asAdmin();
      const left = await db.query(
        "select (select count(*) from public.poll_options where poll_id = $1)::int as options, (select count(*) from public.votes where poll_id = $1)::int as votes",
        [pollId],
      );
      expect(left.rows[0]).toEqual({ options: 0, votes: 0 });
    }));
});

describe("who can see polls", () => {
  it("active polls and their options are public, even to visitors who aren't signed in", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      const pollId = await db.createPoll(alice, [{ label: "A" }, { label: "B" }]);
      await db.asVisitor();
      const polls = await db.query("select id from public.polls where id = $1", [pollId]);
      const opts = await db.query("select id from public.poll_options where poll_id = $1", [pollId]);
      expect(polls.rowCount).toBe(1);
      expect(opts.rowCount).toBe(2);
    }));

  it("hidden polls are visible only to their creator", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      const bob = await db.createUser();
      const pollId = await db.createPoll(alice, [{ label: "A" }, { label: "B" }]);
      await db.asAdmin();
      await db.query("update public.polls set status = 'hidden' where id = $1", [pollId]);

      await db.as(bob);
      expect((await db.query("select id from public.polls where id = $1", [pollId])).rowCount).toBe(0);
      expect((await db.query("select id from public.poll_options where poll_id = $1", [pollId])).rowCount).toBe(0);

      await db.as(alice);
      expect((await db.query("select id from public.polls where id = $1", [pollId])).rowCount).toBe(1);
    }));
});
