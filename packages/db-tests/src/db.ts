import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

/**
 * Test harness for database rules.
 *
 * Every test runs inside ONE transaction that is always rolled back, so tests never leave data
 * behind in the hosted database. Migrations that haven't been pushed yet are applied inside that
 * same transaction (and rolled back too). That lets us prove new rules work before pushing them.
 *
 * Acting as a user works the same way Supabase does it for real API requests: switch to the
 * `authenticated` (or `anon`) role and set the JWT claims that auth.uid() / auth.jwt() read.
 */

const PROJECT_REF = "qvtjxnnoaolnyhlzfdso";
const MIGRATIONS_DIR = fileURLToPath(new URL("../../../supabase/migrations/", import.meta.url));

function connectionConfig(): pg.ClientConfig {
  const password = process.env.SUPABASE_DB_PASSWORD;
  if (!password) {
    throw new Error(
      "SUPABASE_DB_PASSWORD is not set. Run these tests with the `test-db` command from activate.ps1.",
    );
  }
  return {
    // Session pooler (IPv4). The direct host is IPv6-only.
    host: "aws-1-us-west-2.pooler.supabase.com",
    port: 5432,
    user: `postgres.${PROJECT_REF}`,
    database: "postgres",
    password,
    // Supabase's pooler certificate isn't signed by a public CA. The password itself is
    // protected by SCRAM authentication, which doesn't send it over the wire.
    ssl: { rejectUnauthorized: false },
  };
}

const UPLOAD_SQL = `insert into storage.objects (bucket_id, name, owner, owner_id, metadata)
  values ('poll-images', $1, $2::uuid, $2, '{"mimetype": "image/webp", "size": 1000}')`;

export interface TestUser {
  id: string;
  isAnonymous: boolean;
}

/** Postgres error with its SQLSTATE code, e.g. "42501" (insufficient privilege). */
export class DbError extends Error {
  constructor(
    message: string,
    readonly code: string | undefined,
  ) {
    super(message);
  }
}

export class Db {
  private savepoint = 0;

  constructor(private readonly client: pg.Client) {}

  async query<T extends pg.QueryResultRow = pg.QueryResultRow>(sql: string, params: unknown[] = []) {
    try {
      return await this.client.query<T>(sql, params);
    } catch (e) {
      const err = e as { message: string; code?: string };
      throw new DbError(err.message, err.code);
    }
  }

  /** Runs `sql` and expects it to fail. The transaction stays usable afterwards. */
  async expectError(sql: string, params: unknown[] = []): Promise<DbError> {
    const name = `sp_${++this.savepoint}`;
    await this.client.query(`savepoint ${name}`);
    try {
      await this.query(sql, params);
    } catch (e) {
      await this.client.query(`rollback to savepoint ${name}`);
      return e as DbError;
    }
    await this.client.query(`release savepoint ${name}`);
    throw new Error(`Expected this query to fail, but it succeeded:\n${sql}`);
  }

  /** Back to the database admin role (bypasses RLS). Use for setup and verification only. */
  async asAdmin() {
    await this.client.query("reset role");
    await this.client.query("select set_config('request.jwt.claims', '', true)");
  }

