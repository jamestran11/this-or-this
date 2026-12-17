import { describe, expect, it } from "vitest";
import { withRollback, type Db, type TestUser } from "./db";

const REPORT = "select public.report_poll($1, $2::public.report_reason, $3)";
const VOTE = "insert into public.votes (poll_id, option_id) values ($1, $2)";
const NEXT = "select public.next_poll($1::uuid[]) as id";
const SEE_POLL = "select id from public.polls where id = $1";
const SEE_OPTIONS = "select id from public.poll_options where poll_id = $1";

async function setup(db: Db) {
  await db.removeRealPolls();
  const creator = await db.createUser();
  const guest = await db.createUser({ anonymous: true });
  const member = await db.createUser();
  const pollId = await db.createPoll(creator, [{ label: "A" }, { label: "B" }]);
  const [optA] = await db.optionIds(pollId);
  return { creator, guest, member, pollId, optA: optA! };
}

async function report(db: Db, user: TestUser, pollId: string, reason = "spam", note: string | null = null) {
  await db.as(user);
  await db.query(REPORT, [pollId, reason, note]);
}

/** Three reports from three new guests: enough to hide a poll. */
async function reportThreeTimes(db: Db, pollId: string) {
  for (let i = 0; i < 3; i++) await report(db, await db.createUser({ anonymous: true }), pollId);
}

describe("reporting a poll", () => {
  it("guests and members can report; reporters see only their own reports", () =>
    withRollback(async (db) => {
      const { guest, member, pollId } = await setup(db);
      await report(db, guest, pollId, "sexual", "  not ok  ");
      await report(db, member, pollId, "spam");

      await db.as(guest);
      const mine = await db.query("select poll_id, reporter_id, reason from public.reports");
      expect(mine.rows).toEqual([{ poll_id: pollId, reporter_id: guest.id, reason: "sexual" }]);
      // The note and the outcome aren't readable by clients.
      expect((await db.expectError("select note from public.reports")).code).toBe("42501");
      expect((await db.expectError("select resolved_at from public.reports")).code).toBe("42501");

      await db.asAdmin();
      const stored = await db.query("select note from public.reports where reporter_id = $1", [guest.id]);
      expect(stored.rows[0]!.note).toBe("not ok");
    }));

  it("only once per person per poll", () =>
    withRollback(async (db) => {
      const { guest, pollId } = await setup(db);
      await report(db, guest, pollId);
      const err = await db.expectError(REPORT, [pollId, "other", null]);
      expect(err.code).toBe("23505");
      expect(err.message).toMatch(/already reported/);
    }));

  it("not your own poll", () =>
    withRollback(async (db) => {
      const { creator, pollId } = await setup(db);
      await db.as(creator);
      expect((await db.expectError(REPORT, [pollId, "spam", null])).code).toBe("42501");
    }));

  it("needs a session, and can't be done by writing to the table directly", () =>
    withRollback(async (db) => {
      const { member, pollId } = await setup(db);
      await db.asVisitor();
      expect((await db.expectError(REPORT, [pollId, "spam", null])).code).toBe("42501");

      await db.as(member);
      const err = await db.expectError(
        "insert into public.reports (poll_id, reporter_id, reason) values ($1, $2, 'spam')",
        [pollId, member.id],
      );
      expect(err.code).toBe("42501");
    }));

  it("rejects unknown reasons, overlong notes, and unknown or hidden polls", () =>
    withRollback(async (db) => {
      const { guest, pollId } = await setup(db);
      await db.as(guest);
      expect((await db.expectError(REPORT, [pollId, "boring", null])).code).toBe("22P02");
      expect((await db.expectError(REPORT, [pollId, "other", "x".repeat(501)])).code).toBe("22023");
      expect((await db.expectError(REPORT, ["00000000-0000-4000-8000-000000000000", "spam", null])).code).toBe(
        "P0002",
      );
      await db.asAdmin();
      await db.query("update public.polls set status = 'hidden' where id = $1", [pollId]);
      await db.as(guest);
      expect((await db.expectError(REPORT, [pollId, "spam", null])).code).toBe("P0002");
    }));

  it("at most 20 reports a day per person", () =>
    withRollback(async (db) => {
      const { creator, guest, member, pollId } = await setup(db);
      // One account can post only 20 polls a day, so use two creators.
      const polls = [pollId];
      for (let i = 0; i < 19; i++) polls.push(await db.createPoll(creator, [{ label: "A" }, { label: `B${i}` }]));
      polls.push(await db.createPoll(member, [{ label: "A" }, { label: "B" }]));
      for (const id of polls.slice(0, 20)) await report(db, guest, id);
      await db.as(guest);
      const err = await db.expectError(REPORT, [polls[20], "spam", null]);
      expect(err.message).toMatch(/Daily limit/);
    }));
});

