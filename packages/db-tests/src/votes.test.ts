import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { withRollback, type Db, type TestUser } from "./db";

const VOTE = "insert into public.votes (poll_id, option_id) values ($1, $2)";

async function setup(db: Db) {
  const creator = await db.createUser();
  const voter = await db.createUser({ anonymous: true });
  const pollId = await db.createPoll(creator, [{ label: "A" }, { label: "B" }, { label: "C" }]);
  const [optA, optB, optC] = await db.optionIds(pollId);
  return { creator, voter, pollId, optA: optA!, optB: optB!, optC: optC! };
}

describe("voting", () => {
  it("an anonymous visitor can vote, and the counts update", () =>
    withRollback(async (db) => {
      const { voter, pollId, optB } = await setup(db);
      await db.as(voter);
      await db.query(VOTE, [pollId, optB]);
      expect(await db.counts(pollId)).toEqual({ options: [0, 1, 0], total: 1 });
    }));

  it("counts stay correct with many voters", () =>
    withRollback(async (db) => {
      const { pollId, optA, optB, optC } = await setup(db);
      const choices = [optA, optA, optB, optC, optA, optB];
      for (const option of choices) {
        const v = await db.createUser({ anonymous: true });
        await db.as(v);
        await db.query(VOTE, [pollId, option]);
      }
      expect(await db.counts(pollId)).toEqual({ options: [3, 2, 1], total: 6 });
    }));

  it("a login whose account was deleted can't vote, and the error names the voter constraint", () =>
    withRollback(async (db) => {
      const { voter, pollId, optA } = await setup(db);
      await db.asAdmin();
      await db.query("delete from auth.users where id = $1", [voter.id]);
      // The login (JWT) stays valid until it expires; the database still refuses the vote.
      await db.as(voter);
      const err = await db.expectError(VOTE, [pollId, optA]);
      expect(err.code).toBe("23503");
      // The apps rely on this name to start a fresh guest session (castVote: "account_missing").
      expect(err.message).toContain("votes_voter_id_fkey");
    }));

  it("one vote per person per poll: a second vote is rejected, even for another option", () =>
    withRollback(async (db) => {
      const { voter, pollId, optA, optB } = await setup(db);
      await db.as(voter);
      await db.query(VOTE, [pollId, optA]);
      for (const option of [optA, optB]) {
        const err = await db.expectError(VOTE, [pollId, option]);
        expect(err.code).toBe("23505"); // unique violation
      }
      expect(await db.counts(pollId)).toEqual({ options: [1, 0, 0], total: 1 });
    }));

  it("votes are final: they can't be changed or deleted", () =>
    withRollback(async (db) => {
      const { voter, pollId, optA, optB } = await setup(db);
      await db.as(voter);
      await db.query(VOTE, [pollId, optA]);
      await db.expectError("update public.votes set option_id = $1 where poll_id = $2", [optB, pollId]);
      await db.expectError("delete from public.votes where poll_id = $1", [pollId]);
      expect(await db.counts(pollId)).toEqual({ options: [1, 0, 0], total: 1 });
    }));

  it("you can't vote on your own poll", () =>
    withRollback(async (db) => {
      const { creator, pollId, optA } = await setup(db);
      await db.as(creator);
      const err = await db.expectError(VOTE, [pollId, optA]);
      expect(err.code).toBe("42501");
    }));

  it("you can't vote on a hidden or removed poll", () =>
    withRollback(async (db) => {
      const { voter, pollId, optA } = await setup(db);
      for (const status of ["hidden", "removed"]) {
        await db.asAdmin();
        await db.query("update public.polls set status = $1 where id = $2", [status, pollId]);
        await db.as(voter);
        const err = await db.expectError(VOTE, [pollId, optA]);
        expect(err.code).toBe("42501");
      }
    }));

  it("you can't vote for an option that belongs to a different poll", () =>
    withRollback(async (db) => {
      const { creator, voter, pollId } = await setup(db);
      const otherPoll = await db.createPoll(creator, [{ label: "X" }, { label: "Y" }]);
      const [otherOpt] = await db.optionIds(otherPoll);
      await db.as(voter);
      const err = await db.expectError(VOTE, [pollId, otherOpt]);
      expect(err.code).toBe("23503"); // foreign key violation
    }));

  it("you can't vote as someone else", () =>
    withRollback(async (db) => {
      const { voter, pollId, optA } = await setup(db);
      const victim = await db.createUser({ anonymous: true });
      await db.as(voter);
      const err = await db.expectError(
        "insert into public.votes (poll_id, option_id, voter_id) values ($1, $2, $3)",
        [pollId, optA, victim.id],
      );
      expect(err.code).toBe("42501");
    }));

  it("visitors who aren't signed in can't vote", () =>
    withRollback(async (db) => {
      const { pollId, optA } = await setup(db);
      await db.asVisitor();
      const err = await db.expectError(VOTE, [pollId, optA]);
      expect(err.code).toBe("42501");
    }));
});

