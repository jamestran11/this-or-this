-- ThisOrThis: moderation.
--
-- Rules (all enforced here, so no app can skip them):
--   * Anyone with a session (guests too) can report a poll: once per poll, not their own, at most
--     20 reports a day, through report_poll() only.
--   * A poll with 3 open reports is hidden automatically until an admin reviews it, unless an
--     admin already kept it.
--   * Anyone can block a poll's creator: that person's polls (and their options and images)
--     disappear for the blocker everywhere, through the polls RLS policy.
--   * Admins are listed in private.admins, which only the database owner can change (SQL editor).
--     Admin actions (keep, remove, ban) run through functions that check it, and are logged.
--   * Banned accounts can't post, upload, vote or report. Banning removes all their polls.
--
-- Status meanings: 'active' = live; 'hidden' = waiting for review; 'removed' = taken down by an admin.

-------------------------------------------------------------------------------
-- Private tables: admins, bans, and a log of admin actions
-------------------------------------------------------------------------------

-- The private schema (created in *_poll_images.sql) isn't exposed by the Data API.
-- RLS is on with no policies: only SECURITY DEFINER functions owned by the database owner read these.

create table private.admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

comment on table private.admins is 'Moderators. Add rows by hand in the SQL editor; there is no app path to change this.';

create table private.bans (
  user_id uuid primary key references auth.users (id) on delete cascade,
  banned_by uuid,
  created_at timestamptz not null default now()
);

-- No foreign keys on purpose: the record stays even if the poll or account is deleted later.
create table private.moderation_log (
  id bigint generated always as identity primary key,
  admin_id uuid not null,
  action text not null check (action in ('keep', 'remove', 'ban')),
  poll_id uuid,
  user_id uuid,
  created_at timestamptz not null default now()
);

alter table private.admins enable row level security;
alter table private.bans enable row level security;
alter table private.moderation_log enable row level security;
revoke all on private.admins, private.bans, private.moderation_log from public, anon, authenticated;

-- Helpers used by policies and functions. They take no arguments: they only answer for the caller.
create function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from private.admins where user_id = (select auth.uid()));
$$;

create function private.is_banned()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from private.bans where user_id = (select auth.uid()));
$$;

revoke execute on function private.is_admin(), private.is_banned() from public, anon;
grant execute on function private.is_admin(), private.is_banned() to authenticated;

-- Lets the app decide whether to show the admin page link. It reveals nothing about anyone else.
create function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_admin();
$$;

comment on function public.is_admin is 'Whether the caller is a moderator.';

revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-------------------------------------------------------------------------------
-- Reports
-------------------------------------------------------------------------------

create type public.report_reason as enum ('spam', 'sexual', 'violent', 'hateful', 'other');

create table public.reports (
  poll_id uuid not null references public.polls (id) on delete cascade,
  reporter_id uuid not null references public.profiles (id) on delete cascade,
  reason public.report_reason not null,
  note text check (note is null or char_length(note) between 1 and 500),
  created_at timestamptz not null default now(),
  -- Set when an admin keeps or removes the poll. Only open reports count toward auto-hide.
  resolved_at timestamptz,
  primary key (poll_id, reporter_id)
);

comment on table public.reports is 'One report per person per poll. Created only via report_poll().';

create index reports_reporter_created_idx on public.reports (reporter_id, created_at desc);
create index reports_open_idx on public.reports (poll_id) where resolved_at is null;

-- When an admin chose to keep a poll. Kept polls are not hidden again automatically.
-- Not granted to clients (the polls table uses column-level grants).
alter table public.polls add column kept_at timestamptz;