describe("auto-hide after 3 reports", () => {
  it("2 reports leave the poll up; the 3rd hides it from everyone but its creator", () =>
    withRollback(async (db) => {
      const { creator, member, pollId, optA } = await setup(db);
      for (let i = 0; i < 2; i++) await report(db, await db.createUser({ anonymous: true }), pollId);
      expect(await db.pollStatus(pollId)).toBe("active");

      await report(db, await db.createUser({ anonymous: true }), pollId);
      expect(await db.pollStatus(pollId)).toBe("hidden");

      await db.as(member);
      expect((await db.query(SEE_POLL, [pollId])).rowCount).toBe(0);
      expect((await db.query(SEE_OPTIONS, [pollId])).rowCount).toBe(0);
      expect((await db.query(NEXT, [[]])).rows[0]!.id).toBeNull();
      expect((await db.expectError(VOTE, [pollId, optA])).code).toBe("42501");

      await db.as(creator);
      expect((await db.query("select status from public.my_polls()")).rows).toEqual([{ status: "hidden" }]);
    }));

  it("a poll an admin kept is not hidden again by new reports", () =>
    withRollback(async (db) => {
      const { pollId } = await setup(db);
      const admin = await db.createUser();
      await db.makeAdmin(admin);
      await reportThreeTimes(db, pollId);
      await db.as(admin);
      await db.query("select public.admin_keep_poll($1)", [pollId]);
      expect(await db.pollStatus(pollId)).toBe("active");

      await reportThreeTimes(db, pollId);
      expect(await db.pollStatus(pollId)).toBe("active");
    }));
});

describe("blocking a poll's creator", () => {
  it("hides their polls, options and images from the blocker only", () =>
    withRollback(async (db) => {
      await db.removeRealPolls();
      const creator = await db.createUser();
      const guest = await db.createUser({ anonymous: true });
      const member = await db.createUser();
      const image = await db.uploadImage(creator);
      const pollId = await db.createPoll(creator, [{ image_path: image }, { label: "B" }]);
      const [opt1] = await db.optionIds(pollId);

      await db.as(guest);
      await db.query("insert into public.blocks (blocked_id) values ($1)", [creator.id]);
      expect((await db.query(SEE_POLL, [pollId])).rowCount).toBe(0);
      expect((await db.query(SEE_OPTIONS, [pollId])).rowCount).toBe(0);
      expect((await db.query("select name from storage.objects where name = $1", [image])).rowCount).toBe(0);
      expect((await db.query(NEXT, [[]])).rows[0]!.id).toBeNull();
      expect((await db.expectError(VOTE, [pollId, opt1])).code).toBe("42501");

      await db.as(member);
      expect((await db.query(SEE_POLL, [pollId])).rowCount).toBe(1);
      expect((await db.query(NEXT, [[]])).rows[0]!.id).toBe(pollId);
    }));

  it("unblocking brings their polls back", () =>
    withRollback(async (db) => {
      const { creator, guest, pollId } = await setup(db);
      await db.as(guest);
      await db.query("insert into public.blocks (blocked_id) values ($1)", [creator.id]);
      expect((await db.query(SEE_POLL, [pollId])).rowCount).toBe(0);
      expect((await db.query("delete from public.blocks where blocked_id = $1", [creator.id])).rowCount).toBe(1);
      expect((await db.query(SEE_POLL, [pollId])).rowCount).toBe(1);
    }));

  it("blocks are private, and nobody can block on someone else's behalf or block themselves", () =>
    withRollback(async (db) => {
      const { creator, guest, member } = await setup(db);
      await db.as(guest);
      await db.query("insert into public.blocks (blocked_id) values ($1)", [creator.id]);

      await db.as(member);
      expect((await db.query("select blocker_id from public.blocks")).rowCount).toBe(0);
      expect((await db.query("delete from public.blocks where blocker_id = $1", [guest.id])).rowCount).toBe(0);
      const forged = await db.expectError("insert into public.blocks (blocker_id, blocked_id) values ($1, $2)", [
        guest.id,
        member.id,
      ]);
      expect(forged.code).toBe("42501");
      expect((await db.expectError("insert into public.blocks (blocked_id) values ($1)", [member.id])).code).toBe(
        "23514",
      );

      await db.asVisitor();
      expect((await db.query("select blocker_id from public.blocks")).rowCount).toBe(0);
      expect(
        (await db.expectError("insert into public.blocks (blocked_id) values ($1)", [creator.id])).code,
      ).toBe("42501");
    }));
});