describe("vote privacy", () => {
  it("you can see your own votes but not anyone else's", () =>
    withRollback(async (db) => {
      const { voter, pollId, optA, optB } = await setup(db);
      const other = await db.createUser({ anonymous: true });
      await db.as(voter);
      await db.query(VOTE, [pollId, optA]);
      await db.as(other);
      await db.query(VOTE, [pollId, optB]);

      await db.as(voter);
      const mine = await db.query("select voter_id, option_id from public.votes where poll_id = $1", [pollId]);
      expect(mine.rows).toEqual([{ voter_id: voter.id, option_id: optA }]);
    }));

  it("poll creators can't see who voted for what, only totals", () =>
    withRollback(async (db) => {
      const { creator, voter, pollId, optA } = await setup(db);
      await db.as(voter);
      await db.query(VOTE, [pollId, optA]);
      await db.as(creator);
      expect((await db.query("select * from public.votes where poll_id = $1", [pollId])).rowCount).toBe(0);
      const totals = await db.query('select vote_count from public.poll_results($1) order by "position"', [pollId]);
      expect(totals.rows.map((r) => r.vote_count)).toEqual([1, 0, 0]);
    }));

  it("visitors who aren't signed in can't read votes at all", () =>
    withRollback(async (db) => {
      await setup(db);
      await db.asVisitor();
      const err = await db.expectError("select * from public.votes limit 1");
      expect(err.code).toBe("42501");
    }));
});

describe("account deletion", () => {
  it("deleting a voter's account removes their votes and corrects the counts", () =>
    withRollback(async (db) => {
      const { voter, pollId, optA, optB } = await setup(db);
      const other = await db.createUser({ anonymous: true });
      await db.as(voter);
      await db.query(VOTE, [pollId, optA]);
      await db.as(other);
      await db.query(VOTE, [pollId, optB]);
      expect(await db.counts(pollId)).toEqual({ options: [1, 1, 0], total: 2 });

      await db.asAdmin();
      await db.query("delete from auth.users where id = $1", [voter.id]);
      expect(await db.counts(pollId)).toEqual({ options: [0, 1, 0], total: 1 });
    }));
});

describe("next_poll()", () => {
  /** next_poll() as `user` (or as a signed-out visitor when null), skipping `skip`. */
  async function nextPoll(db: Db, user: TestUser | null, skip: string[] = []): Promise<string | null> {
    if (user) await db.as(user);
    else await db.asVisitor();
    const res = await db.query<{ id: string | null }>("select public.next_poll($1::uuid[]) as id", [skip]);
    return res.rows[0]!.id;
  }

  /** Hides every real poll for the rest of this (rolled-back) test, so only test polls count. */
  async function hideRealPolls(db: Db) {
    await db.asAdmin();
    await db.query("update public.polls set status = 'hidden' where status = 'active'");
  }

  it("serves only active polls you haven't voted on and didn't create, then runs out", () =>
    withRollback(async (db) => {
      await hideRealPolls(db);

      const alice = await db.createUser();
      const bob = await db.createUser();
      const voter = await db.createUser({ anonymous: true });
      const own = await db.createPoll(bob, [{ label: "A" }, { label: "B" }]);
      const p1 = await db.createPoll(alice, [{ label: "A" }, { label: "B" }]);
      const hidden = await db.createPoll(alice, [{ label: "C" }, { label: "D" }]);
      await db.asAdmin();
      await db.query("update public.polls set status = 'hidden' where id = $1", [hidden]);

      // Bob created `own`, so Bob only ever gets p1.
      expect(await nextPoll(db, bob)).toBe(p1);

      // The voter sees p1 and own (both active, neither theirs). Vote on both, then nothing is left.
      const seen = new Set<string>();
      for (let i = 0; i < 2; i++) {
        const id = await nextPoll(db, voter);
        expect(id).not.toBeNull();
        expect([p1, own]).toContain(id);
        seen.add(id!);
        const [opt] = await db.optionIds(id!);
        await db.as(voter);
        await db.query(VOTE, [id, opt]);
      }
      expect(seen.size).toBe(2);
      expect(await nextPoll(db, voter)).toBeNull();
    }));

  it("visitors who aren't signed in get active polls only", () =>
    withRollback(async (db) => {
      await hideRealPolls(db);
      const alice = await db.createUser();
      const active = await db.createPoll(alice, [{ label: "A" }, { label: "B" }]);
      const hidden = await db.createPoll(alice, [{ label: "C" }, { label: "D" }]);
      await db.asAdmin();
      await db.query("update public.polls set status = 'removed' where id = $1", [hidden]);

      for (let i = 0; i < 5; i++) expect(await nextPoll(db, null)).toBe(active);
      expect(await nextPoll(db, null, [active])).toBeNull();
    }));

  it("never serves skipped polls", () =>
    withRollback(async (db) => {
      await hideRealPolls(db);
      const alice = await db.createUser();
      const voter = await db.createUser({ anonymous: true });
      const p1 = await db.createPoll(alice, [{ label: "A" }, { label: "B" }]);
      const p2 = await db.createPoll(alice, [{ label: "C" }, { label: "D" }]);

      for (let i = 0; i < 5; i++) expect(await nextPoll(db, voter, [p1])).toBe(p2);
      expect(await nextPoll(db, voter, [p1, p2])).toBeNull();
    }));

  it("refuses an oversized skip list", () =>
    withRollback(async (db) => {
      const voter = await db.createUser({ anonymous: true });
      await db.as(voter);
      const skip = Array.from({ length: 101 }, () => randomUUID());
      const err = await db.expectError("select public.next_poll($1::uuid[])", [skip]);
      expect(err.message).toMatch(/Too many polls to skip/);
    }));

  it("signed-out visitors still can't see anyone's votes through it", () =>
    withRollback(async (db) => {
      // Sanity check: the visitor branch works without any access to the votes table.
      await db.asVisitor();
      await db.expectError("select 1 from public.votes limit 1");
      await nextPoll(db, null); // doesn't throw
    }));
});
