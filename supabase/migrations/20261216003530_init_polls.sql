-- ThisOrThis: initial schema.
--
-- A poll has 2-4 options. Each option is text, an image, or both.
-- Every rule that matters is enforced here, so web and mobile clients can't bypass it.
--
-- Write paths:
--   * Polls and options are created ONLY through create_poll() (validates everything in one transaction).
--   * Votes are inserted directly by the voter; RLS + constraints decide what's allowed.
--   * Vote counts are maintained ONLY by triggers; clients can never write them.

-------------------------------------------------------------------------------
-- Profiles: one per auth user (including anonymous visitors)
-------------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text check (display_name is null or char_length(display_name) between 1 and 40),
  created_at timestamptz not null default now()
);

comment on table public.profiles is 'Public profile for each auth user. Created automatically on sign-up.';

create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-------------------------------------------------------------------------------
-- Polls and their options
-------------------------------------------------------------------------------

-- 'hidden' and 'removed' let moderation take content down without deleting evidence.
create type public.poll_status as enum ('active', 'hidden', 'removed');

create table public.polls (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references public.profiles (id) on delete cascade,
  title text check (title is null or char_length(title) between 1 and 140),
  category text check (category is null or char_length(category) between 1 and 40),
  tags text[] not null default '{}' check (cardinality(tags) <= 10),
  status public.poll_status not null default 'active',
  total_votes integer not null default 0 check (total_votes >= 0),
  created_at timestamptz not null default now()
);

comment on table public.polls is 'A question with 2-4 options. Create only via create_poll().';

create index polls_creator_created_idx on public.polls (creator_id, created_at desc);
create index polls_active_created_idx on public.polls (created_at desc) where status = 'active';

create table public.poll_options (
  id uuid primary key default gen_random_uuid(),
  poll_id uuid not null references public.polls (id) on delete cascade,
  position smallint not null check (position between 1 and 4),
  label text check (label is null or char_length(label) between 1 and 120),
  -- Path inside the Storage bucket (added in a later migration). Always starts with "<creator id>/".
  image_path text check (image_path is null or char_length(image_path) between 3 and 512),
  vote_count integer not null default 0 check (vote_count >= 0),
  constraint poll_options_has_content check (label is not null or image_path is not null),
  constraint poll_options_position_unique unique (poll_id, position),
  -- Lets votes reference (poll_id, option_id) together, so a vote's option must belong to its poll.
  constraint poll_options_poll_id_id_unique unique (poll_id, id)
);

comment on table public.poll_options is 'One choice in a poll: text, image, or both. Positions 1-4.';

-------------------------------------------------------------------------------
-- Votes: one per user per poll, final once cast
-------------------------------------------------------------------------------

create table public.votes (
  poll_id uuid not null references public.polls (id) on delete cascade,
  voter_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  option_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (poll_id, voter_id),
  foreign key (poll_id, option_id) references public.poll_options (poll_id, id) on delete cascade
);

comment on table public.votes is 'One vote per user per poll (primary key). Private: users only see their own.';

create index votes_voter_idx on public.votes (voter_id);
create index votes_option_idx on public.votes (poll_id, option_id);

-- Keep denormalized counts in sync. Row locks on the option/poll make concurrent votes safe.
create function public.handle_vote_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    update public.poll_options set vote_count = vote_count + 1 where id = new.option_id;
    update public.polls set total_votes = total_votes + 1 where id = new.poll_id;
  elsif tg_op = 'DELETE' then
    -- Happens when a voter's account is deleted (or a poll is deleted, in which case
    -- these rows are already gone and the updates simply match nothing).
    update public.poll_options set vote_count = vote_count - 1 where id = old.option_id;
    update public.polls set total_votes = total_votes - 1 where id = old.poll_id;
  end if;
  return null;
end;
$$;

create trigger votes_count_insert
  after insert on public.votes
  for each row execute function public.handle_vote_change();