describe("admins", () => {
  it("only admins can use the admin functions, and nobody can make themselves one", () =>
    withRollback(async (db) => {
      const { member, guest, pollId } = await setup(db);
      for (const who of [member, guest]) {
        await db.as(who);
        expect((await db.query("select public.is_admin() as yes")).rows[0]!.yes).toBe(false);
        for (const sql of [
          "select * from public.admin_review_queue()",
          `select public.admin_keep_poll('${pollId}')`,
          `select public.admin_remove_poll('${pollId}')`,
          `select public.admin_ban_user('${member.id}')`,
          `insert into private.admins (user_id) values ('${who.id}')`,
          "select user_id from private.admins",
          "select user_id from private.bans",
          "select id from private.moderation_log",
          "select private.is_admin()",
        ]) {
          // Calling private.is_admin() is allowed (policies need it), but answers only for the caller.
          if (sql === "select private.is_admin()") {
            expect((await db.query(sql)).rows[0]!.is_admin).toBe(false);
            continue;
          }
          expect((await db.expectError(sql)).code, sql).toBe("42501");
        }
      }
      expect(await db.pollStatus(pollId)).toBe("active");
      await db.asVisitor();
      expect((await db.expectError("select public.is_admin()")).code).toBe("42501");
    }));

  it("see hidden polls with their options, and the review queue with reasons and notes", () =>
    withRollback(async (db) => {
      const { creator, guest, member, pollId } = await setup(db);
      const admin = await db.createUser();
      await db.makeAdmin(admin);
      const otherPoll = await db.createPoll(creator, [{ label: "C" }, { label: "D" }]);
      await reportThreeTimes(db, pollId);
      await report(db, guest, otherPoll, "hateful", "rude");
      await report(db, member, otherPoll, "hateful");

      await db.as(admin);
      expect((await db.query("select public.is_admin() as yes")).rows[0]!.yes).toBe(true);
      expect((await db.query(SEE_POLL, [pollId])).rowCount).toBe(1);
      expect((await db.query(SEE_OPTIONS, [pollId])).rowCount).toBe(2);

      const queue = await db.query(
        "select poll_id, status, open_reports, reasons, notes from public.admin_review_queue() where poll_id = any($1)",
        [[pollId, otherPoll]],
      );
      expect(queue.rows).toEqual([
        { poll_id: pollId, status: "hidden", open_reports: 3, reasons: { spam: 3 }, notes: [] },
        { poll_id: otherPoll, status: "active", open_reports: 2, reasons: { hateful: 2 }, notes: ["rude"] },
      ]);
    }));

  it("keep and remove close the reports, change the status, and are logged", () =>
    withRollback(async (db) => {
      const { creator, member, pollId } = await setup(db);
      const admin = await db.createUser();
      await db.makeAdmin(admin);
      const otherPoll = await db.createPoll(creator, [{ label: "C" }, { label: "D" }]);
      await reportThreeTimes(db, pollId);
      await reportThreeTimes(db, otherPoll);

      await db.as(admin);
      await db.query("select public.admin_keep_poll($1)", [pollId]);
      await db.query("select public.admin_remove_poll($1)", [otherPoll]);
      const queue = await db.query("select poll_id from public.admin_review_queue() where poll_id = any($1)", [
        [pollId, otherPoll],
      ]);
      expect(queue.rowCount).toBe(0);

      expect(await db.pollStatus(pollId)).toBe("active");
      expect(await db.pollStatus(otherPoll)).toBe("removed");
      await db.as(member);
      expect((await db.query(SEE_POLL, [pollId])).rowCount).toBe(1);
      expect((await db.query(SEE_POLL, [otherPoll])).rowCount).toBe(0);
      await db.as(creator);
      const mine = await db.query("select id, status from public.my_polls()");
      expect(mine.rows).toContainEqual({ id: otherPoll, status: "removed" });

      await db.asAdmin();
      const log = await db.query("select action, poll_id, admin_id from private.moderation_log order by id");
      expect(log.rows).toEqual([
        { action: "keep", poll_id: pollId, admin_id: admin.id },
        { action: "remove", poll_id: otherPoll, admin_id: admin.id },
      ]);
    }));
});

describe("banned accounts", () => {
  async function ban(db: Db, user: TestUser) {
    const admin = await db.createUser();
    await db.makeAdmin(admin);
    await db.as(admin);
    await db.query("select public.admin_ban_user($1)", [user.id]);
    return admin;
  }

  it("lose all their polls", () =>
    withRollback(async (db) => {
      const { creator, pollId } = await setup(db);
      const second = await db.createPoll(creator, [{ label: "C" }, { label: "D" }]);
      await ban(db, creator);
      expect(await db.pollStatus(pollId)).toBe("removed");
      expect(await db.pollStatus(second)).toBe("removed");
    }));

  it("can't post, upload, vote or report", () =>
    withRollback(async (db) => {
      const { guest, member, pollId, optA } = await setup(db);
      const image = await db.uploadImage(member);
      await ban(db, member);
      await ban(db, guest);

      await db.as(member);
      const post = await db.expectError("select public.create_poll($1::jsonb)", [
        JSON.stringify([{ image_path: image }, { label: "B" }]),
      ]);
      expect(post.message).toMatch(/banned/);
      expect((await db.expectUploadRefused(member)).code).toBe("42501");

      for (const who of [member, guest]) {
        await db.as(who);
        expect((await db.expectError(VOTE, [pollId, optA])).code).toBe("42501");
        expect((await db.expectError(REPORT, [pollId, "spam", null])).message).toMatch(/banned/);
      }
    }));

  it("admins can't be banned", () =>
    withRollback(async (db) => {
      const { member } = await setup(db);
      await db.makeAdmin(member);
      const admin = await db.createUser();
      await db.makeAdmin(admin);
      await db.as(admin);
      expect((await db.expectError("select public.admin_ban_user($1)", [member.id])).code).toBe("42501");
    }));
});
