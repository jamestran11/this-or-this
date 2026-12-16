import { describe, expect, it } from "vitest";
import { withRollback } from "./db";

describe("profiles", () => {
  it("every new user, including anonymous ones, gets a profile automatically", () =>
    withRollback(async (db) => {
      const full = await db.createUser();
      const anon = await db.createUser({ anonymous: true });
      await db.asAdmin();
      const res = await db.query("select id from public.profiles where id = any($1::uuid[])", [[full.id, anon.id]]);
      expect(res.rowCount).toBe(2);
    }));

  it("you can change your own display name, but not someone else's", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      const bob = await db.createUser();

      await db.as(alice);
      await db.query("update public.profiles set display_name = 'Alice' where id = $1", [alice.id]);
      const other = await db.query("update public.profiles set display_name = 'Hacked' where id = $1", [bob.id]);
      expect(other.rowCount).toBe(0);

      await db.asAdmin();
      const names = await db.query("select id, display_name from public.profiles where id = any($1::uuid[])", [
        [alice.id, bob.id],
      ]);
      const byId = Object.fromEntries(names.rows.map((r) => [r.id, r.display_name]));
      expect(byId[alice.id]).toBe("Alice");
      expect(byId[bob.id]).toBeNull();
    }));

  it("you can't change your profile id", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      await db.as(alice);
      const err = await db.expectError("update public.profiles set id = gen_random_uuid() where id = $1", [alice.id]);
      expect(err.code).toBe("42501");
    }));

  it("display names are limited to 40 characters", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      await db.as(alice);
      const err = await db.expectError("update public.profiles set display_name = $1 where id = $2", [
        "x".repeat(41),
        alice.id,
      ]);
      expect(err.code).toBe("23514"); // check violation
    }));
});