-- p_reason: one of the report_reason values. p_note: optional, up to 500 characters.
create function public.report_poll(p_poll_id uuid, p_reason public.report_reason, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_note text := nullif(btrim(p_note), '');
  v_creator uuid;
  v_status public.poll_status;
  v_kept_at timestamptz;
begin
  if v_uid is null then
    raise exception 'You must be signed in to report a poll' using errcode = '42501';
  end if;
  if private.is_banned() then
    raise exception 'This account has been banned' using errcode = '42501';
  end if;
  if p_reason is null then
    raise exception 'Pick a reason' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'The note can be at most 500 characters' using errcode = '22023';
  end if;

  -- Serialize this user's reports so the daily limit can't be raced.
  perform 1 from public.profiles where id = v_uid for update;
  if (select count(*) from public.reports
       where reporter_id = v_uid and created_at > now() - interval '1 day') >= 20 then
    raise exception 'Daily limit reached: you can report up to 20 polls per day' using errcode = 'P0001';
  end if;

  -- Lock the poll so concurrent reports count correctly for auto-hide.
  select p.creator_id, p.status, p.kept_at into v_creator, v_status, v_kept_at
    from public.polls p where p.id = p_poll_id
    for update;
  if v_creator is null or v_status <> 'active' then
    raise exception 'Poll not found' using errcode = 'P0002';
  end if;
  if v_creator = v_uid then
    raise exception 'You can''t report your own poll' using errcode = '42501';
  end if;

  begin
    insert into public.reports (poll_id, reporter_id, reason, note)
    values (p_poll_id, v_uid, p_reason, v_note);
  exception when unique_violation then
    raise exception 'You already reported this poll' using errcode = '23505';
  end;

  if v_kept_at is null and (
    select count(*) from public.reports where poll_id = p_poll_id and resolved_at is null
  ) >= 3 then
    update public.polls set status = 'hidden' where id = p_poll_id;
  end if;
end;
$$;

comment on function public.report_poll is 'Report a poll (once per person, not your own, max 20/day). 3 open reports hide it until reviewed.';

revoke all on public.reports from anon, authenticated;
-- Reporters can see which polls they reported (not the outcome, not other people's reports).
grant select (poll_id, reporter_id, reason, created_at) on public.reports to authenticated;

alter table public.reports enable row level security;

create policy "users can read their own reports"
  on public.reports for select
  to authenticated
  using (reporter_id = (select auth.uid()));

revoke execute on function public.report_poll(uuid, public.report_reason, text) from public, anon;
grant execute on function public.report_poll(uuid, public.report_reason, text) to authenticated;

-------------------------------------------------------------------------------
-- Blocks
-------------------------------------------------------------------------------

create table public.blocks (
  blocker_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  blocked_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint blocks_not_self check (blocker_id <> blocked_id)
);

comment on table public.blocks is 'Polls from blocked_id are hidden from blocker_id. Private to the blocker.';

revoke all on public.blocks from anon, authenticated;
-- anon needs SELECT because the polls policy below looks at blocks for every visitor;
-- the policy on blocks returns nothing to someone without a session.
grant select (blocker_id, blocked_id, created_at) on public.blocks to anon, authenticated;
-- blocker_id always comes from auth.uid().
grant insert (blocked_id), delete on public.blocks to authenticated;

alter table public.blocks enable row level security;

create policy "users can read their own blocks"
  on public.blocks for select
  to anon, authenticated
  using (blocker_id = (select auth.uid()));

create policy "users can block as themselves"
  on public.blocks for insert
  to authenticated
  with check (blocker_id = (select auth.uid()));

create policy "users can remove their own blocks"
  on public.blocks for delete
  to authenticated
  using (blocker_id = (select auth.uid()));

-------------------------------------------------------------------------------
-- Poll visibility: hide blocked creators; admins see everything
-------------------------------------------------------------------------------

-- Options and images follow poll visibility (see their policies), so this hides them too, and
-- next_poll() and the vote policy (which read polls through RLS) skip blocked creators as well.
drop policy "active polls are readable by everyone" on public.polls;

create policy "active polls are readable by everyone except blockers"
  on public.polls for select
  to anon, authenticated
  using (
    creator_id = (select auth.uid())
    or (
      status = 'active'
      and not exists (
        select 1 from public.blocks b
         where b.blocker_id = (select auth.uid())
           and b.blocked_id = polls.creator_id
      )
    )
  );

-- Admins need to see hidden and removed polls (and so their options and images) to review them.
create policy "admins can read every poll"
  on public.polls for select
  to authenticated
  using ((select private.is_admin()));

-------------------------------------------------------------------------------
-- Bans: no voting, uploading or posting
-------------------------------------------------------------------------------

drop policy "users can vote on active polls they did not create" on public.votes;

create policy "users can vote on active polls they did not create"
  on public.votes for insert
  to authenticated
  with check (
    voter_id = (select auth.uid())
    and not (select private.is_banned())
    and exists (
      select 1 from public.polls p
       where p.id = poll_id
         and p.status = 'active'
         and p.creator_id <> (select auth.uid())
    )
  );

drop policy "full accounts can upload poll images to their own folder" on storage.objects;

create policy "full accounts can upload poll images to their own folder"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'poll-images'
    and owner_id = (select auth.uid())::text
    and not coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false)
    and not (select private.is_banned())
    and name ~ (
      '^' || (select auth.uid())::text
      || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg)$'
    )
    and (select private.poll_image_uploads_last_day()) < 100
  );