create trigger votes_count_delete
  after delete on public.votes
  for each row execute function public.handle_vote_change();

-------------------------------------------------------------------------------
-- create_poll(): the only way to create a poll
-------------------------------------------------------------------------------

-- p_options: JSON array of 2-4 objects like {"label": "5080 GPU"} or {"image_path": "<uid>/a.webp"}.
-- Returns the new poll's id.
create function public.create_poll(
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
    -- Users may only reference images in their own Storage folder.
    if v_image_path is not null and v_image_path not like v_uid::text || '/%' then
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

  return v_poll_id;
end;
$$;

comment on function public.create_poll is 'Creates a poll with 2-4 options. Full (non-anonymous) accounts only, max 20/day.';

-------------------------------------------------------------------------------
-- next_poll(): a random active poll the caller hasn't voted on and didn't create
-------------------------------------------------------------------------------

-- Runs with the caller's permissions (security invoker), so RLS applies as usual.
-- order by random() is fine for thousands of polls; revisit if the table gets very large.
create function public.next_poll()
returns uuid
language sql
volatile
security invoker
set search_path = ''
as $$
  select p.id
    from public.polls p
   where p.status = 'active'
     and p.creator_id <> (select auth.uid())
     and not exists (
       select 1 from public.votes v
        where v.poll_id = p.id and v.voter_id = (select auth.uid())
     )
   order by random()
   limit 1;
$$;

comment on function public.next_poll is 'Random active poll the current user has not voted on and did not create, or null.';

-------------------------------------------------------------------------------
-- Permissions: start from nothing, grant only what's needed
-------------------------------------------------------------------------------

-- Supabase grants everything on new public tables to anon/authenticated by default. Undo that.
revoke all on public.profiles, public.polls, public.poll_options, public.votes from anon, authenticated;

grant select on public.profiles, public.polls, public.poll_options to anon, authenticated;
grant update (display_name) on public.profiles to authenticated;
grant delete on public.polls to authenticated;
-- Voters may only supply poll_id and option_id. voter_id always comes from auth.uid().
grant select, insert (poll_id, option_id) on public.votes to authenticated;

revoke execute on function public.create_poll(jsonb, text, text, text[]) from public, anon;
grant execute on function public.create_poll(jsonb, text, text, text[]) to authenticated;
revoke execute on function public.next_poll() from public, anon;
grant execute on function public.next_poll() to authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.handle_vote_change() from public, anon, authenticated;

-------------------------------------------------------------------------------
-- Row Level Security
-------------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.polls enable row level security;
alter table public.poll_options enable row level security;
alter table public.votes enable row level security;

-- Profiles: public display names; you can edit only your own.
create policy "profiles are readable by everyone"
  on public.profiles for select
  to anon, authenticated
  using (true);

create policy "users can update their own profile"
  on public.profiles for update
  to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- Polls: active ones are public; creators also see their own hidden/removed polls.
create policy "active polls are readable by everyone"
  on public.polls for select
  to anon, authenticated
  using (status = 'active' or creator_id = (select auth.uid()));

create policy "creators can delete their own polls"
  on public.polls for delete
  to authenticated
  using (creator_id = (select auth.uid()));

-- Options: visible whenever their poll is visible (the subquery is itself filtered by polls RLS).
create policy "options are readable when their poll is"
  on public.poll_options for select
  to anon, authenticated
  using (exists (select 1 from public.polls p where p.id = poll_id));

-- Votes: private. You see only your own; you vote only as yourself, on active polls you didn't create.
create policy "users can read their own votes"
  on public.votes for select
  to authenticated
  using (voter_id = (select auth.uid()));

create policy "users can vote on active polls they did not create"
  on public.votes for insert
  to authenticated
  with check (
    voter_id = (select auth.uid())
    and exists (
      select 1 from public.polls p
       where p.id = poll_id
         and p.status = 'active'
         and p.creator_id <> (select auth.uid())
    )
  );
