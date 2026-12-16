import { describe, expect, it } from "vitest";
import { withRollback, type Db } from "./db";

const VOTE = "insert into public.votes (poll_id, option_id) values ($1, $2)";
const RESULTS = 'select option_id, "position", vote_count from public.poll_results($1) order by "position"';

async function setup(db: Db) {
  const creator = await db.createUser();
  const voter = await db.createUser({ anonymous: true });
  const bystander = await db.createUser();
  const pollId = await db.createPoll(creator, [{ label: "A" }, { label: "B" }]);
  const [optA, optB] = await db.optionIds(pollId);
  return { creator, voter, bystander, pollId, optA: optA!, optB: optB! };
}

describe("vote counts are hidden until you vote", () => {
  it("nobody can read the count columns directly, signed in or not", () =>
    withRollback(async (db) => {
      const { creator, voter, pollId } = await setup(db);
      for (const who of [creator, voter, null]) {
        if (who) await db.as(who);
        else await db.asVisitor();
        for (const sql of [
          "select total_votes from public.polls where id = $1",
          "select vote_count from public.poll_options where poll_id = $1",
          "select * from public.polls where id = $1",
        ]) {
          const err = await db.expectError(sql, [pollId]);
          expect(err.code, sql).toBe("42501");
        }
      }
    }));

  it("everything else about a poll stays readable", () =>
    withRollback(async (db) => {
      const { pollId } = await setup(db);
      await db.asVisitor();
      const poll = await db.query(
        "select id, creator_id, title, category, tags, status, created_at from public.polls where id = $1",
        [pollId],
      );
      expect(poll.rowCount).toBe(1);
      const options = await db.query(
        "select id, poll_id, position, label, image_path from public.poll_options where poll_id = $1",
        [pollId],
      );
      expect(options.rowCount).toBe(2);
    }));

  it("poll_results() refuses people who haven't voted, and visitors without a session", () =>
    withRollback(async (db) => {
      const { bystander, pollId } = await setup(db);
      await db.as(bystander);
      const err = await db.expectError(RESULTS, [pollId]);
      expect(err.code).toBe("42501");
      expect(err.message).toMatch(/Vote first/);

      await db.asVisitor();
      expect((await db.expectError(RESULTS, [pollId])).code).toBe("42501");
    }));

  it("voters see the counts after voting", () =>
    withRollback(async (db) => {
      const { voter, bystander, pollId, optA, optB } = await setup(db);
      await db.as(bystander);
      await db.query(VOTE, [pollId, optB]);
      await db.as(voter);
      await db.query(VOTE, [pollId, optA]);

      const res = await db.query(RESULTS, [pollId]);
      expect(res.rows).toEqual([
        { option_id: optA, position: 1, vote_count: 1 },
        { option_id: optB, position: 2, vote_count: 1 },
      ]);
    }));

  it("creators always see their own poll's counts", () =>
    withRollback(async (db) => {
      const { creator, pollId } = await setup(db);
      await db.as(creator);
      const res = await db.query(RESULTS, [pollId]);
      expect(res.rows.map((r) => r.vote_count)).toEqual([0, 0]);
    }));

  it("once a poll is hidden, only its creator sees results", () =>
    withRollback(async (db) => {
      const { creator, voter, pollId, optA } = await setup(db);
      await db.as(voter);
      await db.query(VOTE, [pollId, optA]);
      await db.asAdmin();
      await db.query("update public.polls set status = 'hidden' where id = $1", [pollId]);

      await db.as(voter);
      const err = await db.expectError(RESULTS, [pollId]);
      expect(err.message).toMatch(/not found/);
      await db.as(creator);
      expect((await db.query(RESULTS, [pollId])).rowCount).toBe(2);
    }));

  it("unknown polls are reported as not found", () =>
    withRollback(async (db) => {
      const { voter } = await setup(db);
      await db.as(voter);
      const err = await db.expectError(RESULTS, ["00000000-0000-4000-8000-000000000000"]);
      expect(err.code).toBe("P0002");
    }));
});

describe("my_polls()", () => {
  it("lists only your own polls, newest first, with totals", () =>
    withRollback(async (db) => {
      const { creator, voter, bystander, pollId, optA } = await setup(db);
      await db.as(voter);
      await db.query(VOTE, [pollId, optA]);
      const bystanderPoll = await db.createPoll(bystander, [{ label: "X" }, { label: "Y" }]);
      const second = await db.createPoll(creator, [{ label: "C" }, { label: "D" }]);
      // Make the order certain (both were created in this same transaction).
      await db.asAdmin();
      await db.query("update public.polls set created_at = now() - interval '1 hour' where id = $1", [pollId]);

      await db.as(creator);
      const mine = await db.query("select id, total_votes from public.my_polls()");
      expect(mine.rows).toEqual([
        { id: second, total_votes: 0 },
        { id: pollId, total_votes: 1 },
      ]);
      expect(mine.rows.map((r) => r.id)).not.toContain(bystanderPoll);
    }));

  it("includes your hidden polls, so you can see what happened to them", () =>
    withRollback(async (db) => {
      const { creator, pollId } = await setup(db);
      await db.asAdmin();
      await db.query("update public.polls set status = 'hidden' where id = $1", [pollId]);
      await db.as(creator);
      const mine = await db.query("select id, status from public.my_polls()");
      expect(mine.rows).toEqual([{ id: pollId, status: "hidden" }]);
    }));

  it("is empty for guests, and visitors without a session can't call it", () =>
    withRollback(async (db) => {
      const { voter } = await setup(db);
      await db.as(voter);
      expect((await db.query("select * from public.my_polls()")).rowCount).toBe(0);
      await db.asVisitor();
      expect((await db.expectError("select * from public.my_polls()")).code).toBe("42501");
    }));
});
