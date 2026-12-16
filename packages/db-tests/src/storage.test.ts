import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { withRollback, type Db } from "./db";

/** Can the current role see this image? (Signed URLs use the same check.) */
async function canSee(db: Db, name: string) {
  const res = await db.query("select 1 from storage.objects where bucket_id = 'poll-images' and name = $1", [name]);
  return res.rowCount === 1;
}

describe("the poll-images bucket", () => {
  it("is private, accepts only WebP/JPEG, and caps files at 2 MiB", () =>
    withRollback(async (db) => {
      await db.asAdmin();
      const res = await db.query(
        "select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'poll-images'",
      );
      expect(res.rows[0]).toEqual({
        public: false,
        file_size_limit: "2097152", // bigint comes back as a string
        allowed_mime_types: ["image/webp", "image/jpeg"],
      });
    }));
});

describe("uploading images", () => {
  it("a full account can upload WebP or JPEG files to its own folder", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      await db.uploadImage(alice, `${alice.id}/${randomUUID()}.webp`);
      await db.uploadImage(alice, `${alice.id}/${randomUUID()}.jpg`);
    }));

  it("nobody can upload into someone else's folder", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      const bob = await db.createUser();
      const err = await db.expectUploadRefused(alice, `${bob.id}/${randomUUID()}.webp`);
      expect(err.code).toBe("42501");
    }));

  it("the owner recorded for a file must be the uploader", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      const bob = await db.createUser();
      await db.as(alice);
      const err = await db.expectError(
        `insert into storage.objects (bucket_id, name, owner_id) values ('poll-images', $1, $2)`,
        [`${alice.id}/${randomUUID()}.webp`, bob.id],
      );
      expect(err.code).toBe("42501");
    }));

  it("guests (anonymous accounts) and signed-out visitors can't upload", () =>
    withRollback(async (db) => {
      const guest = await db.createUser({ anonymous: true });
      const err = await db.expectUploadRefused(guest);
      expect(err.code).toBe("42501");

      await db.asVisitor();
      const visitorErr = await db.expectError(
        `insert into storage.objects (bucket_id, name) values ('poll-images', $1)`,
        [`${guest.id}/${randomUUID()}.webp`],
      );
      expect(visitorErr.code).toBe("42501");
    }));

  it("rejects file names that don't follow <user id>/<random uuid>.<webp|jpg>", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      const bad = [
        `${alice.id}/cat.webp`,
        `${alice.id}/${randomUUID()}.png`,
        `${alice.id}/${randomUUID()}.webp.html`,
        `${alice.id}/sub/${randomUUID()}.webp`,
        `${alice.id}/../${randomUUID()}.webp`,
        `${randomUUID()}.webp`,
      ];
      for (const name of bad) {
        const err = await db.expectUploadRefused(alice, name);
        expect(err.code, name).toBe("42501");
      }
    }));

  it("files can't be overwritten or renamed", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      const name = await db.uploadImage(alice);
      await db.as(alice);
      const res = await db.query(
        "update storage.objects set metadata = '{\"size\": 1}', name = $2 where bucket_id = 'poll-images' and name = $1",
        [name, `${alice.id}/${randomUUID()}.webp`],
      );
      expect(res.rowCount).toBe(0);
      // Uploading again under the same name fails too (no upsert).
      await db.expectUploadRefused(alice, name);
    }));

  it("limits each user to 100 uploads per day", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      // Fast setup: 100 uploads from the last day, added as admin in one statement.
      await db.asAdmin();
      await db.query(
        `insert into storage.objects (bucket_id, name, owner_id, created_at)
         select 'poll-images', $1 || '/' || gen_random_uuid() || '.webp', $1, now() - interval '1 hour'
           from generate_series(1, 100)`,
        [alice.id],
      );
      const err = await db.expectUploadRefused(alice);
      expect(err.code).toBe("42501");

      // Uploads older than a day don't count.
      await db.asAdmin();
      await db.query("update storage.objects set created_at = now() - interval '25 hours' where owner_id = $1", [
        alice.id,
      ]);
      await db.uploadImage(alice);
    }));
});

describe("who can see images", () => {
  it("an image no poll uses yet is visible only to its uploader", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      const bob = await db.createUser();
      const name = await db.uploadImage(alice);

      await db.as(alice);
      expect(await canSee(db, name)).toBe(true);
      await db.as(bob);
      expect(await canSee(db, name)).toBe(false);
      await db.asVisitor();
      expect(await canSee(db, name)).toBe(false);
    }));

  it("an image in an active poll is visible to everyone, even signed-out visitors", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      const bob = await db.createUser();
      const name = await db.uploadImage(alice);
      await db.createPoll(alice, [{ image_path: name }, { label: "B" }]);

      await db.as(bob);
      expect(await canSee(db, name)).toBe(true);
      await db.asVisitor();
      expect(await canSee(db, name)).toBe(true);
    }));

  it("images of a hidden poll are visible only to its creator", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      const bob = await db.createUser();
      const name = await db.uploadImage(alice);
      const pollId = await db.createPoll(alice, [{ image_path: name }, { label: "B" }]);
      await db.asAdmin();
      await db.query("update public.polls set status = 'hidden' where id = $1", [pollId]);

      await db.as(bob);
      expect(await canSee(db, name)).toBe(false);
      await db.asVisitor();
      expect(await canSee(db, name)).toBe(false);
      await db.as(alice);
      expect(await canSee(db, name)).toBe(true);
    }));
});

describe("deleting images", () => {
  it("the uploader can delete an image no poll uses", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      const name = await db.uploadImage(alice);
      expect(await db.deleteImage(alice, name)).toBe(1);
    }));

  it("nobody else can delete it", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      const bob = await db.createUser();
      const name = await db.uploadImage(alice);
      expect(await db.deleteImage(bob, name)).toBe(0);
    }));

  it("an image used by a poll can't be deleted until the poll is gone", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      const name = await db.uploadImage(alice);
      const pollId = await db.createPoll(alice, [{ image_path: name }, { label: "B" }]);
      expect(await db.deleteImage(alice, name)).toBe(0);

      await db.as(alice);
      await db.query("delete from public.polls where id = $1", [pollId]);
      expect(await db.deleteImage(alice, name)).toBe(1);
    }));

  it("an image of a hidden poll can't be deleted (moderation keeps the evidence)", () =>
    withRollback(async (db) => {
      const alice = await db.createUser();
      const name = await db.uploadImage(alice);
      const pollId = await db.createPoll(alice, [{ image_path: name }, { label: "B" }]);
      await db.asAdmin();
      await db.query("update public.polls set status = 'hidden' where id = $1", [pollId]);
      expect(await db.deleteImage(alice, name)).toBe(0);
    }));
});