  /** Act as a signed-in user, exactly like a request carrying that user's JWT. */
  async as(user: TestUser) {
    await this.asAdmin();
    const claims = {
      sub: user.id,
      role: "authenticated",
      aud: "authenticated",
      is_anonymous: user.isAnonymous,
    };
    await this.client.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify(claims),
    ]);
    await this.client.query("set local role authenticated");
  }

  /** Act as a visitor who isn't signed in at all (no session). */
  async asVisitor() {
    await this.asAdmin();
    await this.client.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ role: "anon" }),
    ]);
    await this.client.query("set local role anon");
  }

  /** Creates an auth user (the profile is created by the database trigger). */
  async createUser({ anonymous = false } = {}): Promise<TestUser> {
    const id = randomUUID();
    await this.asAdmin();
    await this.query(
      `insert into auth.users (id, aud, role, email, is_anonymous, created_at, updated_at)
       values ($1, 'authenticated', 'authenticated', $2, $3, now(), now())`,
      [id, anonymous ? null : `test-${id}@example.test`, anonymous],
    );
    return { id, isAnonymous: anonymous };
  }

  /** Makes `user` a moderator (as the database owner, the only way to do it). */
  async makeAdmin(user: TestUser) {
    await this.asAdmin();
    await this.query("insert into private.admins (user_id) values ($1)", [user.id]);
  }

  /** Takes every real poll down for the rest of this (rolled-back) test, so only test polls count. */
  async removeRealPolls() {
    await this.asAdmin();
    await this.query("update public.polls set status = 'removed' where status <> 'removed'");
  }

  /** A poll's moderation status, read as the database owner. */
  async pollStatus(pollId: string): Promise<string> {
    await this.asAdmin();
    const res = await this.query<{ status: string }>("select status from public.polls where id = $1", [pollId]);
    return res.rows[0]!.status;
  }

  /** Creates a poll as `user` through the real create_poll() function. Returns the poll id. */
  async createPoll(
    user: TestUser,
    options: Array<{ label?: string; image_path?: string }>,
    title: string | null = "Test poll",
  ): Promise<string> {
    await this.as(user);
    const res = await this.query<{ id: string }>(
      "select public.create_poll($1::jsonb, $2) as id",
      [JSON.stringify(options), title],
    );
    return res.rows[0]!.id;
  }

  /**
   * Uploads an image as `user` the way the Storage API does: it inserts the file's row into
   * storage.objects as that user (so the storage policies apply) with owner_id set from the JWT.
   * Throws if a policy refuses. Returns the file's path.
   */
  async uploadImage(user: TestUser, name = `${user.id}/${randomUUID()}.webp`): Promise<string> {
    await this.as(user);
    await this.query(UPLOAD_SQL, [name, user.id]);
    return name;
  }

  /** Like uploadImage, but expects the upload to be refused. The transaction stays usable. */
  async expectUploadRefused(user: TestUser, name = `${user.id}/${randomUUID()}.webp`): Promise<DbError> {
    await this.as(user);
    return this.expectError(UPLOAD_SQL, [name, user.id]);
  }

  /**
   * Deletes an image as `user` the way the Storage API does (Supabase blocks direct SQL deletes
   * unless storage.allow_delete_query is set, which the Storage API does). Returns rows deleted:
   * 0 means the delete policy refused.
   */
  async deleteImage(user: TestUser, name: string): Promise<number> {
    await this.as(user);
    await this.client.query("select set_config('storage.allow_delete_query', 'true', true)");
    try {
      const res = await this.query(
        "delete from storage.objects where bucket_id = 'poll-images' and name = $1",
        [name],
      );
      return res.rowCount ?? 0;
    } finally {
      await this.client.query("select set_config('storage.allow_delete_query', 'false', true)");
    }
  }

  /** Option ids of a poll, in position order (read as admin). */
  async optionIds(pollId: string): Promise<string[]> {
    await this.asAdmin();
    const res = await this.query<{ id: string }>(
      "select id from public.poll_options where poll_id = $1 order by position",
      [pollId],
    );
    return res.rows.map((r) => r.id);
  }

  /** Vote counts per option (position order) and the poll total, read as admin. */
  async counts(pollId: string): Promise<{ options: number[]; total: number }> {
    await this.asAdmin();
    const opts = await this.query<{ vote_count: number }>(
      "select vote_count from public.poll_options where poll_id = $1 order by position",
      [pollId],
    );
    const poll = await this.query<{ total_votes: number }>(
      "select total_votes from public.polls where id = $1",
      [pollId],
    );
    return { options: opts.rows.map((r) => r.vote_count), total: poll.rows[0]!.total_votes };
  }
}

/**
 * Applies every migration file the database hasn't recorded yet (the Supabase CLI records pushed
 * migrations in supabase_migrations.schema_migrations). Runs inside the test's transaction, so
 * it's rolled back afterwards.
 */
async function applyMissingMigrations(client: pg.Client) {
  const table = await client.query<{ exists: boolean }>(
    "select to_regclass('supabase_migrations.schema_migrations') is not null as exists",
  );
  const applied = new Set<string>();
  if (table.rows[0]!.exists) {
    const res = await client.query<{ version: string }>("select version from supabase_migrations.schema_migrations");
    for (const row of res.rows) applied.add(row.version);
  }

  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    const version = file.split("_")[0]!;
    if (applied.has(version)) continue;
    await client.query(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
  }
}

/** Runs `fn` inside a transaction that is always rolled back. */
export async function withRollback(fn: (db: Db) => Promise<void>) {
  const client = new pg.Client(connectionConfig());
  await client.connect();
  try {
    await client.query("begin");
    await applyMissingMigrations(client);
    await fn(new Db(client));
  } finally {
    await client.query("rollback").catch(() => {});
    await client.end();
  }
}