-- create_poll(): same as in *_poll_images.sql, plus the ban check.
create or replace function public.create_poll(
  p_options jsonb,
  p_title text default null,
  p_category text default null,
  p_tags text[] default '{}'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_poll_id uuid;
  v_option jsonb;
  v_position smallint := 0;
  v_label text;
  v_image_path text;
  v_tags text[];
  v_count integer;
begin
  if v_uid is null then
    raise exception 'You must be signed in to create a poll' using errcode = '42501';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'Create an account to post polls' using errcode = '42501';
  end if;
  if private.is_banned() then
    raise exception 'This account has been banned' using errcode = '42501';
  end if;

  if jsonb_typeof(p_options) is distinct from 'array' then
    raise exception 'Options must be a list' using errcode = '22023';
  end if;
  v_count := jsonb_array_length(p_options);
  if v_count < 2 or v_count > 4 then
    raise exception 'A poll needs 2 to 4 options (got %)', v_count using errcode = '22023';
  end if;

  -- Normalize tags: trimmed, lowercase, non-empty, unique, max 30 chars each.
  select coalesce(array_agg(distinct t), '{}')
    into v_tags
    from (select lower(btrim(x)) as t from unnest(coalesce(p_tags, '{}')) as x) s
   where t <> '';
  if exists (select 1 from unnest(v_tags) t where char_length(t) > 30) then
    raise exception 'Tags can be at most 30 characters' using errcode = '22023';
  end if;

  -- Serialize this user's poll creation so the daily limit can't be raced.
  perform 1 from public.profiles where id = v_uid for update;
  if (select count(*) from public.polls
       where creator_id = v_uid and created_at > now() - interval '1 day') >= 20 then
    raise exception 'Daily limit reached: you can create up to 20 polls per day' using errcode = 'P0001';
  end if;

  insert into public.polls (creator_id, title, category, tags)
  values (v_uid, nullif(btrim(p_title), ''), nullif(lower(btrim(p_category)), ''), v_tags)
  returning id into v_poll_id;

  for v_option in select value from jsonb_array_elements(p_options) loop
    v_position := v_position + 1;
    if jsonb_typeof(v_option) is distinct from 'object' then
      raise exception 'Option % is not valid', v_position using errcode = '22023';
    end if;

    v_label := nullif(btrim(v_option ->> 'label'), '');
    v_image_path := nullif(btrim(v_option ->> 'image_path'), '');

    if v_label is null and v_image_path is null then
      raise exception 'Option % needs text or an image', v_position using errcode = '22023';
    end if;
    -- The image must be a file the caller uploaded to the poll-images bucket. (Uploads can only
    -- go into the uploader's own folder, so this also rules out other users' images.)
    if v_image_path is not null and not exists (
      select 1 from storage.objects
       where bucket_id = 'poll-images'
         and name = v_image_path
         and owner_id = v_uid::text
    ) then
      raise exception 'Option % uses an image you did not upload', v_position using errcode = '42501';
    end if;

    insert into public.poll_options (poll_id, position, label, image_path)
    values (v_poll_id, v_position, v_label, v_image_path);
  end loop;

  -- Two options with the same text (and no image to tell them apart) make no sense.
  if exists (
    select 1 from public.poll_options
     where poll_id = v_poll_id and label is not null and image_path is null
     group by lower(label) having count(*) > 1
  ) then
    raise exception 'Options must be different from each other' using errcode = '22023';
  end if;

  -- Neither does the same image twice.
  if exists (
    select 1 from public.poll_options
     where poll_id = v_poll_id and image_path is not null
     group by image_path having count(*) > 1
  ) then
    raise exception 'Each image can be used only once per poll' using errcode = '22023';
  end if;

  return v_poll_id;
end;
$$;

comment on function public.create_poll is 'Creates a poll with 2-4 options. Full, non-banned accounts only, max 20/day. Images must be the caller''s own uploads.';

-------------------------------------------------------------------------------
-- Admin functions
-------------------------------------------------------------------------------

-- Polls that need a look: hidden ones, and any with open reports. Hidden first, then most recent report.
create function public.admin_review_queue(p_limit integer default 50)
returns table (
  poll_id uuid,
  title text,
  creator_id uuid,
  creator_banned boolean,
  status public.poll_status,
  created_at timestamptz,
  kept_at timestamptz,
  total_votes integer,
  open_reports integer,
  reasons jsonb,
  notes text[],
  last_reported_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;

  return query
    select p.id,
           p.title,
           p.creator_id,
           exists (select 1 from private.bans b where b.user_id = p.creator_id),
           p.status,
           p.created_at,
           p.kept_at,
           p.total_votes,
           coalesce(r.open_reports, 0)::integer,
           coalesce(r.reasons, '{}'::jsonb),
           coalesce(r.notes, '{}'::text[]),
           r.last_reported_at
      from public.polls p
      left join lateral (
        select count(*) as open_reports,
               max(x.created_at) as last_reported_at,
               (select jsonb_object_agg(g.reason, g.n)
                  from (select y.reason, count(*) as n from public.reports y
                         where y.poll_id = p.id and y.resolved_at is null
                         group by y.reason) g) as reasons,
               array_remove(array_agg(x.note order by x.created_at desc), null) as notes
          from public.reports x
         where x.poll_id = p.id and x.resolved_at is null
      ) r on true
     where p.status = 'hidden' or coalesce(r.open_reports, 0) > 0
     order by (p.status = 'hidden') desc, r.last_reported_at desc nulls last
     limit least(greatest(coalesce(p_limit, 50), 1), 200);
end;
$$;

comment on function public.admin_review_queue is 'Admins only: hidden polls and polls with open reports.';

-- Keep: the poll goes back up, its reports are closed, and it won't be hidden automatically again.
create function public.admin_keep_poll(p_poll_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  update public.polls set status = 'active', kept_at = now() where id = p_poll_id;
  if not found then
    raise exception 'Poll not found' using errcode = 'P0002';
  end if;
  update public.reports set resolved_at = now() where poll_id = p_poll_id and resolved_at is null;
  insert into private.moderation_log (admin_id, action, poll_id) values (auth.uid(), 'keep', p_poll_id);
end;
$$;

-- Remove: the poll is taken down for everyone but its creator; its reports are closed.
create function public.admin_remove_poll(p_poll_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  update public.polls set status = 'removed' where id = p_poll_id;
  if not found then
    raise exception 'Poll not found' using errcode = 'P0002';
  end if;
  update public.reports set resolved_at = now() where poll_id = p_poll_id and resolved_at is null;
  insert into private.moderation_log (admin_id, action, poll_id) values (auth.uid(), 'remove', p_poll_id);
end;
$$;

-- Ban: the account can no longer post, upload, vote or report, and all its polls are removed.
create function public.admin_ban_user(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles where id = p_user_id) then
    raise exception 'Account not found' using errcode = 'P0002';
  end if;
  if exists (select 1 from private.admins where user_id = p_user_id) then
    raise exception 'Admins can''t be banned' using errcode = '42501';
  end if;

  insert into private.bans (user_id, banned_by) values (p_user_id, auth.uid())
  on conflict (user_id) do nothing;
  update public.polls set status = 'removed' where creator_id = p_user_id;
  update public.reports r set resolved_at = now()
    from public.polls p
   where r.poll_id = p.id and p.creator_id = p_user_id and r.resolved_at is null;
  insert into private.moderation_log (admin_id, action, user_id) values (auth.uid(), 'ban', p_user_id);
end;
$$;

revoke execute on function public.admin_review_queue(integer) from public, anon;
revoke execute on function public.admin_keep_poll(uuid) from public, anon;
revoke execute on function public.admin_remove_poll(uuid) from public, anon;
revoke execute on function public.admin_ban_user(uuid) from public, anon;
grant execute on function public.admin_review_queue(integer) to authenticated;
grant execute on function public.admin_keep_poll(uuid) to authenticated;
grant execute on function public.admin_remove_poll(uuid) to authenticated;
grant execute on function public.admin_ban_user(uuid) to authenticated;
